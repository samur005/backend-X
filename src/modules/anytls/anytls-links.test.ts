import { describe, expect, test } from 'bun:test';

import {
    attachAnytlsToJsonConfig,
    attachAnytlsToRenderedSubscription,
    attachAnytlsToYamlConfig,
    hostForUri,
    renderAnytlsLink,
} from './anytls-links';

const SIMPLE =
    'anytls://testpass@de.example.com:56010?security=tls&insecure=1&sni=de.example.com&alpn=h2,http/1.1#Germany';

const SPECIAL =
    'anytls://p%40ss%20word%2Fx@node.example.com:56010?security=tls&sni=node.example.com&alpn=h2,http/1.1#Steal%20%C2%B7%20AnyTLS';

const V6 = 'anytls://abc@[2001:db8::1]:56010?security=tls&alpn=h2,http/1.1';

describe('anytls:// links (3s-ui anytlsLink / getTlsParams)', () => {
    test('matches the 3s-ui fixture for a simple password and insecure TLS', () => {
        const got = renderAnytlsLink({
            password: 'testpass',
            server: 'de.example.com',
            port: 56010,
            remark: 'Germany',
            tls: { sni: 'de.example.com', insecure: true },
        });
        expect(got).toBe(SIMPLE);
    });

    test('encodes userinfo and the fragment the way Go url.URL does', () => {
        const got = renderAnytlsLink({
            password: 'p@ss word/x',
            server: 'node.example.com',
            port: 56010,
            remark: 'Steal · AnyTLS',
            tls: { sni: 'node.example.com' },
        });
        expect(got).toBe(SPECIAL);
    });

    test('brackets an IPv6 literal in the authority', () => {
        expect(hostForUri('2001:db8::1')).toBe('[2001:db8::1]');
        expect(hostForUri('[2001:db8::1]')).toBe('[2001:db8::1]');
        expect(hostForUri('example.com:443')).toBe('example.com:443');
        expect(
            renderAnytlsLink({
                password: 'abc',
                server: '2001:db8::1',
                port: 56010,
                tls: { alpn: 'h2,http/1.1' },
            }),
        ).toBe(V6);
    });

    test('writes alpn raw so clients do not negotiate http%2F1.1', () => {
        const got = renderAnytlsLink({
            password: 'x',
            server: 'example.com',
            port: 56010,
            tls: { alpn: ['h2', 'http/1.1'] },
        });
        expect(got).toContain('alpn=h2,http/1.1');
        expect(got).not.toContain('http%2F1.1');
        expect(got).toContain('security=tls');
        expect(got).not.toContain('insecure=');
    });

    test('drops an alpn value that would inject query parameters', () => {
        const got = renderAnytlsLink({
            password: 'x',
            server: 'example.com',
            port: 56010,
            tls: { alpn: 'h2,http/1.1&evil=1' },
        });
        expect(got).not.toContain('evil=1');
        expect(got).not.toContain('alpn=');
    });
});

describe('attachAnytlsToRenderedSubscription', () => {
    const link = SIMPLE;

    test('appends anytls:// lines to an XRAY_BASE64 subscription', () => {
        const body = Buffer.from('vless://a\nqwdtt://b').toString('base64');
        const out = attachAnytlsToRenderedSubscription('XRAY_BASE64', body, [link]);
        expect(Buffer.from(out, 'base64').toString('utf8')).toBe(`vless://a\nqwdtt://b\n${link}`);
    });

    test('coexists with already-attached qWDTT and AWG lines', () => {
        const body = Buffer.from('vless://a\nqwdtt://b\nvpn://c').toString('base64');
        const out = attachAnytlsToRenderedSubscription('XRAY_BASE64', body, [link]);
        expect(Buffer.from(out, 'base64').toString('utf8')).toBe(
            `vless://a\nqwdtt://b\nvpn://c\n${link}`,
        );
    });

    test('puts links on a JSON object and leaves a top-level array alone', () => {
        const json = JSON.parse(attachAnytlsToJsonConfig('{"outbounds":[]}', [link]));
        expect(json.anytls.links).toEqual([link]);
        expect(attachAnytlsToJsonConfig('[1]', [link])).toBe('[1]');
    });

    test('appends an anytls YAML block', () => {
        const yaml = attachAnytlsToYamlConfig('proxies: []\n', [link]);
        expect(yaml).toContain('anytls:');
        expect(yaml).toContain(JSON.stringify(link));
    });

    test('leaves browser bodies and empty link lists alone', () => {
        expect(attachAnytlsToRenderedSubscription('BROWSER', 'x', [link])).toBe('x');
        expect(attachAnytlsToRenderedSubscription('XRAY_JSON', '{}', [])).toBe('{}');
        expect(
            JSON.parse(attachAnytlsToRenderedSubscription('SINGBOX', '{}', [link])).anytls.links,
        ).toEqual([link]);
        expect(attachAnytlsToRenderedSubscription('MIHOMO', '', [link])).toContain('anytls:');
    });
});
