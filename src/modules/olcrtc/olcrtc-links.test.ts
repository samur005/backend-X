import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attachOlcrtcToRenderedSubscription,
    buildOlcrtcSubDocument,
    buildOlcrtcUri,
    generateOlcrtcKey,
    isValidOlcrtcKey,
    olcrtcHumanBytes,
    olcrtcKeyId,
    olcrtcSubscriptionRemark,
    olcrtcTransportParams,
    parseOlcrtcUri,
    resolveOlcrtcTransport,
    sanitizeOlcrtcRemark,
    sanitizeOlcrtcTransportOptions,
    validateOlcrtcRoomId,
    validateOlcrtcServer,
} from './olcrtc-links';

const KEY = 'a'.repeat(64);

describe('olcrtc keys', () => {
    it('generates 64 lowercase hex chars, unique', () => {
        const a = generateOlcrtcKey();
        const b = generateOlcrtcKey();
        assert.ok(isValidOlcrtcKey(a));
        assert.ok(isValidOlcrtcKey(b));
        assert.notEqual(a, b);
        assert.equal(isValidOlcrtcKey('ABC'), false);
    });

    it('key id is hex(sha256(raw bytes))[:16] like olcrtc /stats', () => {
        // sha256 of 32 zero bytes = 66687aadf862bd776c8fc18b8e9f8e20...
        assert.equal(olcrtcKeyId('0'.repeat(64)), '66687aadf862bd77');
    });
});

describe('olcrtc transports', () => {
    it('uses the provider default when empty', () => {
        assert.equal(resolveOlcrtcTransport('jitsi', '').transport, 'datachannel');
        assert.equal(resolveOlcrtcTransport('vkcalls', '').transport, 'vp8channel');
        assert.equal(resolveOlcrtcTransport('telemost', '').transport, 'vp8channel');
        assert.equal(resolveOlcrtcTransport('max', '').transport, 'datachannel');
    });

    it('uses the settings default only when the provider supports it', () => {
        assert.equal(resolveOlcrtcTransport('jitsi', '', 'seichannel').transport, 'seichannel');
        assert.equal(resolveOlcrtcTransport('vkcalls', '', 'seichannel').transport, 'vp8channel');
    });

    it('rejects invalid pairs', () => {
        const res = resolveOlcrtcTransport('vkcalls', 'datachannel');
        assert.equal(res.transport, null);
        assert.match(res.error ?? '', /not supported by vkcalls/);
        assert.match(resolveOlcrtcTransport('telemost', 'seichannel').error ?? '', /telemost/);
        assert.equal(resolveOlcrtcTransport('telemost', 'videochannel').transport, 'videochannel');
    });
});

describe('olcrtc server validation', () => {
    const base = {
        provider: 'jitsi' as const,
        transport: 'datachannel' as const,
        roomId: '',
        autoGenerateRoom: true,
        authToken: '',
        statsPort: 18970,
        maxSessionDuration: '',
    };

    it('accepts auto-generated jitsi', () => {
        assert.equal(validateOlcrtcServer(base), null);
    });

    it('needs a room when the provider cannot generate', () => {
        assert.match(
            validateOlcrtcServer({ ...base, provider: 'telemost', transport: 'vp8channel' }) ?? '',
            /cannot be generated/,
        );
    });

    it('vkcalls needs a link or an organizer token', () => {
        const vk = { ...base, provider: 'vkcalls' as const, transport: 'vp8channel' as const };
        assert.match(validateOlcrtcServer(vk) ?? '', /organizer token/);
        assert.equal(validateOlcrtcServer({ ...vk, hasOrganizerToken: true }), null);
        assert.equal(
            validateOlcrtcServer({ ...vk, roomId: 'https://vk.com/call/join/AbC_12-x' }),
            null,
        );
    });

    it('wbstream datachannel and max need authToken', () => {
        assert.match(
            validateOlcrtcServer({
                ...base,
                provider: 'wbstream',
                roomId: 'room1',
            }) ?? '',
            /authToken/,
        );
        assert.match(
            validateOlcrtcServer({ ...base, provider: 'max', roomId: 'room1' }) ?? '',
            /authToken/,
        );
    });

    it('checks stats port and durations', () => {
        assert.match(validateOlcrtcServer({ ...base, statsPort: 0 }) ?? '', /stats port/);
        assert.equal(validateOlcrtcServer({ ...base, maxSessionDuration: '1h30m' }), null);
        assert.match(validateOlcrtcServer({ ...base, maxSessionDuration: 'soon' }) ?? '', /30m/);
        assert.match(validateOlcrtcServer({ ...base, maxSessionDuration: '0s' }) ?? '', /positive/);
    });

    it('validates room id shapes', () => {
        assert.equal(validateOlcrtcRoomId('jitsi', 'https://meet.example.org/abc'), null);
        assert.equal(validateOlcrtcRoomId('jitsi', 'meet.example.org/abc'), null);
        assert.match(validateOlcrtcRoomId('jitsi', 'abc') ?? '', /jitsi/);
        assert.equal(validateOlcrtcRoomId('salutejazz', 'abcd:pass'), null);
        assert.match(validateOlcrtcRoomId('salutejazz', 'abcd') ?? '', /salutejazz/);
        assert.match(validateOlcrtcRoomId('vkcalls', 'https://vk.com/foo') ?? '', /vkcalls/);
        assert.match(validateOlcrtcRoomId('telemost', 'a#b') ?? '', /separators/);
        assert.match(validateOlcrtcRoomId('telemost', 'a b') ?? '', /whitespace/);
    });
});

describe('olcrtc:// URI', () => {
    it('builds the documented shape without params', () => {
        const uri = buildOlcrtcUri({
            provider: 'jitsi',
            transport: 'datachannel',
            roomId: 'https://meet.example.org/room1',
            key: KEY,
            remark: '🇪🇪 Эстония',
        });
        assert.equal(
            uri,
            `olcrtc://jitsi?datachannel@https://meet.example.org/room1#${KEY}$🇪🇪 Эстония`,
        );
        const parsed = parseOlcrtcUri(uri);
        assert.equal(parsed?.provider, 'jitsi');
        assert.equal(parsed?.roomId, 'https://meet.example.org/room1');
        assert.equal(parsed?.key, KEY);
        assert.equal(parsed?.remark, '🇪🇪 Эстония');
    });

    it('emits transport params only when set', () => {
        assert.equal(olcrtcTransportParams('vp8channel', {}), '');
        assert.equal(
            olcrtcTransportParams('vp8channel', { vp8: { fps: 60, batchSize: 64 } }),
            '<vp8-fps=60&vp8-batch=64>',
        );
        assert.equal(
            olcrtcTransportParams('seichannel', { sei: { fps: 30, ackTimeoutMs: 2000 } }),
            '<fps=30&ack-ms=2000>',
        );
        assert.equal(
            olcrtcTransportParams('videochannel', {
                video: { width: 1080, height: 1080, codec: 'qrcode', qrRecovery: 'low' },
            }),
            '<video-w=1080&video-h=1080&video-codec=qrcode&video-qr-recovery=low>',
        );
        // Tuning for another transport is ignored.
        assert.equal(olcrtcTransportParams('datachannel', { vp8: { fps: 60 } }), '');
        const uri = buildOlcrtcUri({
            provider: 'telemost',
            transport: 'vp8channel',
            options: { vp8: { fps: 25 } },
            roomId: '12345',
            key: KEY,
            remark: 'RU',
        });
        assert.equal(uri, `olcrtc://telemost?vp8channel<vp8-fps=25>@12345#${KEY}$RU`);
        assert.deepEqual(parseOlcrtcUri(uri)?.params, { 'vp8-fps': '25' });
    });

    it('strips $ and newlines from the remark', () => {
        assert.equal(sanitizeOlcrtcRemark(' a$b\nc  '), 'ab c');
    });

    it('sanitizes transport options from JSON', () => {
        assert.deepEqual(
            sanitizeOlcrtcTransportOptions({
                vp8: { fps: 60, batchSize: -1 },
                video: { codec: 'bogus', width: 720 },
                junk: 1,
            }),
            { vp8: { fps: 60 }, video: { width: 720 } },
        );
        assert.deepEqual(sanitizeOlcrtcTransportOptions(null), {});
    });
});

describe('olcrtc subscription naming', () => {
    it('prefers the host remark as-is, never prefixes or appends', () => {
        assert.equal(
            olcrtcSubscriptionRemark({
                hostRemark: '  🇪🇪 Эстония  ',
                nodeName: 'est.example.com',
                settingsRemark: 'olcRTC',
            }),
            '🇪🇪 Эстония',
        );
    });

    it('falls back to node name, then settings remark, then olcRTC', () => {
        assert.equal(olcrtcSubscriptionRemark({ hostRemark: ' ', nodeName: 'NL-1' }), 'NL-1');
        assert.equal(olcrtcSubscriptionRemark({ settingsRemark: 'My RTC' }), 'My RTC');
        assert.equal(olcrtcSubscriptionRemark({}), 'olcRTC');
    });
});

describe('olcrtc sub.md document', () => {
    it('renders global and per-server tags', () => {
        const doc = buildOlcrtcSubDocument({
            name: 'olcRTC',
            entries: [{ uri: `olcrtc://jitsi?datachannel@m/r#${KEY}$EE`, name: 'EE' }],
            usedBytes: 1024 * 1024 * 1024,
            limitBytes: 10 * 1024 * 1024 * 1024,
            now: new Date(1_700_000_000_000),
        });
        const lines = doc.trim().split('\n');
        assert.equal(lines[0], '#name: olcRTC');
        assert.equal(lines[1], '#update: 1700000000');
        assert.ok(lines.includes('#used: 1gb/10gb'));
        assert.ok(lines.includes('#available: 9gb'));
        assert.ok(lines.includes(`olcrtc://jitsi?datachannel@m/r#${KEY}$EE`));
        assert.ok(lines.includes('##name: EE'));
    });

    it('formats bytes', () => {
        assert.equal(olcrtcHumanBytes(0), '0b');
        assert.equal(olcrtcHumanBytes(1536), '1.5kb');
    });
});

describe('attachOlcrtcToRenderedSubscription', () => {
    const link = `olcrtc://jitsi?datachannel@m/r#${KEY}$EE`;

    it('appends to base64 and replaces previous olcrtc lines', () => {
        const body = Buffer.from(`vless://TEST_UUID@example.com:443#x\n${link}-old`).toString('base64');
        const out = attachOlcrtcToRenderedSubscription('XRAY_BASE64', body, [link]);
        const lines = Buffer.from(out, 'base64').toString('utf8').split('\n');
        assert.deepEqual(lines, ['vless://TEST_UUID@example.com:443#x', link]);
    });

    it('handles a plain-text body', () => {
        const out = attachOlcrtcToRenderedSubscription('XRAY_BASE64', 'vless://TEST_UUID@example.com:443#x', [link]);
        assert.equal(Buffer.from(out, 'base64').toString('utf8'), `vless://TEST_UUID@example.com:443#x\n${link}`);
    });

    it('leaves other formats untouched', () => {
        assert.equal(attachOlcrtcToRenderedSubscription('SINGBOX', '{}', [link]), '{}');
        assert.equal(attachOlcrtcToRenderedSubscription('XRAY_BASE64', 'abc', []), 'abc');
    });
});
