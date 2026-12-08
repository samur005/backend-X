import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attachNaiveToBase64Subscription,
    attachNaiveToJsonConfig,
    attachNaiveToRenderedSubscription,
    attachNaiveToYamlConfig,
    encodeNaiveQuery,
    renderNaiveLinks,
    shouldUseNaiveHost,
} from './naive-links';

/**
 * Expected links were printed by Go: the 3s-ui naiveLink function (and its
 * encodeParams, linkURL, addParams, HostForURI helpers), copied verbatim
 * from util/genLink.go into a standalone program and run for each input.
 */
const GO_CASES = [
    {
        name: 'both-basic',
        user: 'alice',
        password: 'p@ss w0rd/x?',
        network: '',
        server: 'de.example.com',
        port: 56012,
        remark: 'Germany',
        sni: 'de.example.com',
        alpn: [],
        insecure: false,
        links: [
            'http2://YWxpY2U6cEBzcyB3MHJkL3g/QGRlLmV4YW1wbGUuY29tOjU2MDEy?padding=1&peer=de.example.com&tfo=0#Germany',
            'naive+https://alice:p%40ss%20w0rd%2Fx%3F@de.example.com:56012?padding=1&peer=de.example.com&tfo=0#Germany-h2',
            'naive+quic://alice:p%40ss%20w0rd%2Fx%3F@de.example.com:56012?padding=1&peer=de.example.com&tfo=0#Germany-h3',
        ],
    },
    {
        name: 'tcp-insecure-alpn',
        user: 'bob',
        password: 'secret',
        network: 'tcp',
        server: '203.0.113.7',
        port: 56012,
        remark: 'Steal · naive',
        sni: ' sni.example.com ',
        alpn: ['h2', 'http/1.1'],
        insecure: true,
        links: [
            'http2://Ym9iOnNlY3JldEAyMDMuMC4xMTMuNzo1NjAxMg==?padding=1&peer=sni.example.com&alpn=h2,http/1.1&insecure=1&tfo=0#Steal%20%C2%B7%20naive',
            'naive+https://bob:secret@203.0.113.7:56012?padding=1&peer=sni.example.com&alpn=h2,http/1.1&insecure=1&tfo=0#Steal%20%C2%B7%20naive-h2',
        ],
    },
    {
        name: 'udp-ipv6',
        user: 'carol',
        password: 'pw%41+x',
        network: 'udp',
        server: '2001:db8::1',
        port: 8443,
        remark: '',
        sni: '',
        alpn: [],
        insecure: false,
        links: [
            'http2://Y2Fyb2w6cHclNDEreEBbMjAwMTpkYjg6OjFdOjg0NDM=?padding=1&tfo=0',
            'naive+quic://carol:pw%2541+x@[2001:db8::1]:8443?padding=1&tfo=0#-h3',
        ],
    },
    {
        name: 'notls-both-unicode',
        user: 'дима',
        password: 'пароль 1',
        network: '',
        server: '[2001:db8::2]',
        port: 56012,
        remark: 'Нода #1 (x)',
        sni: '',
        alpn: [],
        insecure: false,
        links: [
            'http2://0LTQuNC80LA60L/QsNGA0L7Qu9GMIDFAWzIwMDE6ZGI4OjoyXTo1NjAxMg==?padding=1&tfo=0#%D0%9D%D0%BE%D0%B4%D0%B0%20%231%20(x)',
            'naive+https://%D0%B4%D0%B8%D0%BC%D0%B0:%D0%BF%D0%B0%D1%80%D0%BE%D0%BB%D1%8C%201@[2001:db8::2]:56012?padding=1&tfo=0#%D0%9D%D0%BE%D0%B4%D0%B0%20%231%20(x)-h2',
            'naive+quic://%D0%B4%D0%B8%D0%BC%D0%B0:%D0%BF%D0%B0%D1%80%D0%BE%D0%BB%D1%8C%201@[2001:db8::2]:56012?padding=1&tfo=0#%D0%9D%D0%BE%D0%B4%D0%B0%20%231%20(x)-h3',
        ],
    },
    {
        name: 'slashy-b64',
        user: 'u~~',
        password: '???>>>',
        network: 'tcp',
        server: 'n.example.org',
        port: 1,
        remark: 'a/b',
        sni: 'n.example.org',
        alpn: [],
        insecure: false,
        links: [
            'http2://dX5+Oj8/Pz4+PkBuLmV4YW1wbGUub3JnOjE=?padding=1&peer=n.example.org&tfo=0#a/b',
            'naive+https://u~~:%3F%3F%3F%3E%3E%3E@n.example.org:1?padding=1&peer=n.example.org&tfo=0#a/b-h2',
        ],
    },
    {
        name: 'alpn-injection-dropped',
        user: 'eve',
        password: 'x',
        network: 'udp',
        server: 'e.example.org',
        port: 56012,
        remark: 'E',
        sni: '',
        alpn: ['h2&evil=1'],
        insecure: false,
        links: [
            'http2://ZXZlOnhAZS5leGFtcGxlLm9yZzo1NjAxMg==?padding=1&tfo=0#E',
            'naive+quic://eve:x@e.example.org:56012?padding=1&tfo=0#E-h3',
        ],
    },
] as const;

describe('renderNaiveLinks (3s-ui parity)', () => {
    for (const fixture of GO_CASES) {
        it(`matches the Go output: ${fixture.name}`, () => {
            const links = renderNaiveLinks({
                name: fixture.user,
                password: fixture.password,
                network: fixture.network,
                server: fixture.server,
                port: fixture.port,
                remark: fixture.remark,
                tls: {
                    sni: fixture.sni,
                    alpn: [...fixture.alpn],
                    insecure: fixture.insecure,
                },
            });
            assert.deepEqual(
                links.map((link) => link.uri),
                [...fixture.links],
            );
        });
    }

    it('names the links: bare remark for http2://, -h2 / -h3 for the others', () => {
        const links = renderNaiveLinks({
            name: 'alice',
            password: 'pw',
            server: 'a.example.com',
            port: 56012,
            remark: 'DE',
        });
        assert.deepEqual(
            links.map((link) => [link.kind, link.remark]),
            [
                ['http2', 'DE'],
                ['https', 'DE-h2'],
                ['quic', 'DE-h3'],
            ],
        );
    });

    it('emits one transport per network', () => {
        const base = { name: 'u', password: 'p', server: 'a.example.com', port: 1 };
        const kinds = (network: string) =>
            renderNaiveLinks({ ...base, network }).map((link) => link.kind);
        assert.deepEqual(kinds('tcp'), ['http2', 'https']);
        assert.deepEqual(kinds('udp'), ['http2', 'quic']);
        assert.deepEqual(kinds('both'), ['http2', 'https', 'quic']);
        assert.deepEqual(kinds(''), ['http2', 'https', 'quic']);
    });

    it('returns no link without a name or a password', () => {
        assert.deepEqual(
            renderNaiveLinks({ name: '', password: 'p', server: 'a.example.com', port: 1 }),
            [],
        );
        assert.deepEqual(
            renderNaiveLinks({ name: 'u', password: '', server: 'a.example.com', port: 1 }),
            [],
        );
    });

    it('does not double-bracket an IPv6 server', () => {
        const [legacy, https] = renderNaiveLinks({
            name: 'u',
            password: 'p',
            server: '[2001:db8::1]',
            port: 2,
            network: 'tcp',
        });
        assert.ok(https?.uri.includes('@[2001:db8::1]:2?'));
        assert.equal(
            Buffer.from(legacy!.uri.slice('http2://'.length).split('?')[0]!, 'base64').toString(),
            'u:p@[2001:db8::1]:2',
        );
    });
});

describe('encodeNaiveQuery', () => {
    it('keeps the given order, escapes values and keeps a safe alpn raw', () => {
        assert.equal(
            encodeNaiveQuery([
                { key: 'padding', value: '1' },
                { key: 'peer', value: 'a b&c' },
                { key: 'alpn', value: 'h2,http/1.1' },
                { key: 'tfo', value: '0' },
            ]),
            'padding=1&peer=a+b%26c&alpn=h2,http/1.1&tfo=0',
        );
    });

    it('drops an alpn with characters outside the ALPN set', () => {
        assert.equal(
            encodeNaiveQuery([
                { key: 'alpn', value: 'h2&evil=1' },
                { key: 'tfo', value: '0' },
            ]),
            'tfo=0',
        );
    });
});

describe('shouldUseNaiveHost', () => {
    it('rejects empty, private and loopback hosts', () => {
        assert.equal(shouldUseNaiveHost('', 56012), false);
        assert.equal(shouldUseNaiveHost('10.0.0.1', 56012), false);
        assert.equal(shouldUseNaiveHost('localhost', 56012), false);
        assert.equal(shouldUseNaiveHost('de.example.com', 56012), true);
    });
});

describe('subscription attach helpers', () => {
    const links = ['naive+https://u:p@h.example.com:1?padding=1&tfo=0#a-h2'];

    it('appends to a base64 subscription once', () => {
        const body = Buffer.from('vless://x', 'utf8').toString('base64');
        const merged = attachNaiveToBase64Subscription(body, links);
        const again = attachNaiveToBase64Subscription(merged, links);
        assert.equal(merged, again);
        assert.deepEqual(Buffer.from(merged, 'base64').toString().split('\n'), [
            'vless://x',
            links[0],
        ]);
    });

    it('adds a naive block to a JSON config and leaves arrays alone', () => {
        const parsed = JSON.parse(attachNaiveToJsonConfig('{"a":1}', links));
        assert.deepEqual(parsed, { a: 1, naive: { links } });
        assert.equal(attachNaiveToJsonConfig('[1]', links), '[1]');
        assert.equal(attachNaiveToJsonConfig('not json', links), 'not json');
    });

    it('adds a naive block to a YAML config', () => {
        const out = attachNaiveToYamlConfig('proxies: []\n', links);
        assert.ok(out.endsWith(`naive:\n  links:\n    - ${JSON.stringify(links[0])}\n`));
    });

    it('dispatches on the template type', () => {
        assert.equal(attachNaiveToRenderedSubscription('UNKNOWN', 'body', links), 'body');
        assert.equal(attachNaiveToRenderedSubscription('MIHOMO', 'x: 1\n', []), 'x: 1\n');
        assert.ok(attachNaiveToRenderedSubscription('MIHOMO', 'x: 1\n', links).includes('naive:'));
    });
});

describe('renderNaiveLinks: link selection x network x legacy link', () => {
    const base = {
        name: 'alice',
        password: 'pw',
        server: 'a.example.com',
        port: 56012,
        remark: 'DE',
        tls: { sni: 'a.example.com' },
    };
    const all = renderNaiveLinks(base);
    const legacy = all[0]!;
    const h2 = all[1]!;
    const h3 = all[2]!;

    // network -> transports the listener serves
    const networks: Array<[string | undefined, boolean, boolean]> = [
        [undefined, true, true],
        ['', true, true],
        ['both', true, true],
        ['tcp', true, false],
        ['udp', false, true],
    ];
    const selects: Array<string | undefined> = [undefined, 'all', 'h2', 'h3'];
    const legacies: Array<boolean | undefined> = [undefined, true, false];

    for (const [network, netTcp, netUdp] of networks) {
        for (const linkSelect of selects) {
            for (const includeLegacyLink of legacies) {
                const expectLegacy = includeLegacyLink !== false;
                const expectH2 = netTcp && linkSelect !== 'h3';
                const expectH3 = netUdp && linkSelect !== 'h2';
                const expected = [
                    ...(expectLegacy ? [legacy] : []),
                    ...(expectH2 ? [h2] : []),
                    ...(expectH3 ? [h3] : []),
                ];
                it(`network=${JSON.stringify(network)} linkSelect=${JSON.stringify(linkSelect)} legacy=${JSON.stringify(includeLegacyLink)}`, () => {
                    const links = renderNaiveLinks({
                        ...base,
                        network,
                        linkSelect,
                        includeLegacyLink,
                    });
                    assert.deepEqual(links, expected);
                    // Suffixes are kept even when only one modern link is emitted.
                    for (const link of links) {
                        if (link.kind === 'https') assert.equal(link.remark, 'DE-h2');
                        if (link.kind === 'quic') assert.equal(link.remark, 'DE-h3');
                    }
                });
            }
        }
    }

    it('h3 selected on a tcp listener emits nothing modern (only legacy when enabled)', () => {
        assert.deepEqual(
            renderNaiveLinks({ ...base, network: 'tcp', linkSelect: 'h3' }).map((l) => l.kind),
            ['http2'],
        );
        assert.deepEqual(
            renderNaiveLinks({
                ...base,
                network: 'tcp',
                linkSelect: 'h3',
                includeLegacyLink: false,
            }),
            [],
        );
    });

    it('h2 selected on a udp listener emits nothing modern (only legacy when enabled)', () => {
        assert.deepEqual(
            renderNaiveLinks({ ...base, network: 'udp', linkSelect: 'h2' }).map((l) => l.kind),
            ['http2'],
        );
        assert.deepEqual(
            renderNaiveLinks({
                ...base,
                network: 'udp',
                linkSelect: 'h2',
                includeLegacyLink: false,
            }),
            [],
        );
    });
});
