import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attachTrustTunnelToBase64Subscription,
    attachTrustTunnelToJsonConfig,
    attachTrustTunnelToRenderedSubscription,
    attachTrustTunnelToYamlConfig,
    encodeTlsVarint,
    linkProtocols,
    remarkFor,
    renderTrustTunnelDeepLink,
    renderTrustTunnelLink,
    shouldUseTrustTunnelHost,
    type ITrustTunnelLinkInput,
} from './trusttunnel-links';

/**
 * The way AntiBS2client reads a trusttunnel:// link (LinkParser.split +
 * userPass): fragment at the first '#', query at the first '?', userinfo up
 * to the last '@', then percent-decode and split user:pass at the first ':'.
 */
function parseLikeAntiBs2(link: string) {
    let rest = link.slice('trusttunnel://'.length);
    let fragment = '';
    const hash = rest.indexOf('#');
    if (hash >= 0) {
        fragment = decodeURIComponent(rest.slice(hash + 1));
        rest = rest.slice(0, hash);
    }
    const query = new Map<string, string>();
    const q = rest.indexOf('?');
    if (q >= 0) {
        for (const pair of rest.slice(q + 1).split('&')) {
            const eq = pair.indexOf('=');
            query.set(
                decodeURIComponent(pair.slice(0, eq)),
                decodeURIComponent(pair.slice(eq + 1)),
            );
        }
        rest = rest.slice(0, q);
    }
    const at = rest.lastIndexOf('@');
    const userinfo = decodeURIComponent(rest.slice(0, at));
    const hostPort = rest.slice(at + 1);
    const colon = userinfo.indexOf(':');
    let host: string;
    let port: number;
    if (hostPort.startsWith('[')) {
        const end = hostPort.indexOf(']');
        host = hostPort.slice(1, end);
        port = Number(hostPort.slice(end + 2));
    } else {
        const c = hostPort.lastIndexOf(':');
        host = hostPort.slice(0, c);
        port = Number(hostPort.slice(c + 1));
    }
    return {
        user: userinfo.slice(0, colon),
        pass: userinfo.slice(colon + 1),
        host,
        port,
        query,
        fragment,
    };
}

function readVarint(buf: Buffer, offset: number): [number, number] {
    const first = buf[offset] ?? 0;
    const size = 1 << (first >> 6);
    let value = first & 0x3f;
    for (let i = 1; i < size; i++) {
        value = value * 256 + (buf[offset + i] ?? 0);
    }
    return [value, offset + size];
}

/** DEEP_LINK.md TLV decoder for the tests. */
function decodeDeepLink(link: string): Map<number, Buffer[]> {
    assert.ok(link.startsWith('tt://?'));
    const payload = Buffer.from(link.slice('tt://?'.length), 'base64url');
    const out = new Map<number, Buffer[]>();
    let offset = 0;
    while (offset < payload.length) {
        const [tag, afterTag] = readVarint(payload, offset);
        const [length, afterLength] = readVarint(payload, afterTag);
        const value = payload.subarray(afterLength, afterLength + length);
        out.set(tag, [...(out.get(tag) ?? []), value]);
        offset = afterLength + length;
    }
    return out;
}

const base: ITrustTunnelLinkInput = {
    name: 'alice',
    password: 'p@ss word:#?/&=+%',
    server: 'de.example.com',
    port: 56013,
    sni: 'vpn.example.com',
    protocol: 'http2',
    remark: 'DE 🇩🇪 #1',
};

describe('trusttunnel:// links', () => {
    it('renders the AntiBS2client form', () => {
        assert.equal(
            renderTrustTunnelLink(base),
            'trusttunnel://alice:p%40ss%20word%3A%23%3F%2F%26%3D%2B%25@de.example.com:56013?sni=vpn.example.com#DE%20%F0%9F%87%A9%F0%9F%87%AA%20%231',
        );
        assert.equal(
            renderTrustTunnelLink({
                ...base,
                password: 'x',
                protocol: 'http3',
                insecure: true,
                remark: 'DE-h3',
            }),
            'trusttunnel://alice:x@de.example.com:56013?sni=vpn.example.com&insecure=1&quic=1#DE-h3',
        );
        assert.ok(!renderTrustTunnelLink(base).includes('+'));
    });

    it('round-trips through the AntiBS2client parser rules', () => {
        const parsed = parseLikeAntiBs2(
            renderTrustTunnelLink({
                ...base,
                server: '2001:db8::1',
                protocol: 'http3',
                insecure: true,
            }),
        );
        assert.equal(parsed.user, 'alice');
        assert.equal(parsed.pass, base.password);
        assert.equal(parsed.host, '2001:db8::1');
        assert.equal(parsed.port, 56013);
        assert.equal(parsed.query.get('sni'), 'vpn.example.com');
        assert.equal(parsed.query.get('insecure'), '1');
        assert.equal(parsed.query.get('quic'), '1');
        assert.equal(parsed.fragment, base.remark);
    });

    it('no link for unusable credentials', () => {
        assert.equal(renderTrustTunnelLink({ ...base, name: '' }), '');
        assert.equal(renderTrustTunnelLink({ ...base, password: '' }), '');
        assert.equal(renderTrustTunnelLink({ ...base, name: 'a:b' }), '');
        assert.equal(renderTrustTunnelDeepLink({ ...base, sni: '' }), '');
    });

    it('splits h2 and h3', () => {
        assert.deepEqual(linkProtocols('both'), ['http2', 'http3']);
        assert.deepEqual(linkProtocols('http2'), ['http2']);
        assert.deepEqual(linkProtocols('http3'), ['http3']);
        assert.equal(remarkFor('DE', 'http2', 'both'), 'DE');
        assert.equal(remarkFor('DE', 'http3', 'both'), 'DE-h3');
        assert.equal(remarkFor('DE', 'http3', 'http3'), 'DE');
    });
});

describe('tt:// deep links (DEEP_LINK.md v2)', () => {
    it('encodes RFC 9000 varints', () => {
        assert.deepEqual([...encodeTlsVarint(37)], [0x25]);
        assert.deepEqual([...encodeTlsVarint(15293)], [0x7b, 0xbd]);
        assert.deepEqual([...encodeTlsVarint(494878333)], [0x9d, 0x7f, 0x3e, 0x7d]);
    });

    it('carries the endpoint fields', () => {
        const link = renderTrustTunnelDeepLink({
            ...base,
            protocol: 'http3',
            insecure: true,
            hasIpv6: false,
        });
        assert.ok(!/[+/=]/.test(link.slice(6)));
        const fields = decodeDeepLink(link);
        const text = (tag: number) => fields.get(tag)?.[0]?.toString('utf8');
        assert.deepEqual([...(fields.get(0x00)?.[0] ?? [])], [2]);
        assert.equal(text(0x01), 'vpn.example.com');
        assert.equal(text(0x02), 'de.example.com:56013');
        assert.equal(text(0x05), 'alice');
        assert.equal(text(0x06), base.password);
        assert.deepEqual([...(fields.get(0x07)?.[0] ?? [])], [1]);
        assert.deepEqual([...(fields.get(0x09)?.[0] ?? [])], [2]);
        assert.deepEqual([...(fields.get(0x04)?.[0] ?? [])], [0]);
        assert.equal(text(0x0c), base.remark);
    });

    it('omits defaults and brackets IPv6 addresses', () => {
        const fields = decodeDeepLink(
            renderTrustTunnelDeepLink({ ...base, server: '2001:db8::1', remark: '' }),
        );
        assert.equal(fields.get(0x02)?.[0]?.toString('utf8'), '[2001:db8::1]:56013');
        assert.deepEqual([...(fields.get(0x09)?.[0] ?? [])], [1]);
        assert.equal(fields.has(0x07), false);
        assert.equal(fields.has(0x04), false);
        assert.equal(fields.has(0x0c), false);
    });
});

describe('subscription attach', () => {
    const links = ['trusttunnel://a:b@example.com:56013?sni=trusttunnel.remnawave&insecure=1#DE'];

    it('base64 subscription gets the links appended once', () => {
        const body = Buffer.from('vless://x@example.com:443#a', 'utf8').toString('base64');
        const merged = attachTrustTunnelToBase64Subscription(body, links);
        const lines = Buffer.from(merged, 'base64').toString('utf8').split('\n');
        assert.deepEqual(lines, ['vless://x@example.com:443#a', links[0]]);
        assert.equal(attachTrustTunnelToBase64Subscription(merged, links), merged);
    });

    it('json and yaml templates carry a trusttunnel block', () => {
        assert.deepEqual(
            JSON.parse(attachTrustTunnelToJsonConfig('{"outbounds":[]}', links)).trusttunnel,
            {
                links,
            },
        );
        assert.ok(
            attachTrustTunnelToYamlConfig('proxies: []\n', links).includes(
                'trusttunnel:\n  links:\n',
            ),
        );
        assert.ok(
            attachTrustTunnelToRenderedSubscription('MIHOMO', '', links).includes('trusttunnel:'),
        );
        assert.equal(attachTrustTunnelToRenderedSubscription('UNKNOWN', 'x', links), 'x');
    });

    it('private hosts are not used for links', () => {
        assert.equal(shouldUseTrustTunnelHost('10.0.0.1', 56013), false);
        assert.equal(shouldUseTrustTunnelHost('de.example.com', 56013), true);
    });
});
