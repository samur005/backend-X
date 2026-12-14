import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attachMieruToBase64Subscription,
    attachMieruToJsonConfig,
    attachMieruToRenderedSubscription,
    attachMieruToYamlConfig,
    encodeTrafficPattern,
    goEncodeQuery,
    renderMieruLink,
    shouldUseMieruHost,
} from './mieru-links';

/**
 * Expected links were printed by Go: the 3s-ui mieruLink construction
 * (url.URL{Scheme: "mierus", User: url.UserPassword, Host: HostForURI,
 * RawQuery: url.Values.Encode, Fragment: remark}.String()) for each input,
 * and every one was parsed back by enfein/mieru v3.40.0
 * appctl.URLToClientProfile into the same user, host, port and transport.
 */
const GO_FIXTURES: Array<{
    name: string;
    password: string;
    server: string;
    port: number;
    transport: string;
    remark: string;
    trafficPattern: string;
    multiplexing: string;
    link: string;
}> = [
    {
        name: 'alice',
        password: 'p@ss word',
        server: 'example.com',
        port: 2999,
        transport: 'UDP',
        remark: 'mieru-in',
        trafficPattern: 'CAESAhABGgIIARoCCAI=',
        multiplexing: 'MULTIPLEXING_HIGH',
        link: 'mierus://alice:p%40ss%20word@example.com?multiplexing=MULTIPLEXING_HIGH&port=2999&profile=mieru-in&protocol=UDP&traffic-pattern=CAESAhABGgIIARoCCAI%3D#mieru-in',
    },
    {
        name: 'дима',
        password: 'a:b/c?d#e%f&g=h+i',
        server: '2001:db8::1',
        port: 56011,
        transport: 'TCP',
        remark: 'DE 🇩🇪 #1 (main)',
        trafficPattern: '',
        multiplexing: '',
        link: 'mierus://%D0%B4%D0%B8%D0%BC%D0%B0:a%3Ab%2Fc%3Fd%23e%25f&g=h+i@[2001:db8::1]?port=56011&profile=DE+%F0%9F%87%A9%F0%9F%87%AA+%231+%28main%29&protocol=TCP#DE%20%F0%9F%87%A9%F0%9F%87%AA%20%231%20(main)',
    },
    {
        name: 'bob',
        password: 's3cr3t',
        server: '[2001:db8::2]',
        port: 56011,
        transport: 'udp',
        remark: '',
        trafficPattern: '',
        multiplexing: 'MULTIPLEXING_OFF',
        link: 'mierus://bob:s3cr3t@[2001:db8::2]?multiplexing=MULTIPLEXING_OFF&port=56011&profile=mieru&protocol=UDP',
    },
    {
        name: 'carol~x',
        password: "p!$'()*,;=",
        server: '203.0.113.7',
        port: 443,
        transport: '',
        remark: "a'b%c~!*;/?:@&=+$,",
        trafficPattern: '',
        multiplexing: '',
        link: 'mierus://carol~x:p%21$%27%28%29%2A,;=@203.0.113.7?port=443&profile=a%27b%25c~%21%2A%3B%2F%3F%3A%40%26%3D%2B%24%2C&protocol=TCP#a%27b%25c~!*;/?:@&=+$,',
    },
];

/** proto.Marshal(&appctlpb.TrafficPattern{Seed, UnlockAll}), base64. */
const GO_TRAFFIC_PATTERNS: Array<{ seed: number; unlockAll: boolean; base64: string }> = [
    {
        seed: 42,
        unlockAll: false,
        base64: 'CCo=',
    },
    {
        seed: -7,
        unlockAll: true,
        base64: 'CPn//////////wEQAQ==',
    },
    {
        seed: 0,
        unlockAll: false,
        base64: 'CAA=',
    },
    {
        seed: 2147483647,
        unlockAll: false,
        base64: 'CP////8H',
    },
    {
        seed: -2147483648,
        unlockAll: true,
        base64: 'CICAgID4/////wEQAQ==',
    },
];

describe('mierus:// links', () => {
    for (const fixture of GO_FIXTURES) {
        it(`matches 3s-ui mieruLink for ${fixture.name}@${fixture.server}`, () => {
            assert.equal(
                renderMieruLink({
                    name: fixture.name,
                    password: fixture.password,
                    server: fixture.server,
                    port: fixture.port,
                    transport: fixture.transport,
                    remark: fixture.remark,
                    trafficPattern: fixture.trafficPattern,
                    multiplexing: fixture.multiplexing,
                }),
                fixture.link,
            );
        });
    }

    it('3s-ui test shape: port in the query, not the authority', () => {
        const link = renderMieruLink({
            name: 'alice',
            password: 'p@ss word',
            server: 'example.com',
            port: 2999,
            transport: 'UDP',
            remark: 'mieru-in',
            trafficPattern: 'CAESAhABGgIIARoCCAI=',
            multiplexing: 'MULTIPLEXING_HIGH',
        });
        assert.equal(link.startsWith('mierus://alice:p%40ss%20word@example.com?'), true);
        assert.doesNotMatch(link, /example\.com:\d/);
    });

    it('no link without a name or password', () => {
        assert.equal(
            renderMieruLink({ name: '', password: 'x', server: 'a.example', port: 1 }),
            '',
        );
        assert.equal(
            renderMieruLink({ name: 'x', password: '', server: 'a.example', port: 1 }),
            '',
        );
    });

    it('query keys are sorted like url.Values.Encode', () => {
        assert.equal(
            goEncodeQuery({ protocol: 'TCP', port: '1', 'traffic-pattern': 'a=', profile: 'p q' }),
            'port=1&profile=p+q&protocol=TCP&traffic-pattern=a%3D',
        );
    });
});

describe('traffic pattern', () => {
    for (const item of GO_TRAFFIC_PATTERNS) {
        it(`seed ${item.seed} unlockAll ${item.unlockAll} matches proto.Marshal`, () => {
            assert.equal(
                encodeTrafficPattern({ seed: item.seed, unlockAll: item.unlockAll }),
                item.base64,
            );
        });
    }
});

describe('subscription attach', () => {
    const links = ['mierus://a:b@example.com?port=56011&profile=mieru&protocol=TCP'];

    it('base64 subscription gets the links appended once', () => {
        const body = Buffer.from('vless://x@example.com:443#a', 'utf8').toString('base64');
        const merged = attachMieruToBase64Subscription(body, links);
        const lines = Buffer.from(merged, 'base64').toString('utf8').split('\n');
        assert.deepEqual(lines, ['vless://x@example.com:443#a', links[0]]);
        assert.equal(attachMieruToBase64Subscription(merged, links), merged);
    });

    it('json and yaml templates carry a mieru block', () => {
        assert.deepEqual(JSON.parse(attachMieruToJsonConfig('{"outbounds":[]}', links)).mieru, {
            links,
        });
        assert.ok(attachMieruToYamlConfig('proxies: []\n', links).includes('mieru:\n  links:\n'));
        assert.ok(attachMieruToRenderedSubscription('MIHOMO', '', links).includes('mieru:'));
        assert.equal(attachMieruToRenderedSubscription('UNKNOWN', 'x', links), 'x');
    });

    it('private hosts are not used for links', () => {
        assert.equal(shouldUseMieruHost('10.0.0.1', 56011), false);
        assert.equal(shouldUseMieruHost('de.example.com', 56011), true);
    });
});
