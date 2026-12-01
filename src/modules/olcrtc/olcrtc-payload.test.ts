import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    buildOlcrtcNodePayload,
    IOlcrtcPeerRow,
    IOlcrtcServerRow,
    IOlcrtcSettingsRow,
    olcrtcCounterDelta,
    olcrtcHostVisibleToUser,
    OLCRTC_DEFAULT_JITSI_INSTANCE,
    olcrtcPayloadFingerprint,
    resolveOlcrtcJitsiInstance,
} from './olcrtc-payload';

const settings: IOlcrtcSettingsRow = {
    enabled: true,
    defaultTransport: '',
    defaultJitsiInstance: 'meet.example.org',
    dns: '8.8.8.8:53',
    maxSessionDuration: '',
};

function server(over: Partial<IOlcrtcServerRow> = {}): IOlcrtcServerRow {
    return {
        enabled: true,
        provider: 'jitsi',
        transport: '',
        roomId: '',
        autoGenerateRoom: true,
        jitsiInstance: '',
        authToken: '',
        dns: '',
        maxSessionDuration: '',
        dtlsProfile: '',
        statsPort: 18970,
        transportOptions: {},
        debug: false,
        ...over,
    };
}

const peers: IOlcrtcPeerRow[] = [
    { key: 'b'.repeat(64), enabled: true, user: { id: 20n, status: 'ACTIVE' } },
    { key: 'a'.repeat(64), enabled: true, user: { id: 3n, status: 'ACTIVE' } },
    { key: 'c'.repeat(64), enabled: false, user: { id: 4n, status: 'ACTIVE' } },
    { key: 'd'.repeat(64), enabled: true, user: { id: 5n, status: 'EXPIRED' } },
];

describe('buildOlcrtcNodePayload', () => {
    it('auto-generates when no room and sends only live keys, sorted', () => {
        const payload = buildOlcrtcNodePayload({
            settings,
            nodeDisabled: false,
            server: server(),
            peers,
        });
        assert.equal(payload.enabled, true);
        assert.deepEqual(payload.instance, {
            provider: 'jitsi',
            transport: 'datachannel',
            autoGenerateRoom: true,
            jitsiInstance: 'meet.example.org',
            dns: '8.8.8.8:53',
            statsPort: 18970,
        });
        assert.deepEqual(payload.keys, [
            { id: '20', key: 'b'.repeat(64) },
            { id: '3', key: 'a'.repeat(64) },
        ]);
        assert.equal(JSON.stringify(payload).includes('organizerToken'), false);
    });

    it('sends a stored room and only the matching tuning block', () => {
        const payload = buildOlcrtcNodePayload({
            settings,
            nodeDisabled: false,
            server: server({
                provider: 'telemost',
                roomId: '12345',
                transport: 'vp8channel',
                transportOptions: { vp8: { fps: 30 }, sei: { fps: 10 } },
                maxSessionDuration: '6h',
                debug: true,
            }),
            peers: [],
        });
        assert.deepEqual(payload.instance, {
            provider: 'telemost',
            transport: 'vp8channel',
            roomId: '12345',
            dns: '8.8.8.8:53',
            maxSessionDuration: '6h',
            statsPort: 18970,
            vp8: { fps: 30 },
            debug: true,
        });
        assert.deepEqual(payload.keys, []);
    });

    it('is disabled when settings, server or node are off', () => {
        const off = { enabled: false, instance: null, keys: [] };
        assert.deepEqual(
            buildOlcrtcNodePayload({
                settings: { ...settings, enabled: false },
                nodeDisabled: false,
                server: server(),
                peers,
            }),
            off,
        );
        assert.deepEqual(
            buildOlcrtcNodePayload({
                settings,
                nodeDisabled: false,
                server: server({ enabled: false }),
                peers,
            }),
            off,
        );
        assert.deepEqual(
            buildOlcrtcNodePayload({ settings, nodeDisabled: true, server: server(), peers }),
            off,
        );
    });

    it('fingerprint changes with keys', () => {
        const a = buildOlcrtcNodePayload({
            settings,
            nodeDisabled: false,
            server: server(),
            peers,
        });
        const b = buildOlcrtcNodePayload({
            settings,
            nodeDisabled: false,
            server: server(),
            peers: peers.slice(1),
        });
        assert.notEqual(olcrtcPayloadFingerprint(a), olcrtcPayloadFingerprint(b));
        assert.equal(olcrtcPayloadFingerprint(a), olcrtcPayloadFingerprint({ ...a }));
    });
});

describe('resolveOlcrtcJitsiInstance', () => {
    it('prefers the server host, then the default, and skips meet.egovm.ru', () => {
        assert.equal(OLCRTC_DEFAULT_JITSI_INSTANCE, 'meet.mamba.group');
        assert.equal(resolveOlcrtcJitsiInstance(' meet.a.org ', 'meet.b.org'), 'meet.a.org');
        assert.equal(resolveOlcrtcJitsiInstance('', 'meet.b.org'), 'meet.b.org');
        assert.equal(resolveOlcrtcJitsiInstance('meet.egovm.ru', 'meet.b.org'), 'meet.b.org');
        assert.equal(resolveOlcrtcJitsiInstance('', 'MEET.EGOVM.RU'), undefined);
        assert.equal(resolveOlcrtcJitsiInstance('', ''), undefined);
    });

    it('omits a dead default from the node payload so the node probes its pool', () => {
        const payload = buildOlcrtcNodePayload({
            settings: { ...settings, defaultJitsiInstance: 'meet.egovm.ru' },
            nodeDisabled: false,
            server: server({ jitsiInstance: '' }),
            peers: [],
        });
        assert.equal(payload.instance?.jitsiInstance, undefined);
    });
});

describe('olcrtcCounterDelta', () => {
    it('first sighting counts nothing', () => {
        assert.deepEqual(olcrtcCounterDelta(undefined, { rxBytes: 500, txBytes: 900 }), {
            rx: 0n,
            tx: 0n,
            total: 0n,
        });
        assert.equal(
            olcrtcCounterDelta({ lastRxBytes: null, lastTxBytes: null }, { rxBytes: 5, txBytes: 5 })
                .total,
            0n,
        );
    });

    it('counts positive growth', () => {
        assert.deepEqual(
            olcrtcCounterDelta(
                { lastRxBytes: 100n, lastTxBytes: 200n },
                { rxBytes: 150, txBytes: 260 },
            ),
            { rx: 50n, tx: 60n, total: 110n },
        );
    });

    it('counts from zero after a restart (counter went down)', () => {
        assert.deepEqual(
            olcrtcCounterDelta(
                { lastRxBytes: 1000n, lastTxBytes: 1000n },
                { rxBytes: 40, txBytes: 10 },
            ),
            { rx: 40n, tx: 10n, total: 50n },
        );
    });

    it('per node baselines are independent', () => {
        const nodeA = { lastRxBytes: 100n, lastTxBytes: 100n };
        const nodeB = { lastRxBytes: 5n, lastTxBytes: 5n };
        assert.equal(olcrtcCounterDelta(nodeA, { rxBytes: 110, txBytes: 100 }).total, 10n);
        assert.equal(olcrtcCounterDelta(nodeB, { rxBytes: 5, txBytes: 25 }).total, 20n);
    });
});

describe('olcrtcHostVisibleToUser', () => {
    it('follows the qWDTT/AWG squad rule', () => {
        const allowOnly = {
            internalSquadsMode: 'ALLOW_ONLY',
            internalSquads: [{ squadUuid: 's1' }],
        };
        assert.equal(olcrtcHostVisibleToUser(allowOnly, new Set(['s1'])), true);
        assert.equal(olcrtcHostVisibleToUser(allowOnly, new Set(['s2'])), false);
        const deny = { internalSquadsMode: 'DENY', internalSquads: [{ squadUuid: 's1' }] };
        assert.equal(olcrtcHostVisibleToUser(deny, new Set()), true);
        assert.equal(olcrtcHostVisibleToUser(deny, new Set(['s1'])), false);
        assert.equal(olcrtcHostVisibleToUser(deny, new Set(['s1', 's2'])), true);
    });
});
