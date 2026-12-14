/**
 * Ported in spirit from samur005/3s-ui wgserver/conf_test.go and store_test.go
 * (GPL-3.0). Combined Remnawave X work is AGPL-3.0-only.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isPrivateOrLocalPeerHost } from '../qwdtt/qwdtt-links';
import {
    allocateAwgAddress,
    appendAwgLinesToBase64Subscription,
    attachAwgToJsonConfig,
    attachAwgToRenderedSubscription,
    attachAwgToYamlConfig,
    awgHostPort,
    awgPublicKey,
    awgSubscriptionRemark,
    buildAwgClientConfig,
    decodeAwgVpnUri,
    generateAwgKeyPair,
    generateAwgPresharedKey,
    isPeerAddressInSubnet,
    isValidAwgKey,
    maskAwgConf,
    resolveAwgHostEndpoint,
    safeAwgFilename,
} from './awg-links';
import { AWG_VERSIONS, generateObfuscation } from './awg-version';

function server(version = '2.0') {
    const keys = generateAwgKeyPair();
    return {
        publicKey: keys.publicKey,
        listenPort: 51820,
        endpoint: '',
        mtu: 0,
        dns: '1.1.1.1, 8.8.8.8',
        keepalive: 25,
        allowedIps: '0.0.0.0/0, ::/0',
        version,
        obfuscation: generateObfuscation(version),
    };
}

function peer() {
    const keys = generateAwgKeyPair();
    return {
        privateKey: keys.privateKey,
        presharedKey: generateAwgPresharedKey(),
        address: '10.8.1.2',
    };
}

describe('keys', () => {
    it('derives the same public key as the pair', () => {
        const pair = generateAwgKeyPair();
        assert.equal(isValidAwgKey(pair.privateKey), true);
        assert.equal(isValidAwgKey(pair.publicKey), true);
        assert.equal(awgPublicKey(pair.privateKey), pair.publicKey);
        const raw = Buffer.from(pair.privateKey, 'base64');
        assert.equal(raw[0] & 7, 0);
        assert.equal(raw[31] & 0xc0, 0x40);
    });

    it('matches the RFC 7748 X25519 test vector', () => {
        // Alice's private key from RFC 7748 section 6.1.
        const priv = Buffer.from(
            '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a',
            'hex',
        ).toString('base64');
        const pub = Buffer.from(
            '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
            'hex',
        ).toString('base64');
        assert.equal(awgPublicKey(priv), pub);
    });

    it('rejects malformed keys', () => {
        assert.equal(isValidAwgKey('nope'), false);
        assert.equal(isValidAwgKey(Buffer.alloc(31).toString('base64')), false);
    });
});

describe('address allocation', () => {
    it('skips the network and server addresses and fills gaps', () => {
        assert.equal(allocateAwgAddress('10.8.1.0/24', []), '10.8.1.2');
        assert.equal(allocateAwgAddress('10.8.1.0/24', ['10.8.1.2', '10.8.1.4']), '10.8.1.3');
        assert.equal(allocateAwgAddress('10.8.1.0/24', ['10.8.1.2/32']), '10.8.1.3');
    });

    it('returns null when the pool is full (broadcast excluded)', () => {
        // /29: network .0, server .1, peers .2-.6, broadcast .7
        const used = ['10.8.1.2', '10.8.1.3', '10.8.1.4', '10.8.1.5', '10.8.1.6'];
        assert.equal(allocateAwgAddress('10.8.1.0/29', used), null);
    });

    it('checks membership for re-addressing after a subnet change', () => {
        assert.equal(isPeerAddressInSubnet('10.8.1.9', '10.8.1.0/24'), true);
        assert.equal(isPeerAddressInSubnet('10.8.1.1', '10.8.1.0/24'), false);
        assert.equal(isPeerAddressInSubnet('10.8.2.9', '10.8.1.0/24'), false);
    });
});

describe('endpoint', () => {
    it('joins host and port like 3s-ui HostPort', () => {
        assert.equal(awgHostPort('vpn.example.com', 51820), 'vpn.example.com:51820');
        assert.equal(awgHostPort('edge.example.com:443', 51820), 'edge.example.com:443');
        assert.equal(awgHostPort('2001:db8::1', 51820), '[2001:db8::1]:51820');
        assert.equal(awgHostPort('[2001:db8::1]:443', 51820), '[2001:db8::1]:443');
        assert.equal(awgHostPort('', 51820), '');
    });

    it('prefers host, then instance endpoint, then public node address', () => {
        const base = {
            hostAddress: '',
            hostPort: 0,
            instanceEndpoint: '',
            nodeAddress: '',
            listenPort: 51820,
        };
        assert.deepEqual(
            resolveAwgHostEndpoint(
                { ...base, hostAddress: 'nl.example.com', hostPort: 443 },
                isPrivateOrLocalPeerHost,
            ),
            { endpoint: 'nl.example.com:443', source: 'host' },
        );
        assert.deepEqual(
            resolveAwgHostEndpoint(
                { ...base, instanceEndpoint: 'awg.example.com' },
                isPrivateOrLocalPeerHost,
            ),
            { endpoint: 'awg.example.com:51820', source: 'instance' },
        );
        assert.deepEqual(
            resolveAwgHostEndpoint(
                { ...base, nodeAddress: '203.0.113.5' },
                isPrivateOrLocalPeerHost,
            ),
            { endpoint: '203.0.113.5:51820', source: 'node' },
        );
        assert.equal(
            resolveAwgHostEndpoint(
                { ...base, nodeAddress: '172.17.0.1' },
                isPrivateOrLocalPeerHost,
            ),
            null,
        );
        assert.equal(
            resolveAwgHostEndpoint({ ...base, hostAddress: '10.0.0.1' }, isPrivateOrLocalPeerHost),
            null,
        );
    });
});

describe('client config', () => {
    it('renders the 3s-ui .conf layout', () => {
        const s = server('2.0');
        const p = peer();
        const cc = buildAwgClientConfig(s, p, 'vpn.example.com', 'alice · NL');
        for (const want of [
            '# alice · NL',
            '[Interface]',
            `PrivateKey = ${p.privateKey}`,
            'Address = 10.8.1.2/32',
            'DNS = 1.1.1.1, 8.8.8.8',
            `MTU = ${1420 - s.obfuscation.s4}`,
            `Jc = ${s.obfuscation.jc}`,
            `S3 = ${s.obfuscation.s3}`,
            `H1 = ${s.obfuscation.h1}`,
            '[Peer]',
            `PublicKey = ${s.publicKey}`,
            `PresharedKey = ${p.presharedKey}`,
            'AllowedIPs = 0.0.0.0/0, ::/0',
            'Endpoint = vpn.example.com:51820',
            'PersistentKeepalive = 25',
        ]) {
            assert.ok(cc.conf.includes(want));
        }
        assert.equal(cc.filename, 'alice__NL.conf');
        assert.equal(cc.endpoint, 'vpn.example.com:51820');
    });

    it('carries the fields of every version and the matching protocol_version', () => {
        const cases: Record<string, { want: string[]; not: string[]; proto: string }> = {
            '1.0': {
                want: ['Jc =', 'S1 =', 'S2 =', 'H1 ='],
                not: ['S3 =', 'I1 =', 'HeaderProtectionKey'],
                proto: '',
            },
            '1.5': { want: ['Jc =', 'I1 ='], not: ['S3 =', 'HeaderProtectionKey'], proto: '2' },
            '2.0': {
                want: ['S3 =', 'S4 =', 'I1 ='],
                not: ['HeaderProtectionKey', 'RandomTrailers'],
                proto: '2',
            },
            '2.5': {
                want: ['S3 =', 'S4 =', 'I1 ='],
                not: ['HeaderProtectionKey', 'RandomTrailers'],
                proto: '2',
            },
            '3.0': {
                want: ['HeaderProtectionKey =', 'ContentPaddingAddition =', 'RekeyAfterTime ='],
                not: ['RandomTrailers'],
                proto: '3',
            },
            '3.1': {
                want: ['HeaderProtectionKey =', 'RandomTrailers = true', 'DisableCookies = true'],
                not: [],
                proto: '3',
            },
        };
        for (const version of AWG_VERSIONS) {
            const c = cases[version];
            const cc = buildAwgClientConfig(server(version), peer(), 'vpn.example.com', 'alice');
            for (const w of c.want) assert.ok(cc.conf.includes(w));
            for (const n of c.not) assert.ok(!cc.conf.includes(n));
            assert.equal(cc.vpn.startsWith('vpn://'), true);
            const env = decodeAwgVpnUri(cc.vpn) as {
                hostName: string;
                defaultContainer: string;
                dns1: string;
                dns2: string;
                containers: { container: string; awg: Record<string, unknown> }[];
            };
            assert.equal(env.hostName, 'vpn.example.com');
            assert.equal(env.defaultContainer, 'amnezia-awg');
            assert.equal(env.dns1, '1.1.1.1');
            assert.equal(env.dns2, '8.8.8.8');
            const awg = env.containers[0].awg;
            assert.equal(env.containers[0].container, 'amnezia-awg');
            assert.equal(awg.port, '51820');
            assert.equal(awg.transport_proto, 'udp');
            assert.equal((awg.protocol_version as string | undefined) ?? '', c.proto);
            const inner = JSON.parse(awg.last_config as string) as Record<string, unknown>;
            assert.equal(inner.client_ip, '10.8.1.2/32');
            assert.equal(typeof inner.client_priv_key, 'string');
            assert.equal(inner.hostName, 'vpn.example.com');
            assert.equal(inner.port, 51820);
            assert.deepEqual(inner.allowed_ips, ['0.0.0.0/0', '::/0']);
            assert.equal(inner.config, cc.conf);
        }
    });

    it('uses a Qt qCompress header (4-byte big-endian length)', () => {
        const cc = buildAwgClientConfig(server(), peer(), 'vpn.example.com', 'x');
        const raw = Buffer.from(cc.vpn.slice('vpn://'.length), 'base64url');
        const json = JSON.stringify(decodeAwgVpnUri(cc.vpn));
        assert.equal(raw.readUInt32BE(0), Buffer.byteLength(json));
        assert.equal(raw[4], 0x78); // zlib header
        assert.doesNotMatch(cc.vpn.slice('vpn://'.length), /[+/=]/);
    });

    it('cannot be broken out of its line by a remark', () => {
        const cc = buildAwgClientConfig(
            server(),
            peer(),
            'h.example',
            'evil\n[Interface]\nPostUp = rm -rf /',
        );
        const lines = cc.conf.split('\n');
        assert.equal(lines.filter((line) => line.startsWith('[Interface]')).length, 1);
        assert.equal(
            lines.some((line) => line.startsWith('PostUp')),
            false,
        );
    });

    it('fails without an endpoint', () => {
        assert.throws(() => buildAwgClientConfig(server(), peer(), '', 'x'));
    });

    it('masks keys for admin previews', () => {
        const p = peer();
        const masked = maskAwgConf(buildAwgClientConfig(server(), p, 'h.example', 'x').conf);
        assert.ok(!masked.includes(p.privateKey));
        assert.ok(!masked.includes(p.presharedKey));
        assert.ok(masked.includes('PrivateKey = ••••'));
    });

    it('builds safe filenames', () => {
        assert.equal(safeAwgFilename('🇳🇱 Нидерланды'), '_');
        assert.equal(safeAwgFilename(''), 'amneziawg');
        assert.equal(safeAwgFilename('NL AWG.1'), 'NL_AWG_1');
    });
});

describe('awgSubscriptionRemark', () => {
    it('takes the name from the host remark and ignores node or settings prefixes', () => {
        assert.equal(
            awgSubscriptionRemark({
                hostRemark: '🇪🇪 Эстония',
                nodeName: '🇪🇪 Эстония',
                settingsRemark: 'AmneziaWG',
            }),
            '🇪🇪 Эстония',
        );
        assert.equal(
            awgSubscriptionRemark({
                hostRemark: '  🇪🇪 Эстония · est.example.com  ',
                nodeName: '🇪🇪 Эстония',
                settingsRemark: 'AmneziaWG',
            }),
            '🇪🇪 Эстония · est.example.com',
        );
    });

    it('falls back to the node name, then the settings remark, then AmneziaWG', () => {
        assert.equal(
            awgSubscriptionRemark({
                hostRemark: '   ',
                nodeName: '🇪🇪 Эстония',
                settingsRemark: 'AmneziaWG',
            }),
            '🇪🇪 Эстония',
        );
        assert.equal(
            awgSubscriptionRemark({ nodeName: '', settingsRemark: 'Custom AWG' }),
            'Custom AWG',
        );
        assert.equal(awgSubscriptionRemark({}), 'AmneziaWG');
        assert.notEqual(
            awgSubscriptionRemark({
                hostRemark: '🇪🇪 Эстония',
                nodeName: '🇪🇪 Эстония',
                settingsRemark: 'AmneziaWG',
            }),
            'AmneziaWG 🇪🇪 Эстония · est.example.com',
        );
    });
});

describe('subscription attach', () => {
    const link = 'vpn://AAAA';

    it('appends vpn:// lines to a base64 subscription and replaces old ones', () => {
        const body = Buffer.from('vless://a\nvpn://old').toString('base64');
        const out = Buffer.from(
            appendAwgLinesToBase64Subscription(body, [link]),
            'base64',
        ).toString();
        assert.equal(out, `vless://a\n${link}`);
        const empty = Buffer.from(
            appendAwgLinesToBase64Subscription('', [link]),
            'base64',
        ).toString();
        assert.equal(empty, link);
    });

    it('coexists with qwdtt:// lines', () => {
        const body = Buffer.from('vless://a\nqwdtt://b').toString('base64');
        const out = Buffer.from(
            appendAwgLinesToBase64Subscription(body, [link]),
            'base64',
        ).toString();
        assert.equal(out, `vless://a\nqwdtt://b\n${link}`);
    });

    it('adds an awg key to JSON and YAML configs', () => {
        const json = JSON.parse(attachAwgToJsonConfig('{"outbounds":[]}', [link]));
        assert.deepEqual(json.awg.links, [link]);
        assert.deepEqual(json.outbounds, []);
        assert.equal(attachAwgToJsonConfig('[1]', [link]), '[1]');
        const yaml = attachAwgToYamlConfig('proxies: []\n', [link]);
        assert.ok(yaml.includes('proxies: []\n\n# Remnawave X'));
        assert.ok(yaml.includes(`    - "${link}"`));
    });

    it('routes by response type and ignores unknown types', () => {
        assert.equal(attachAwgToRenderedSubscription('BROWSER', 'x', [link]), 'x');
        assert.equal(attachAwgToRenderedSubscription('XRAY_JSON', '{}', []), '{}');
        assert.deepEqual(
            JSON.parse(attachAwgToRenderedSubscription('SINGBOX', '{}', [link])).awg.links,
            [link],
        );
        assert.ok(attachAwgToRenderedSubscription('MIHOMO', '', [link]).includes('awg:'));
    });
});
