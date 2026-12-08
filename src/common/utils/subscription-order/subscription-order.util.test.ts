import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    placeSidecarBlocksInSingboxJson,
    placeSidecarBlocksInYaml,
    ISidecarSubscriptionBlock,
} from './sidecar-blocks.util';
import {
    decodeBase64SubscriptionLines,
    encodeBase64SubscriptionLines,
    mergeSubscriptionEntriesByViewPosition,
} from './subscription-order.util';

const e = (link: string, viewPosition: number | null) => ({ link, viewPosition });

describe('mergeSubscriptionEntriesByViewPosition', () => {
    it('interleaves sidecar links into Xray links by viewPosition', () => {
        const base = [e('vless://a', 1), e('vless://b', 3), e('vless://c', 5)];
        const sidecar = [e('anytls://x', 2), e('mierus://y', 4)];
        assert.deepEqual(
            mergeSubscriptionEntriesByViewPosition(base, sidecar).map((item) => item.link),
            ['vless://a', 'anytls://x', 'vless://b', 'mierus://y', 'vless://c'],
        );
    });

    it('puts a sidecar host moved to the top first', () => {
        const base = [e('vless://a', 2), e('vless://b', 3)];
        const sidecar = [e('qwdtt://config?x', 1)];
        assert.deepEqual(
            mergeSubscriptionEntriesByViewPosition(base, sidecar).map((item) => item.link),
            ['qwdtt://config?x', 'vless://a', 'vless://b'],
        );
    });

    it('orders sidecar links of different protocols among themselves', () => {
        const base = [e('vless://a', 10)];
        const sidecar = [e('naive+https://n', 3), e('vpn://awg', 1), e('olcrtc://o', 2)];
        assert.deepEqual(
            mergeSubscriptionEntriesByViewPosition(base, sidecar).map((item) => item.link),
            ['vpn://awg', 'olcrtc://o', 'naive+https://n', 'vless://a'],
        );
    });

    it('keeps links of one host together (naive h2/h3)', () => {
        const base = [e('vless://a', 1), e('vless://b', 3)];
        const sidecar = [e('http2://n', 2), e('naive+https://n', 2), e('naive+quic://n', 2)];
        assert.deepEqual(
            mergeSubscriptionEntriesByViewPosition(base, sidecar).map((item) => item.link),
            ['vless://a', 'http2://n', 'naive+https://n', 'naive+quic://n', 'vless://b'],
        );
    });

    it('appends sidecar links without a panel host (raw-node fallback) at the end', () => {
        const base = [e('vless://a', 1)];
        const sidecar = [e('anytls://fallback', null), e('mierus://m', 0)];
        // viewPosition 0 is before 1
        assert.deepEqual(
            mergeSubscriptionEntriesByViewPosition(base, sidecar).map((item) => item.link),
            ['mierus://m', 'vless://a', 'anytls://fallback'],
        );
    });

    it('preserves the emitted Xray order when it is shuffled', () => {
        const base = [e('vless://c', 5), e('vless://a', 1), e('vless://b', 3)];
        assert.deepEqual(
            mergeSubscriptionEntriesByViewPosition(base, []).map((item) => item.link),
            ['vless://c', 'vless://a', 'vless://b'],
        );
    });

    it('round-trips base64 bodies', () => {
        const body = encodeBase64SubscriptionLines(['vless://a', 'anytls://x']);
        assert.deepEqual(decodeBase64SubscriptionLines(body), ['vless://a', 'anytls://x']);
        assert.deepEqual(decodeBase64SubscriptionLines(''), []);
    });
});

const block = (
    protocol: ISidecarSubscriptionBlock['protocol'],
    positions: (number | null)[],
): ISidecarSubscriptionBlock => ({
    protocol,
    entries: positions.map((position, index) => e(`${protocol}://l${index}`, position)),
    attach: (_type, body) => body,
});

describe('placeSidecarBlocksInSingboxJson', () => {
    const body = JSON.stringify({
        log: {},
        outbounds: [{ type: 'vless', tag: 'a' }],
        anytls: { links: ['anytls://x'] },
        naive: { links: ['naive+https://n'] },
    });

    it('moves sidecar keys before outbounds when all sidecar hosts are above Xray hosts', () => {
        const result = placeSidecarBlocksInSingboxJson(
            body,
            [block('anytls', [1]), block('naive', [2])],
            [5, 6],
        );
        assert.deepEqual(Object.keys(JSON.parse(result)), ['log', 'anytls', 'naive', 'outbounds']);
    });

    it('orders sidecar keys by viewPosition', () => {
        const result = placeSidecarBlocksInSingboxJson(
            body,
            [block('anytls', [2]), block('naive', [1])],
            [5],
        );
        assert.deepEqual(Object.keys(JSON.parse(result)), ['log', 'naive', 'anytls', 'outbounds']);
    });

    it('keeps sidecar keys at the end when sidecar hosts are below or mixed', () => {
        const below = placeSidecarBlocksInSingboxJson(
            body,
            [block('anytls', [9]), block('naive', [8])],
            [5],
        );
        assert.deepEqual(Object.keys(JSON.parse(below)), ['log', 'outbounds', 'naive', 'anytls']);
        const mixed = placeSidecarBlocksInSingboxJson(
            body,
            [block('anytls', [1]), block('naive', [8])],
            [5],
        );
        assert.deepEqual(Object.keys(JSON.parse(mixed)), ['log', 'outbounds', 'anytls', 'naive']);
    });

    it('returns arrays (Xray JSON) unchanged', () => {
        const arrayBody = JSON.stringify([{ remarks: 'a' }]);
        assert.equal(
            placeSidecarBlocksInSingboxJson(arrayBody, [block('anytls', [1])], [2]),
            arrayBody,
        );
    });
});

describe('placeSidecarBlocksInYaml', () => {
    const body = [
        'mixed-port: 7890',
        'proxies:',
        '  - name: a',
        '    type: vless',
        'proxy-groups:',
        '  - name: g',
        '',
        '# Remnawave X: qWDTT is not a native Clash/mihomo/stash proxy type.',
        'qwdtt:',
        '  links:',
        '    - "qwdtt://config?x"',
        'anytls:',
        '  links:',
        '    - "anytls://x"',
        '',
    ].join('\n');

    it('moves sidecar blocks (with their comments) before proxies when they are above', () => {
        const result = placeSidecarBlocksInYaml(
            body,
            [block('qwdtt', [1]), block('anytls', [2])],
            [3, 4],
        );
        const lines = result.split('\n');
        assert.ok(
            lines.indexOf('# Remnawave X: qWDTT is not a native Clash/mihomo/stash proxy type.') <
                lines.indexOf('proxies:'),
        );
        assert.ok(lines.indexOf('qwdtt:') < lines.indexOf('anytls:'));
        assert.ok(lines.indexOf('anytls:') < lines.indexOf('proxies:'));
        assert.ok(result.includes('    - "anytls://x"'));
    });

    it('keeps sidecar blocks at the end otherwise', () => {
        const result = placeSidecarBlocksInYaml(
            body,
            [block('qwdtt', [7]), block('anytls', [2])],
            [3],
        );
        const lines = result.split('\n');
        assert.ok(lines.indexOf('proxies:') < lines.indexOf('anytls:'));
        assert.ok(lines.indexOf('anytls:') < lines.indexOf('qwdtt:'));
    });
});
