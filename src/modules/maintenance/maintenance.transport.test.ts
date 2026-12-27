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
