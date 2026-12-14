import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    attachQwdttToJsonConfig,
    attachQwdttToRenderedSubscription,
    attachQwdttToYamlConfig,
    parseClientUri,
    appendQwdttLineToBase64Subscription,
    buildClientUri,
    buildSubscriptionDocument,
    buildSubscriptionDocumentForProfiles,
    effectiveHashes,
    envHashOverride,
    hashWarnings,
    normalizeHashes,
    parseHashes,
    stripHash,
    withPeerHost,
    isPrivateOrLocalPeerHost,
    peerHostname,
    resolveQwdttHostPeer,
} from './qwdtt-links';

describe('stripHash / parseHashes', () => {
    it('extracts a bare hash from vk join URLs', () => {
        assert.equal(stripHash('https://vk.ru/call/join/AbCd123'), 'AbCd123');
        assert.equal(stripHash('https://m.vk.com/call/join/AbCd123?x=1'), 'AbCd123');
        assert.equal(stripHash('https://vk.me/join/AbCd123'), 'AbCd123');
        assert.equal(stripHash('https://example.com/other/AbCd123'), '');
        assert.equal(stripHash('  AbCd123  '), 'AbCd123');
    });

    it('parses a mixed list and caps at 4 unique hashes', () => {
        assert.deepEqual(parseHashes('h1, h2;h1\nh3 h4,h5'), ['h1', 'h2', 'h3', 'h4']);
        assert.equal(normalizeHashes('h1,, h2'), 'h1,h2');
    });
});

describe('env hash override', () => {
    it('wins over stored hashes', () => {
        const env = { QWDTT_VK_HASH: 'pinned' };
        assert.equal(envHashOverride(env), 'pinned');
        assert.equal(effectiveHashes('stored', env), 'pinned');
        assert.equal(effectiveHashes('stored', {}), 'stored');
    });
});

describe('buildClientUri', () => {
    it('renders the 3s-ui qwdtt://config? contract as one line', () => {
        const got = buildClientUri({
            remark: 'Home',
            peer: '1.2.3.4:56000',
            hashes: 'h1,h2',
            workers: 16,
            clientPort: 9000,
            password: 'secret',
        });
        assert.ok(got.startsWith('qwdtt://config?'));
        assert.equal(got.includes('\n'), false);
        for (const want of [
            'name=Home',
            'peer=1.2.3.4%3A56000',
            'pass=secret',
            'hashes=h1%2Ch2',
            'port=9000',
            'workers=16',
        ]) {
            assert.ok(got.includes(want), `missing ${want} in ${got}`);
        }
    });

    it('returns empty when peer or password is missing', () => {
        assert.equal(
            buildClientUri({
                remark: 'x',
                peer: '',
                hashes: 'h',
                workers: 16,
                clientPort: 9000,
                password: 'p',
            }),
            '',
        );
    });
});

describe('subscription document', () => {
    it('matches the Android client JSON contract', () => {
        const doc = buildSubscriptionDocument(
            {
                remark: 'Home',
                peer: '1.2.3.4:56000',
                hashes: 'h1,h2',
                workers: 16,
                clientPort: 9000,
                password: 'secret',
            },
            new Date('2026-11-26T00:00:00Z'),
        );
        assert.deepEqual(doc, {
            subscriptionName: 'Home',
            description: 'qWDTT tunnel via 1.2.3.4:56000',
            version: 1,
            updatedAt: '2026-11-26',
            profiles: [
                {
                    name: 'Home',
                    peer: '1.2.3.4:56000',
                    hashes: 'h1,h2',
                    workers: 16,
                    port: 9000,
                    password: 'secret',
                },
            ],
        });
    });

    it('builds one document with a profile per host', () => {
        const doc = buildSubscriptionDocumentForProfiles(
            [
                {
                    remark: 'Germany',
                    peer: 'de.example.com:56000',
                    hashes: 'h1',
                    workers: 16,
                    clientPort: 9000,
                    password: 'secret',
                },
                {
                    remark: 'Finland',
                    peer: 'fi.example.com:56000',
                    hashes: 'h1',
                    workers: 16,
                    clientPort: 9000,
                    password: 'secret',
                },
            ],
            new Date('2026-11-26T00:00:00Z'),
        );
        assert.equal(doc?.subscriptionName, 'qWDTT');
        assert.equal(doc?.profiles.length, 2);
        assert.equal(doc?.profiles[0].name, 'Germany');
        assert.equal(doc?.profiles[1].peer, 'fi.example.com:56000');
    });
});

describe('appendQwdttLineToBase64Subscription', () => {
    it('appends exactly one qwdtt line and re-encodes', () => {
        const original = Buffer.from('vless://TEST_UUID@example.com:443').toString('base64');
        const link = buildClientUri({
            remark: 'Home',
            peer: '1.2.3.4:56000',
            hashes: 'h1',
            workers: 16,
            clientPort: 9000,
            password: 'secret',
        });
        const out = appendQwdttLineToBase64Subscription(original, link);
        const decoded = Buffer.from(out, 'base64').toString('utf8');
        const lines = decoded.split('\n');
        assert.equal(lines.filter((l) => l.startsWith('qwdtt://')).length, 1);
        assert.ok(decoded.includes('vless://TEST_UUID@example.com:443'));
        const again = appendQwdttLineToBase64Subscription(out, link + '2');
        const decoded2 = Buffer.from(again, 'base64').toString('utf8');
        assert.equal(decoded2.split('\n').filter((l) => l.startsWith('qwdtt://')).length, 1);
        assert.ok(
            decoded2.endsWith('2') || decoded2.includes('secret2') || decoded2.includes(link + '2'),
        );
    });

    it('appends several qWDTT hosts and replaces previous qWDTT lines', () => {
        const original = Buffer.from('vless://example\n').toString('base64');
        const links = [
            'qwdtt://config?name=Germany&peer=de.example.com:56000',
            'qwdtt://config?name=Finland&peer=fi.example.com:56000',
        ];
        const out = appendQwdttLineToBase64Subscription(original, links);
        const decoded = Buffer.from(out, 'base64').toString('utf8');
        assert.ok(decoded.includes('vless://example'));
        assert.ok(decoded.includes('name=Germany'));
        assert.ok(decoded.includes('name=Finland'));
        const again = appendQwdttLineToBase64Subscription(out, [
            'qwdtt://config?name=Netherlands&peer=nl.example.com:56000',
        ]);
        const decodedAgain = Buffer.from(again, 'base64').toString('utf8');
        assert.ok(decodedAgain.includes('vless://example'));
        assert.ok(decodedAgain.includes('name=Netherlands'));
        assert.equal(decodedAgain.includes('name=Germany'), false);
        assert.equal(
            decodedAgain.split(/\r?\n/).filter((line) => line.startsWith('qwdtt://')).length,
            1,
        );
    });
});

describe('withPeerHost', () => {
    it('adds the DTLS port when only a host is given', () => {
        assert.equal(withPeerHost('example.com', '0.0.0.0:56000'), 'example.com:56000');
        assert.equal(withPeerHost('example.com:1234', '0.0.0.0:56000'), 'example.com:1234');
    });
});

describe('isPrivateOrLocalPeerHost', () => {
    it('treats docker-bridge and RFC1918 addresses as unusable automatic peers', () => {
        assert.equal(isPrivateOrLocalPeerHost('172.30.0.1'), true);
        assert.equal(isPrivateOrLocalPeerHost('172.30.0.1:56000'), true);
        assert.equal(isPrivateOrLocalPeerHost('10.0.0.5'), true);
        assert.equal(isPrivateOrLocalPeerHost('192.168.1.2'), true);
        assert.equal(isPrivateOrLocalPeerHost('127.0.0.1'), true);
        assert.equal(isPrivateOrLocalPeerHost('localhost'), true);
        assert.equal(isPrivateOrLocalPeerHost('::1'), true);
        assert.equal(isPrivateOrLocalPeerHost('fd00::1'), true);
    });

    it('keeps public hostnames and addresses', () => {
        assert.equal(isPrivateOrLocalPeerHost('node.example.com'), false);
        assert.equal(isPrivateOrLocalPeerHost('node.144.31.53.140.sslip.io:56000'), false);
        assert.equal(isPrivateOrLocalPeerHost('144.31.53.140'), false);
        assert.equal(peerHostname('node.example.com:56000'), 'node.example.com');
    });
});

describe('resolveQwdttHostPeer', () => {
    const base = { listenAddr: '0.0.0.0:56000', subHost: 'global.example.com' };
    it('prefers the host address', () => {
        assert.deepEqual(
            resolveQwdttHostPeer({ ...base, hostAddress: 'de.example.com', hostPort: 56000, nodeAddress: '1.1.1.1' }),
            { peer: 'de.example.com:56000', source: 'host' },
        );
    });
    it('rejects a private host address instead of falling back', () => {
        assert.equal(
            resolveQwdttHostPeer({ ...base, hostAddress: '172.30.0.1', hostPort: 56000, nodeAddress: '1.1.1.1' }),
            null,
        );
    });
    it('uses the public node address when the host address is empty', () => {
        assert.deepEqual(
            resolveQwdttHostPeer({ ...base, hostAddress: '', hostPort: 0, nodeAddress: '144.31.53.140' }),
            { peer: '144.31.53.140:56000', source: 'node' },
        );
    });
    it('falls back to subHost when the node address is private', () => {
        assert.deepEqual(
            resolveQwdttHostPeer({ ...base, hostAddress: '', hostPort: 56000, nodeAddress: '172.30.0.1' }),
            { peer: 'global.example.com:56000', source: 'subHost' },
        );
    });
    it('returns null when nothing public is left', () => {
        assert.equal(
            resolveQwdttHostPeer({ listenAddr: '0.0.0.0:56000', subHost: '', hostAddress: '', hostPort: 56000, nodeAddress: '10.0.0.2' }),
            null,
        );
    });
});

describe('qWDTT in other subscription formats', () => {
    const link =
        'qwdtt://config?name=Steal%20%C2%B7%20qWDTT&peer=node.example.com%3A56000&hashes=h1&workers=16&port=9000&pass=testpass';

    it('parses a qwdtt:// link into a profile', () => {
        assert.deepEqual(parseClientUri(link), {
            name: 'Steal · qWDTT',
            peer: 'node.example.com:56000',
            hashes: 'h1',
            workers: 16,
            port: 9000,
            password: 'testpass',
        });
    });

    it('adds a qwdtt object to sing-box and Xray JSON without touching outbounds', () => {
        const body = JSON.stringify({ outbounds: [{ type: 'vless', tag: 'proxy' }] });
        const result = attachQwdttToJsonConfig(body, [link]);
        const parsed = JSON.parse(result);
        assert.equal(parsed.outbounds.length, 1);
        assert.equal(parsed.outbounds[0].type, 'vless');
        assert.equal(parsed.qwdtt.profiles.length, 1);
        assert.equal(parsed.qwdtt.profiles[0].name, 'Steal · qWDTT');
        assert.equal(parsed.qwdtt.profiles[0].peer, 'node.example.com:56000');
        assert.equal(parsed.qwdtt.links[0], link);
        assert.match(parsed.qwdtt.note, /no native outbound/);
    });

    it('appends a qwdtt mapping to mihomo YAML and keeps existing proxies', () => {
        const body = 'proxies:\n  - name: vless-1\n    type: vless\n';
        const result = attachQwdttToYamlConfig(body, [link]);
        assert.match(result, /name: vless-1/);
        assert.match(result, /^qwdtt:/m);
        assert.match(result, /peer: "node.example.com:56000"/);
        assert.match(result, /Steal · qWDTT|Steal \\u00b7 qWDTT|Steal/);
    });

    it('routes by subscription type', () => {
        const json = attachQwdttToRenderedSubscription(
            'SINGBOX',
            '{"outbounds":[]}',
            [link],
        );
        assert.ok(JSON.parse(json).qwdtt);
        const yaml = attachQwdttToRenderedSubscription('MIHOMO', 'proxies: []\n', [link]);
        assert.match(yaml, /^qwdtt:/m);
        const xray = attachQwdttToRenderedSubscription('XRAY_JSON', '{"outbounds":[]}', [link]);
        assert.ok(JSON.parse(xray).qwdtt);
    });
});

describe('hashWarnings', () => {
    const base = {
        enabled: true,
        storedHashes: '',
        autoVkHash: true,
        hasVkCookies: true,
        hasRemoteWdttAuth: false,
    };

    it('is silent while disabled or when any hash source resolves', () => {
        assert.deepEqual(hashWarnings({ ...base, enabled: false }, {}), []);
        assert.deepEqual(hashWarnings({ ...base, storedHashes: 'h1' }, {}), []);
        assert.deepEqual(hashWarnings(base, { QWDTT_VK_HASH: 'envhash' }), []);
    });

    it('explains why the list is empty, without leaking values', () => {
        const off = hashWarnings({ ...base, autoVkHash: false }, {});
        assert.equal(off.length, 1);
        assert.match(off[0], /Automatic hash creation is off/);

        const noCreds = hashWarnings({ ...base, hasVkCookies: false }, {});
        assert.match(noCreds[0], /no VK cookies/);

        const failed = hashWarnings({ ...base, autoGenerateFailed: true }, {});
        assert.match(failed[0], /last automatic hash creation failed/);

        const pending = hashWarnings(base, {});
        assert.match(pending[0], /has not produced a hash yet/);

        for (const w of [...off, ...noCreds, ...failed, ...pending]) {
            assert.match(w, /without VK hashes/);
        }
    });

    it('treats a configured remote WDTT panel as a creation source', () => {
        const w = hashWarnings({ ...base, hasVkCookies: false, hasRemoteWdttAuth: true }, {});
        assert.doesNotMatch(w[0], /no VK cookies/);
    });
});
