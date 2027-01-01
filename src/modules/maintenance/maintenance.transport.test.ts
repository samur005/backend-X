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
    const installPlan = { nodeUuid, operation: 'install', active: true, autostart: true, watchdogMinutes: 5, domains: [], inbounds: [] };
    assert.deepEqual(validateMaintenanceRequest({action:'warp.plan', payload:installPlan}).payload, installPlan);
    const uninstallPlan = { nodeUuid, operation: 'uninstall', active: false, autostart: false, watchdogMinutes: 0, domains: [], inbounds: [], keepAccount: true };
    assert.deepEqual(validateMaintenanceRequest({action:'warp.plan', payload:uninstallPlan}).payload, uninstallPlan);
    for (const p of [
        {...installPlan, active: false},
        {...installPlan, keepAccount: true},
        {...installPlan, domains: ['example.com'], inbounds: [nodeUuid]},
        {...uninstallPlan, active: true},
        {...uninstallPlan, autostart: true},
        {...uninstallPlan, watchdogMinutes: 5},
        {...uninstallPlan, keepAccount: 'yes'},
        {...uninstallPlan, extra: 1},
    ])
        assert.throws(()=>validateMaintenanceRequest({action:'warp.plan',payload:p}),MaintenanceInputError);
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
    for (const action of ['tunnels.direct.shell', 'tunnels.management.shell', 'tunnels.management.autofailover', 'tunnels.cascade.shell']) {
        assert.throws(() => validateMaintenanceRequest({ action, confirm: true }), MaintenanceInputError);
    }
    assert.throws(() => validateMaintenanceRequest({ action: 'tunnels.cascade.plan', payload: { ...spec, sshCommand: 'not permitted' } }), MaintenanceInputError);
});

test('CDN xHTTP maintenance actions enforce allowlist, validation and confirmation', () => {
    const validPlan = {
        nodeUuid: '842ad0f5-0f54-402b-b98e-d673b524cf90',
        profileUuid: 'befddf29-4402-49db-bc28-0c456b07cb2e',
        countryLabel: '🇫🇮 Финляндия',
        cdnDomain: 'top3761830152.mwscdn.ru',
        originPort: 2053,
        path: '/static/media/live/segment0.ts',
        squadUuids: ['85d0d66c-4976-4cd9-b308-9387c2d73b38'],
    };
    assert.equal(validateMaintenanceRequest({ action: 'cdn4g.catalog' }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'cdn4g.status' }).confirm, false);
    assert.deepEqual(validateMaintenanceRequest({ action: 'cdn4g.plan', payload: validPlan }).payload, validPlan);
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'cdn4g.plan', payload: { ...validPlan, tag: 'Finland-CDN-XHTTP', remark: '🇫🇮 Финляндия 4G' } }).payload.tag,
        'Finland-CDN-XHTTP',
    );
    assert.equal(
        validateMaintenanceRequest({ action: 'cdn4g.remove.plan', payload: { operationId: 'a'.repeat(32) } }).confirm,
        false,
    );

    for (const [action, payload] of [
        ['cdn4g.apply', { planId: 'a'.repeat(32) }],
        ['cdn4g.recover', { operationId: 'b'.repeat(32) }],
        ['cdn4g.remove.apply', { planId: 'c'.repeat(32) }],
    ] as const) {
        assert.throws(() => validateMaintenanceRequest({ action, payload }), MaintenanceInputError);
        assert.equal(validateMaintenanceRequest({ action, payload, confirm: true }).confirm, true);
    }

    // Reject bad domains, paths, ports, empty squads, extra fields
    for (const bad of [
        { ...validPlan, cdnDomain: '127.0.0.1' },
        { ...validPlan, cdnDomain: 'evil.local' },
        { ...validPlan, path: '/static/../etc/passwd' },
        { ...validPlan, path: 'no-leading-slash' },
        { ...validPlan, originPort: 443 },
        { ...validPlan, squadUuids: [] },
        { ...validPlan, extra: 'nope' },
    ]) {
        assert.throws(() => validateMaintenanceRequest({ action: 'cdn4g.plan', payload: bad }), MaintenanceInputError);
    }
    assert.throws(() => validateMaintenanceRequest({ action: 'cdn4g.shell', confirm: true }), MaintenanceInputError);
});

test('Full-cycle Xray inbound template actions enforce allowlist, validation and confirmation', () => {
    const basePlan = {
        templateId: 'vless-tcp-reality',
        profileUuid: 'befddf29-4402-49db-bc28-0c456b07cb2e',
        nodeUuids: ['842ad0f5-0f54-402b-b98e-d673b524cf90'],
        squadUuids: ['85d0d66c-4976-4cd9-b308-9387c2d73b38'],
        port: 443,
        realityTarget: 'www.google.com:443',
        serverNames: ['www.google.com'],
        shortIds: ['a1b2c3d4'],
    };
    assert.equal(validateMaintenanceRequest({ action: 'inboundtemplate.catalog' }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'inboundtemplate.status' }).confirm, false);
    assert.equal(
        validateMaintenanceRequest({
            action: 'inboundtemplate.inspect',
            payload: { nodeUuid: '842ad0f5-0f54-402b-b98e-d673b524cf90' },
        }).confirm,
        false,
    );
    assert.deepEqual(validateMaintenanceRequest({ action: 'inboundtemplate.plan', payload: basePlan }).payload, basePlan);

    for (const templateId of [
        'vless-tcp-reality', 'vless-xhttp-reality', 'vless-tcp-tls', 'vless-ws', 'vless-grpc',
        'vless-xhttp', 'vless-httpupgrade', 'trojan-tcp-tls', 'trojan-reality', 'trojan-ws',
        'shadowsocks-2022', 'shadowsocks-classic', 'hysteria2',
    ]) {
        assert.equal(
            validateMaintenanceRequest({
                action: 'inboundtemplate.plan',
                payload: { ...basePlan, templateId },
            }).payload.templateId,
            templateId,
        );
    }

    for (const [action, payload] of [
        ['inboundtemplate.apply', { planId: 'a'.repeat(32) }],
        ['inboundtemplate.recover', { operationId: 'b'.repeat(32) }],
        ['inboundtemplate.remove.apply', { planId: 'c'.repeat(32) }],
    ] as const) {
        assert.throws(() => validateMaintenanceRequest({ action, payload }), MaintenanceInputError);
        assert.equal(validateMaintenanceRequest({ action, payload, confirm: true }).confirm, true);
    }

    for (const bad of [
        { ...basePlan, templateId: 'invalid-tpl' },
        { ...basePlan, port: 0 },
        { ...basePlan, certificateFile: '/etc/letsencrypt/../shadow' },
        { ...basePlan, path: '/bad//path' },
        { ...basePlan, extraField: 'nope' },
        { ...basePlan, squadUuids: [] },
    ]) {
        assert.throws(() => validateMaintenanceRequest({ action: 'inboundtemplate.plan', payload: bad }), MaintenanceInputError);
    }
});
