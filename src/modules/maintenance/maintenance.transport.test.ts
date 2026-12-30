import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

import {
    isMaintenanceAdmin,
    MAINTENANCE_SOCKET,
    MaintenanceInputError,
    maintenanceParseError,
    MaintenanceTransport,
    MaintenanceTransportError,
    validateBackupId,
    validateMaintenanceRequest,
    validateRestorePayload,
    RESTORE_TRANSPORT_WRITES_ENABLED,
} from './maintenance.transport';

function fakeResponse(
    headers: IncomingMessage['headers'],
    body: Buffer | string,
    statusCode = 200,
): IncomingMessage {
    const stream = new PassThrough();
    return Object.assign(stream, {
        headers,
        statusCode,
        setTimeout() {},
        sendBody() {
            stream.end(body);
        },
    }) as unknown as IncomingMessage;
}

function fakeTransport(response: IncomingMessage) {
    const requests: { options: RequestOptions; body?: string }[] = [];
    const transport = new MaintenanceTransport((options, onResponse) => {
        const capture: { options: RequestOptions; body?: string } = { options };
        requests.push(capture);
        const req = Object.assign(new EventEmitter(), {
            setTimeout() {
                return this;
            },
            destroy() {
                return this;
            },
            end(body?: string) {
                capture.body = body;
                queueMicrotask(() => {
                    onResponse(response);
                    setImmediate(() => (response as unknown as { sendBody(): void }).sendBody());
                });
            },
        });
        return req as unknown as ClientRequest;
    });
    return { transport, requests };
}

const backupId = 'rwx-20261227T115000Z-001122334455.tar.gz';

test('strict allowlist rejects host-facing commands and API-only operations', () => {
    for (const action of [
        'exec',
        'components.autoheal',
        'docker.exec',
        '/execute',
        'backup.download',
        '__proto__',
    ]) {
        assert.throws(
            () => validateMaintenanceRequest({ action, payload: {}, confirm: true }),
            MaintenanceInputError,
        );
    }
    assert.throws(
        () => validateMaintenanceRequest({ action: 'components.status', path: '/shell' }),
        MaintenanceInputError,
    );
    assert.throws(
        () => validateMaintenanceRequest({ action: 'components.status', payload: ['x'] }),
        MaintenanceInputError,
    );
    assert.throws(
        () =>
            validateMaintenanceRequest({
                action: 'components.status',
                payload: {},
                confirm: 'yes',
            }),
        MaintenanceInputError,
    );
    assert.deepEqual(validateMaintenanceRequest({ action: 'components.status' }), {
        action: 'components.status',
        payload: {},
        confirm: false,
    });
});

test('each potentially mutating action requires an explicit boolean confirmation', () => {
    for (const action of [
        'components.restart',
        'backup.create',
        'backup.prune',
        'checker.check',
        'netbird.join',
        'netbird.migrate',
        'certificates.renew',
        'updates.apply',
        'automation.update',
        'bridge.apply',
        'bridge.recover',
        'nodeinstall.apply',
        'nodeinstall.recover',
    ]) {
        assert.throws(
            () => validateMaintenanceRequest({ action }),
            /Explicit confirmation required/,
        );
        assert.equal(validateMaintenanceRequest({ action, confirm: true }).confirm, true);
    }
});

test('strict admin role excludes API tokens and malformed principals', () => {
    assert.equal(isMaintenanceAdmin({ role: 'ADMIN', uuid: 'uuid', username: 'admin' }), true);
    assert.equal(
        isMaintenanceAdmin({ role: 'API', uuid: 'uuid', username: 'admin', scopes: ['ADMIN'] }),
        false,
    );
    assert.equal(
        isMaintenanceAdmin({ role: 'SUPERADMIN', uuid: 'uuid', username: 'admin' }),
        false,
    );
    assert.equal(isMaintenanceAdmin({ role: ['ADMIN'], uuid: 'uuid', username: 'admin' }), false);
    assert.equal(isMaintenanceAdmin({ role: 'ADMIN', uuid: 'uuid', username: null }), false);
    assert.equal(isMaintenanceAdmin(undefined), false);
});

test('JSON handoff has fixed Unix socket path, method and no networking target', async () => {
    const body = JSON.stringify({ ok: true, result: { status: 'ready' } });
    const { transport, requests } = fakeTransport(
        fakeResponse(
            {
                'content-type': 'application/json',
                'content-length': String(Buffer.byteLength(body)),
            },
            body,
        ),
    );
    assert.deepEqual(await transport.execute({ action: 'capabilities' }), {
        ok: true,
        result: { status: 'ready' },
    });
    assert.equal(requests[0].options.socketPath, MAINTENANCE_SOCKET);
    assert.equal(requests[0].options.hostname, undefined);
    assert.equal(requests[0].options.path, '/execute');
    assert.equal(requests[0].options.method, 'POST');
    assert.equal(requests[0].options.agent, false);
    assert.deepEqual(JSON.parse(requests[0].body!), {
        action: 'capabilities',
        payload: {},
        confirm: false,
    });
});

test('bounded JSON bodies and strict response envelope', async () => {
    assert.throws(
        () =>
            validateMaintenanceRequest({
                action: 'backup.status',
                payload: { huge: 'x'.repeat(20_000) },
            }),
        /too large/,
    );
    const oversized = fakeTransport(
        fakeResponse({ 'content-type': 'application/json', 'content-length': '1048577' }, '{}'),
    );
    await assert.rejects(
        oversized.transport.execute({ action: 'backup.status' }),
        MaintenanceTransportError,
    );
    const streamed = fakeTransport(
        fakeResponse({ 'content-type': 'application/json' }, 'a'.repeat(1048577)),
    );
    await assert.rejects(
        streamed.transport.execute({ action: 'backup.status' }),
        MaintenanceTransportError,
    );
    const malformed = fakeTransport(
        fakeResponse({ 'content-type': 'application/json' }, '{"ok":"true"}'),
    );
    await assert.rejects(
        malformed.transport.execute({ action: 'backup.status' }),
        MaintenanceTransportError,
    );
    const truncated = fakeTransport(
        fakeResponse({ 'content-type': 'application/json', 'content-length': '20' }, '{"ok":true}'),
    );
    await assert.rejects(truncated.transport.execute({ action: 'backup.status' }), /Incomplete/);
    const failure = fakeTransport(
        fakeResponse(
            { 'content-type': 'application/json' },
            '{"ok":false,"error":"Not ready","extra":"never forwarded"}',
            503,
        ),
    );
    assert.deepEqual(await failure.transport.execute({ action: 'backup.status' }), {
        ok: false,
        error: 'Not ready',
    });
});

test('backup IDs and host headers reject traversal, invalid names and excessive lengths', async () => {
    assert.equal(validateBackupId(backupId), backupId);
    for (const id of [
        '../' + backupId,
        backupId + '/',
        backupId + '?a=1',
        backupId + '\n',
        '%2e%2e',
        backupId.toUpperCase(),
        backupId.replace('.tar.gz', '.zip'),
    ]) {
        assert.throws(() => validateBackupId(id), MaintenanceInputError);
    }
    for (const headers of [
        {
            'content-type': 'application/gzip',
            'content-length': '4294967297',
            'content-disposition': 'attachment; filename="' + backupId + '"',
        },
        {
            'content-type': 'application/gzip',
            'content-length': '0',
            'content-disposition': 'attachment; filename="' + backupId + '"',
        },
        {
            'content-type': 'application/gzip',
            'content-length': '3',
            'content-disposition': 'attachment; filename="../x"',
        },
        {
            'content-type': 'text/html',
            'content-length': '3',
            'content-disposition': 'attachment; filename="' + backupId + '"',
        },
        {
            'content-type': 'application/gzip',
            'content-length': '3',
            'content-disposition': 'inline; filename="' + backupId + '"',
        },
    ]) {
        const { transport } = fakeTransport(fakeResponse(headers, 'abc'));
        await assert.rejects(transport.download(backupId), /Invalid backup response/);
    }
});

test('valid download remains a stream with exact filename, bounded length and fixed route', async () => {
    const content = Buffer.from([1, 2, 3]);
    const response = fakeResponse(
        {
            'content-type': 'application/gzip',
            'content-length': '3',
            'content-disposition': 'attachment; filename="' + backupId + '"',
        },
        content,
    );
    const { transport, requests } = fakeTransport(response);
    const download = await transport.download(backupId);
    assert.equal(download.stream, response);
    assert.equal(download.filename, backupId);
    assert.equal(download.byteLength, 3);
    assert.equal(requests[0].options.path, '/download/' + backupId);
    assert.equal(requests[0].options.method, 'GET');
    assert.equal(requests[0].body, undefined);
    const output = [];
    for await (const chunk of download.stream) output.push(chunk);
    assert.deepEqual(Buffer.concat(output), content);
});

test('SSH enrollment is admin-only and apply uses explicit confirmation with fixed payload', () => {
    const nodeUuid = '11111111-2222-4333-8444-555555555555';
    const payload = {
        nodeUuid, port: 22, resolvedIpv4: '8.8.8.8',
        fingerprint: 'SHA256:' + 'a'.repeat(43), method: 'password', credential: 'test-secret',
    };
    assert.deepEqual(validateMaintenanceRequest({action:'ssh.enrollment.status',payload:{nodeUuid}}).payload,{nodeUuid});
    assert.throws(()=>validateMaintenanceRequest({action:'ssh.enrollment.apply',payload}),MaintenanceInputError);
    assert.deepEqual(validateMaintenanceRequest({action:'ssh.enrollment.apply',payload,confirm:true}).payload,payload);
    for(const invalid of [{...payload, host:'1.1.1.1'},{...payload,port:true},{...payload,fingerprint:'invalid'},{...payload,method:'invalid'}]) {
        assert.throws(()=>validateMaintenanceRequest({action:'ssh.enrollment.apply',payload:invalid,confirm:true}), e => e instanceof MaintenanceInputError && !e.message.includes('test-secret'));
    }
});

test('malformed maintenance request errors never expose raw credential bodies', () => {
    const seen: Record<string, unknown> = {};
    const res = {
        setHeader(key: string, value: string) { seen[key] = value; return this },
        status(code: number) { seen.status = code; return this },
        json(value: unknown) { seen.json = value; return this },
    };
    const error = { status: 400, message: 'SECRET', body: 'root-password-SECRET' };
    maintenanceParseError(error, {} as never, res as never, () => { throw new Error('must not log raw parser error'); });
    assert.deepEqual(seen, {'Cache-Control':'no-store',status:400,json:{ok:false,error:'Invalid maintenance request'}});
    maintenanceParseError({...error,status:413},{} as never,res as never,()=>{});
    assert.equal(seen.status,413);
    assert(!JSON.stringify(seen).includes('SECRET'));
});

test('WARP operations are fixed, validated and explicitly confirmed', () => {
    const nodeUuid = '11111111-1111-4111-8111-111111111111';
    const planId = 'a'.repeat(32);
    const plan = { nodeUuid, operation: 'route-add', active: true, autostart: true, watchdogMinutes: 5, domains: ['example.com'], inbounds: [nodeUuid] };
    assert.deepEqual(validateMaintenanceRequest({action:'warp.plan', payload:plan}).payload, plan);
    for (const action of ['warp.status','warp.check']) {
        assert.deepEqual(validateMaintenanceRequest({action,payload:{nodeUuid}}).payload,{nodeUuid});
        assert.throws(()=>validateMaintenanceRequest({action,payload:{nodeUuid,command:'ssh ...'}}),MaintenanceInputError);
    }
    for (const p of [{...plan,domains:['a;bad']},{...plan,watchdogMinutes:2},{...plan,operation:'shell'},{...plan,inbounds:['../']},{...plan,domains:[]},{...plan,command:'id'}])
        assert.throws(()=>validateMaintenanceRequest({action:'warp.plan',payload:p}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'warp.apply',payload:{planId}}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'warp.recover',payload:{operationId:planId}}),MaintenanceInputError);
    assert.equal(validateMaintenanceRequest({action:'warp.apply',payload:{planId},confirm:true}).confirm,true);
    assert.throws(()=>validateMaintenanceRequest({action:'warp.apply',payload:{planId:'../'},confirm:true}),MaintenanceInputError);
});

test('subscription page and rules are scoped, fixed operations with explicit confirmation', () => {
    const id = 'a'.repeat(32);
    for (const prefix of ['subscriptionpage', 'subscriptionrules']) {
        assert.deepEqual(validateMaintenanceRequest({action:prefix+'.status'}).payload,{});
        assert.throws(()=>validateMaintenanceRequest({action:prefix+'.status',payload:{target:'https://example.com'}}),MaintenanceInputError);
        for (const [action,payload] of [['apply',{planId:id}],['recover',{operationId:id}]] as const) {
            assert.throws(()=>validateMaintenanceRequest({action:prefix+'.'+action,payload}),/Explicit confirmation required/);
            assert.deepEqual(validateMaintenanceRequest({action:prefix+'.'+action,payload,confirm:true}).payload,payload);
            assert.throws(()=>validateMaintenanceRequest({action:prefix+'.'+action,payload:{...payload,command:'docker compose down'},confirm:true}),MaintenanceInputError);
        }
    }
    for (const target of ['standard','orion','dark_premium','light_glass','color_modern']) {
        assert.deepEqual(validateMaintenanceRequest({action:'subscriptionpage.plan',payload:{target}}).payload,{target});
    }
    for(const target of ['../foo','https://bad.example/foo','Orion',null,true]) {
        assert.throws(()=>validateMaintenanceRequest({action:'subscriptionpage.plan',payload:{target}}),MaintenanceInputError);
    }
    const p={preset:'strict',disablePaths:null,serveJson:null,hwidEnabled:true,hwidLimit:3,restoreId:null};
    assert.deepEqual(validateMaintenanceRequest({action:'subscriptionrules.plan',payload:p}).payload,p);
    for (const bad of [{...p,hwidLimit:0},{...p,hwidLimit:true},{...p,hwidEnabled:1},{...p,restoreId:id},{...p,preset:'bad'}, {...p,path:'/etc/passwd'}]) {
        assert.throws(()=>validateMaintenanceRequest({action:'subscriptionrules.plan',payload:bad}),MaintenanceInputError);
    }
    const restore={preset:'unchanged',disablePaths:null,serveJson:null,hwidEnabled:null,hwidLimit:null,restoreId:'rules-20261227-000000.json'};
    assert.deepEqual(validateMaintenanceRequest({action:'subscriptionrules.plan',payload:restore}).payload,restore);
    assert.throws(()=>validateMaintenanceRequest({action:'subscriptionrules.plan',payload:{...restore,restoreId:'../../rules.json'}}),MaintenanceInputError);
});

test('Telegram backup and SOCKS operations have fixed payloads, strict confirmation and secret-safe errors',()=>{
    const valid={token:'123456789:abcdefghijklmnopqrstuvwx',chatId:'-1001234567890',recipient:'age1'+'q'.repeat(58),intervalHours:24,scheduleEnabled:false};
    assert.deepEqual(validateMaintenanceRequest({action:'telegram.status'}).payload,{});
    assert.throws(()=>validateMaintenanceRequest({action:'telegram.configure',payload:valid}),/Explicit confirmation required/);
    assert.deepEqual(validateMaintenanceRequest({action:'telegram.configure',payload:valid,confirm:true}).payload,valid);
    for(const bad of [{...valid,chatId:'@channel'},{...valid,recipient:'AGE-SECRET-KEY-1foo'},{...valid,intervalHours:1},{...valid,url:'https://example.com'},{...valid,token:'SECRET'}])
        assert.throws(()=>validateMaintenanceRequest({action:'telegram.configure',payload:bad,confirm:true}), e=>e instanceof MaintenanceInputError&&!e.message.includes('SECRET'));
    const plain={...valid,recipient:'',encryptionEnabled:false,plaintextAcknowledged:true};
    assert.deepEqual(validateMaintenanceRequest({action:'telegram.configure',payload:plain,confirm:true}).payload,plain);
    for (const bad of [{...plain,plaintextAcknowledged:false},{...plain,encryptionEnabled:true},{...plain,encryptionEnabled:'false'},{...plain,plaintextAcknowledged:'true'}]) {
        assert.throws(()=>validateMaintenanceRequest({action:'telegram.configure',payload:bad,confirm:true}),MaintenanceInputError);
    }
    for(const action of ['telegram.test','telegram.proxy.test','telegram.proxy.start','telegram.proxy.stop','telegram.proxy.remove','telegram.age.install','telegram.send']) {
        const payload=action==='telegram.send'?{backupId:null}:{};
        assert.throws(()=>validateMaintenanceRequest({action,payload}),/Explicit confirmation required/);
        assert.equal(validateMaintenanceRequest({action,payload,confirm:true}).confirm,true);
        assert.throws(()=>validateMaintenanceRequest({action,payload:{...payload,command:'ssh ...'},confirm:true}),MaintenanceInputError);
    }
    const p={mode:'external',host:'8.8.8.8',port:1080,username:'u',password:'p',nodeUuid:''};
    assert.deepEqual(validateMaintenanceRequest({action:'telegram.proxy.save',payload:p,confirm:true}).payload,p);
    for(const bad of [{...p,host:'socks://example.com'},{...p,username:'a:b'},{...p,port:0},{...p,password:'a\nb'}])
        assert.throws(()=>validateMaintenanceRequest({action:'telegram.proxy.save',payload:bad,confirm:true}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'telegram.send',payload:{backupId:'../../secret'},confirm:true}),MaintenanceInputError);
});

test('restore read-only status, exact ticket contract and release gate', () => {
    const backupId='rwx-20261227T115000Z-001122334455.tar.gz';
    assert.deepEqual(validateMaintenanceRequest({action:'backup.restore.status'}).payload,{});
    assert.deepEqual(validateMaintenanceRequest({action:'backup.restore.plan',payload:{backupId}}).payload,{backupId});
    for (const payload of [{backupId:'../../shadow'},{backupId,path:'/tmp/other'},{backupId,confirm:true},{}])
        assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.plan',payload}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.status',payload:{backupId}}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.apply',payload:{backupId},confirm:true}),MaintenanceInputError);
    const restorePlanId='a'.repeat(16),sha256='b'.repeat(64);
    assert.deepEqual(validateMaintenanceRequest({action:'backup.restore.status',payload:{restorePlanId}}).payload,{restorePlanId});
    assert.deepEqual(validateMaintenanceRequest({action:'backup.restore.cache.plan'}).payload,{});
    for(const payload of [{restorePlanId:'../bad'},{restorePlanId:restorePlanId+'\n'},{restorePlanId,backupId}])
        assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.status',payload}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.cache.plan',payload:{path:'/tmp'}}),MaintenanceInputError);
    validateRestorePayload('backup.restore.apply',{backupId,sha256,restorePlanId});
    validateRestorePayload('backup.restore.recover',{restorePlanId});
    for(const payload of [{backupId,sha256},{backupId,sha256,restorePlanId,extra:true},
        {backupId,sha256:'A'.repeat(64),restorePlanId},{backupId,sha256:sha256+'\n',restorePlanId},
        {backupId,sha256,restorePlanId:'a'.repeat(15)},{backupId:'../../shadow',sha256,restorePlanId}])
        assert.throws(()=>validateRestorePayload('backup.restore.apply',payload),MaintenanceInputError);
    for(const payload of [{},{restorePlanId:'bad'},{restorePlanId,backupId}])
        assert.throws(()=>validateRestorePayload('backup.restore.recover',payload),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.apply',payload:{backupId,sha256,restorePlanId}}),/Explicit confirmation required/);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.recover',payload:{restorePlanId}}),/Explicit confirmation required/);
    assert.equal(RESTORE_TRANSPORT_WRITES_ENABLED,false);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.apply',payload:{backupId,sha256,restorePlanId},confirm:true}),/Restore write action is not released/);
    assert.throws(()=>validateMaintenanceRequest({action:'backup.restore.recover',payload:{restorePlanId},confirm:true}),/Restore write action is not released/);
});

test('qualified reverse cascade gate admits only explicit actions and validated payloads', () => {
    const spec = {
        entryUuid: '00000000-0000-0000-0000-000000000001',
        exitUuid: '00000000-0000-0000-0000-000000000002',
        sourceHostUuid: '00000000-0000-0000-0000-000000000007',
        clientPort: 9443, bridgePort: 18001, tunnelPort: 20022, sshPort: 21001,
        mode: 'reverse', remark: 'Fixture reverse transport',
        squadUuids: ['00000000-0000-0000-0000-000000000008'],
    };
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.cascade.catalog' }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.cascade.plan', payload: spec }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.cascade.status', payload: { operationId: 'a'.repeat(32) } }).confirm, false);
    for (const [action, payload] of [
        ['tunnels.cascade.apply', { planId: 'a'.repeat(32) }],
        ['tunnels.cascade.recover', { operationId: 'b'.repeat(32) }],
    ] as const) {
        assert.throws(() => validateMaintenanceRequest({ action, payload }), MaintenanceInputError);
        assert.equal(validateMaintenanceRequest({ action, payload, confirm: true }).confirm, true);
    }
    for (const action of ['tunnels.direct.shell', 'tunnels.management.catalog', 'tunnels.cascade.shell']) {
        assert.throws(() => validateMaintenanceRequest({ action, confirm: true }), MaintenanceInputError);
    }
    assert.throws(() => validateMaintenanceRequest({ action: 'tunnels.cascade.plan', payload: { ...spec, sshCommand: 'not permitted' } }), MaintenanceInputError);
});

test('NetBird fixed-origin JOIN plan requires the exact approved control origin and one public IP', () => {
    const node='7e234a94-c8f5-4e16-b25b-698d4ffe8b66';
    const install={includePanel:true,nodeUuids:[node],join:false,managementUrl:'https://api.netbird.io'};
    const join={...install,join:true,managementUrl:'https://mesh.example.net',fixedOriginIp:'8.8.4.4'};
    const check=(payload:unknown)=>validateMaintenanceRequest({action:'netbird.setup.plan',payload});
    assert.deepEqual(check(install).payload,install);
    assert.deepEqual(check(join).payload,join);
    assert.deepEqual(check({...install,includePanel:false}).payload,{...install,includePanel:false});
    assert.throws(()=>check({...join,includePanel:false}),MaintenanceInputError);
    assert.throws(()=>check({...install,fixedOriginIp:join.fixedOriginIp}), MaintenanceInputError);
    assert.throws(()=>check({...install,managementUrl:join.managementUrl}), MaintenanceInputError);
    assert.throws(()=>check({...join,fixedOriginIp:undefined}), MaintenanceInputError);
    for(const managementUrl of ['https://api.netbird.io','https://netbird.io','https://x.netbird.io','https://mesh.example.net/',
        'https://mesh.example.net:443','https://mesh.example.net/path','https://mesh.example.net?x=1',
        'https://u@mesh.example.net','https://Mesh.example.net','https://8.8.4.4','https://mesh.local',
        'https://mesh.internal','https://mesh.example','https://mesh..example.net','https://-mesh.example.net',
        'https://mesh.example.net\n','http://mesh.example.net'])
        assert.throws(()=>check({...join,managementUrl}), MaintenanceInputError);
    for(const fixedOriginIp of ['0.0.0.1','10.0.0.1','100.64.0.1','100.127.255.255','127.0.0.1','169.254.169.254','172.16.0.1',
        '172.31.255.255','192.0.0.1','192.0.2.1','192.168.0.1','192.88.99.1','198.18.0.1','198.19.0.1',
        '198.51.100.1','203.0.113.1','224.0.0.1','240.0.0.1','255.255.255.255','256.0.0.1','08.8.4.4',
        '8.8.4.4/32','8.8.4.4:443','8.8.4.4\n','::ffff:8.8.4.4','8.8.4.4 8.8.8.8'])
        assert.throws(()=>check({...join,fixedOriginIp}), MaintenanceInputError);
    for(const payload of [{...join,nodeUuids:[node,node.toUpperCase()]},{...join,includePanel:false,nodeUuids:[]},
        {...join,setupKeys:{panel:'private-setup-key-123456'}},{...join,confirm:true}])
        assert.throws(()=>check(payload),e=>e instanceof MaintenanceInputError&&!e.message.includes('private-setup-key'));
});

test('fixed-origin JOIN plan forwards only to the existing local maintenance transport; apply remains explicitly confirmed', async()=>{
    const payload={includePanel:true,nodeUuids:[],join:true,managementUrl:'https://mesh.example.net',fixedOriginIp:'8.8.4.4'};
    const result={status:'ok',state:'planned',planId:'a'.repeat(32),applyEnabled:false,join:true,managementUrl:payload.managementUrl,fixedOriginIp:payload.fixedOriginIp};
    const body=JSON.stringify({ok:true,result});
    const {transport,requests}=fakeTransport(fakeResponse({'content-type':'application/json','content-length':String(Buffer.byteLength(body))},body));
    assert.deepEqual(await transport.execute({action:'netbird.setup.plan',payload}),{ok:true,result});
    assert.equal(requests[0].options.socketPath,MAINTENANCE_SOCKET);
    assert.equal(requests[0].options.hostname,undefined);
    assert.deepEqual(JSON.parse(requests[0].body!),{action:'netbird.setup.plan',payload,confirm:false});
    const apply={planId:result.planId,setupKeys:{panel:'one-time-fixture-123456'}};
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload:apply}),/Explicit confirmation required/);
    assert.deepEqual(validateMaintenanceRequest({action:'netbird.setup.apply',payload:apply,confirm:true}).payload,apply);
    // The apply request accepts only the already-bound plan ID and one-time keys;
    // changing the address or origin at apply time is never accepted.
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload:{...apply,fixedOriginIp:'8.8.8.8'},confirm:true}),MaintenanceInputError);
});
