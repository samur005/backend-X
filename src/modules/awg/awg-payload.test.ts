import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { generateAwgKeyPair, generateAwgPresharedKey } from './awg-links';
import {
    awgCounterDelta,
    awgHostVisibleToUser,
    awgPayloadFingerprint,
    buildAwgNodePayload,
    IAwgInstanceRow,
    IAwgPeerRow,
} from './awg-payload';
import { emptyObfuscation, generateObfuscation } from './awg-version';

function instance(version = '2.0'): IAwgInstanceRow {
    const keys = generateAwgKeyPair();
    return {
        listenPort: 51820,
        listen: '::',
        privateKey: keys.privateKey,
        publicKey: keys.publicKey,
        subnet: '10.8.1.0/24',
        mtu: 0,
        dns: '1.1.1.1, 8.8.8.8',
        keepalive: 25,
        allowedIps: '0.0.0.0/0, ::/0',
        endpoint: '',
        version,
        ...emptyObfuscation(),
        ...generateObfuscation(version),
    };
}

function peerRow(overrides: Partial<IAwgPeerRow> & { privateKey?: string } = {}): IAwgPeerRow & {
    privateKey: string;
} {
    const keys = generateAwgKeyPair();
    return {
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        presharedKey: generateAwgPresharedKey(),
        address: '10.8.1.2',
        enabled: true,
        bound: true,
        user: { status: 'ACTIVE' },
        ...overrides,
    };
}

describe('buildAwgNodePayload', () => {
    it('matches the node-X contract shape with obfuscation nested', () => {
        const inst = instance('2.0');
        const payload = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: inst,
            peers: [peerRow()],
        });
        assert.equal(payload.enabled, true);
        assert.equal(payload.instance?.privateKey, inst.privateKey);
        assert.equal(payload.instance?.obfuscation.jc, inst.jc);
        assert.equal(payload.instance?.obfuscation.s3, inst.s3);
        assert.equal(payload.instance?.obfuscation.h1, inst.h1);
        assert.ok(!Object.keys(payload.instance ?? {}).includes('jc'));
        assert.equal(payload.instance?.listen, '::');
        assert.equal(payload.instance?.endpoint, undefined);
        assert.deepEqual(
            Object.keys(payload.peers[0]).sort(),
            ['address', 'enabled', 'presharedKey', 'publicKey'].sort(),
        );
    });

    it('never sends a client private key', () => {
        const peer = peerRow();
        const payload = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: instance(),
            peers: [peer],
        });
        assert.ok(!JSON.stringify(payload).includes(peer.privateKey));
    });

    it('drops detached, disabled and inactive users', () => {
        const live = peerRow({ address: '10.8.1.2' });
        const payload = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: instance(),
            peers: [
                live,
                peerRow({ address: '10.8.1.3', bound: false }),
                peerRow({ address: '10.8.1.4', enabled: false }),
                peerRow({ address: '10.8.1.5', user: { status: 'LIMITED' } }),
                peerRow({ address: '10.8.1.6', user: { status: 'EXPIRED' } }),
            ],
        });
        assert.deepEqual(
            payload.peers.map((peer) => peer.address),
            ['10.8.1.2'],
        );
    });

    it('prunes fields the version does not have', () => {
        const inst = { ...instance('1.0'), s3: 20, i1: '<r 10>', headerProtectionKey: 'x' };
        const payload = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: inst,
            peers: [],
        });
        assert.equal(payload.instance?.obfuscation.s3, 0);
        assert.equal(payload.instance?.obfuscation.i1, '');
        assert.equal(payload.instance?.obfuscation.headerProtectionKey, '');
    });

    it('is disabled when AWG is off or the node is disabled', () => {
        const inst = instance();
        assert.equal(
            buildAwgNodePayload({ enabled: false, nodeDisabled: false, instance: inst, peers: [] })
                .enabled,
            false,
        );
        assert.equal(
            buildAwgNodePayload({ enabled: true, nodeDisabled: true, instance: inst, peers: [] })
                .enabled,
            false,
        );
    });

    it('fingerprints change only when the payload changes', () => {
        const inst = instance();
        const peer = peerRow();
        const a = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: inst,
            peers: [peer],
        });
        const b = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: inst,
            peers: [peer],
        });
        const c = buildAwgNodePayload({
            enabled: true,
            nodeDisabled: false,
            instance: inst,
            peers: [{ ...peer, user: { status: 'EXPIRED' } }],
        });
        assert.equal(awgPayloadFingerprint(a), awgPayloadFingerprint(b));
        assert.notEqual(awgPayloadFingerprint(a), awgPayloadFingerprint(c));
    });
});

describe('awgCounterDelta', () => {
    it('counts nothing on first sighting', () => {
        assert.equal(
            awgCounterDelta(
                { lastRxBytes: null, lastTxBytes: null },
                { rxBytes: 900, txBytes: 900 },
            ).total,
            0n,
        );
    });

    it('adds only the difference per peer', () => {
        const d = awgCounterDelta(
            { lastRxBytes: 100n, lastTxBytes: 1000n },
            { rxBytes: 150, txBytes: 1600 },
        );
        assert.deepEqual(d, { rx: 50n, tx: 600n, total: 650n });
    });

    it('treats a counter that went down as a sidecar restart', () => {
        const d = awgCounterDelta(
            { lastRxBytes: 5000n, lastTxBytes: 5000n },
            { rxBytes: 10, txBytes: 20 },
        );
        assert.equal(d.total, 30n);
    });

    it('does not re-add a stable counter (the qWDTT inflation bug)', () => {
        let prev = { lastRxBytes: null as bigint | null, lastTxBytes: null as bigint | null };
        let charged = 0n;
        for (let i = 0; i < 10; i++) {
            const cur = { rxBytes: 1_000_000, txBytes: 2_000_000 };
            charged += awgCounterDelta(prev, cur).total;
            prev = { lastRxBytes: BigInt(cur.rxBytes), lastTxBytes: BigInt(cur.txBytes) };
        }
        assert.equal(charged, 0n);
    });
});

describe('awgHostVisibleToUser', () => {
    it('follows the qWDTT squad rules', () => {
        const allowOnly = {
            internalSquadsMode: 'ALLOW_ONLY',
            internalSquads: [{ squadUuid: 'a' }],
        };
        assert.equal(awgHostVisibleToUser(allowOnly, new Set(['a'])), true);
        assert.equal(awgHostVisibleToUser(allowOnly, new Set(['b'])), false);
        const deny = { internalSquadsMode: 'DENY', internalSquads: [{ squadUuid: 'a' }] };
        assert.equal(awgHostVisibleToUser(deny, new Set()), true);
        assert.equal(awgHostVisibleToUser(deny, new Set(['a'])), false);
        assert.equal(awgHostVisibleToUser(deny, new Set(['a', 'b'])), true);
    });
});
