import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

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
    it('matches the 3s-ui fixture for a simple password and insecure TLS', () => {
        const got = renderAnytlsLink({
            password: 'testpass',
            server: 'de.example.com',
            port: 56010,
            remark: 'Germany',
            tls: { sni: 'de.example.com', insecure: true },
        });
        assert.equal(got, SIMPLE);
    });

    it('encodes userinfo and the fragment the way Go url.URL does', () => {
        const got = renderAnytlsLink({
            password: 'p@ss word/x',
            server: 'node.example.com',
            port: 56010,
            remark: 'Steal · AnyTLS',
            tls: { sni: 'node.example.com' },
        });
        assert.equal(got, SPECIAL);
    });

    it('brackets an IPv6 literal in the authority', () => {
        assert.equal(hostForUri('2001:db8::1'), '[2001:db8::1]');
        assert.equal(hostForUri('[2001:db8::1]'), '[2001:db8::1]');
        assert.equal(hostForUri('example.com:443'), 'example.com:443');
        assert.equal(
            renderAnytlsLink({
                password: 'abc',
                server: '2001:db8::1',
                port: 56010,
                tls: { alpn: 'h2,http/1.1' },
            }),
            V6,
        );
    });

    it('writes alpn raw so clients do not negotiate http%2F1.1', () => {
        const got = renderAnytlsLink({
            password: 'x',
            server: 'example.com',
            port: 56010,
            tls: { alpn: ['h2', 'http/1.1'] },
        });
        assert.ok(got.includes('alpn=h2,http/1.1'));
        assert.ok(!got.includes('http%2F1.1'));
        assert.ok(got.includes('security=tls'));
        assert.ok(!got.includes('insecure='));
    });

    it('drops an alpn value that would inject query parameters', () => {
        const got = renderAnytlsLink({
            password: 'x',
            server: 'example.com',
            port: 56010,
            tls: { alpn: 'h2,http/1.1&evil=1' },
        });
        assert.ok(!got.includes('evil=1'));
        assert.ok(!got.includes('alpn='));
    });
});

describe('attachAnytlsToRenderedSubscription', () => {
    const link = SIMPLE;

    it('appends anytls:// lines to an XRAY_BASE64 subscription', () => {
        const body = Buffer.from('vless://a\nqwdtt://b').toString('base64');
        const out = attachAnytlsToRenderedSubscription('XRAY_BASE64', body, [link]);
        assert.equal(Buffer.from(out, 'base64').toString('utf8'), `vless://a\nqwdtt://b\n${link}`);
    });

    it('coexists with already-attached qWDTT and AWG lines', () => {
        const body = Buffer.from('vless://a\nqwdtt://b\nvpn://c').toString('base64');
        const out = attachAnytlsToRenderedSubscription('XRAY_BASE64', body, [link]);
        assert.equal(
            Buffer.from(out, 'base64').toString('utf8'),
            `vless://a\nqwdtt://b\nvpn://c\n${link}`,
        );
    });

    it('puts links on a JSON object and leaves a top-level array alone', () => {
        const json = JSON.parse(attachAnytlsToJsonConfig('{"outbounds":[]}', [link]));
        assert.deepEqual(json.anytls.links, [link]);
        assert.equal(attachAnytlsToJsonConfig('[1]', [link]), '[1]');
    });

    it('appends an anytls YAML block', () => {
        const yaml = attachAnytlsToYamlConfig('proxies: []\n', [link]);
        assert.ok(yaml.includes('anytls:'));
        assert.ok(yaml.includes(JSON.stringify(link)));
    });

    it('leaves browser bodies and empty link lists alone', () => {
        assert.equal(attachAnytlsToRenderedSubscription('BROWSER', 'x', [link]), 'x');
        assert.equal(attachAnytlsToRenderedSubscription('XRAY_JSON', '{}', []), '{}');
        assert.deepEqual(
            JSON.parse(attachAnytlsToRenderedSubscription('SINGBOX', '{}', [link])).anytls.links,
            [link],
        );
        assert.ok(attachAnytlsToRenderedSubscription('MIHOMO', '', [link]).includes('anytls:'));
    });
});
