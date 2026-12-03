import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    buildNaiveSection,
    mergeSingboxPayload,
    type INaivePayloadInstance,
    type INaivePayloadSettings,
} from './naive-payload';

const settings: INaivePayloadSettings = {
    enabled: true,
    defaultNetwork: 'both',
    defaultQuicCongestionControl: '',
    defaultSni: '',
    defaultAlpn: '',
    defaultInsecure: false,
    defaultCertificatePem: '',
    defaultKeyPem: '',
};

const instance: INaivePayloadInstance = {
    listen: '0.0.0.0',
    listenPort: 56012,
    network: '',
    quicCongestionControl: '',
    sni: '',
    alpn: '',
    insecure: false,
    certSource: 'self-signed',
    certificatePem: '',
    keyPem: '',
    certificatePath: '',
    keyPath: '',
};

const users = [
    { name: 'alice', password: 'pw1' },
    { name: 'bob', password: 'pw2' },
];

describe('buildNaiveSection', () => {
    it('is null when naive is off or the node has no instance', () => {
        assert.equal(buildNaiveSection({ settings, instance: null, users }), null);
        assert.equal(
            buildNaiveSection({ settings: { ...settings, enabled: false }, instance, users }),
            null,
        );
    });

    it('builds the default self-signed inbound on 56012 with both transports', () => {
        const inbound = buildNaiveSection({ settings, instance, users });
        assert.deepEqual(inbound, {
            listen: '0.0.0.0',
            listenPort: 56012,
            network: 'both',
            users: [
                { name: 'alice', password: 'pw1' },
                { name: 'bob', password: 'pw2' },
            ],
            tls: { enabled: true, serverName: 'naive.remnawave' },
        });
    });

    it('lets the instance override network, congestion, SNI and ALPN', () => {
        const inbound = buildNaiveSection({
            settings: { ...settings, defaultNetwork: 'udp', defaultQuicCongestionControl: 'cubic' },
            instance: {
                ...instance,
                network: 'tcp',
                quicCongestionControl: 'reno',
                sni: 'naive.example.com',
                alpn: 'h2, http/1.1',
            },
            users,
        });
        assert.equal(inbound?.network, 'tcp');
        assert.equal(inbound?.quicCongestionControl, 'reno');
        assert.equal(inbound?.tls.serverName, 'naive.example.com');
        assert.deepEqual(inbound?.tls.alpn, ['h2', 'http/1.1']);
    });

    it('falls back to the settings defaults', () => {
        const inbound = buildNaiveSection({
            settings: {
                ...settings,
                defaultNetwork: 'udp',
                defaultQuicCongestionControl: 'cubic',
                defaultSni: 'def.example.com',
            },
            instance,
            users,
        });
        assert.equal(inbound?.network, 'udp');
        assert.equal(inbound?.quicCongestionControl, 'cubic');
        assert.equal(inbound?.tls.serverName, 'def.example.com');
    });

    it('carries pem, files and settings-default certificates', () => {
        const pem = buildNaiveSection({
            settings,
            instance: { ...instance, certSource: 'pem', certificatePem: 'C', keyPem: 'K' },
            users,
        });
        assert.equal(pem?.tls.certificate, 'C');
        assert.equal(pem?.tls.key, 'K');
        const files = buildNaiveSection({
            settings,
            instance: { ...instance, certSource: 'files', certificatePath: '/c', keyPath: '/k' },
            users,
        });
        assert.equal(files?.tls.certificatePath, '/c');
        assert.equal(files?.tls.keyPath, '/k');
        const fromDefaults = buildNaiveSection({
            settings: { ...settings, defaultCertificatePem: 'DC', defaultKeyPem: 'DK' },
            instance: { ...instance, certSource: 'pem' },
            users,
        });
        assert.equal(fromDefaults?.tls.certificate, 'DC');
        assert.equal(fromDefaults?.tls.key, 'DK');
    });

    it('drops disabled users, invalid credentials and duplicate names', () => {
        const inbound = buildNaiveSection({
            settings,
            instance,
            users: [
                { name: 'alice', password: 'pw1' },
                { name: 'alice', password: 'dup' },
                { name: 'off', password: 'x', enabled: false },
                { name: 'a:b', password: 'x' },
                { name: 'nopw', password: '' },
            ],
        });
        assert.deepEqual(inbound?.users, [{ name: 'alice', password: 'pw1' }]);
    });

    it('is null while there is no valid user (an empty naive inbound would break the node)', () => {
        assert.equal(buildNaiveSection({ settings, instance, users: [] }), null);
        assert.equal(
            buildNaiveSection({ settings, instance, users: [{ name: 'a:b', password: 'x' }] }),
            null,
        );
    });

    it('has no padding field of any kind', () => {
        const inbound = buildNaiveSection({ settings, instance, users });
        assert.equal(JSON.stringify(inbound).includes('padding'), false);
    });
});

describe('mergeSingboxPayload', () => {
    const naive = buildNaiveSection({ settings, instance, users })!;
    const anytls = {
        enabled: true,
        anytls: {
            listen: '0.0.0.0',
            listenPort: 56010,
            users: [{ name: 'alice', password: 'x' }],
            paddingScheme: ['stop=1'],
            tls: { enabled: true as const },
        },
    };

    it('is null when neither module has an inbound on the node', () => {
        assert.equal(mergeSingboxPayload(null, null), null);
    });

    it('keeps AnyTLS untouched when naive is absent', () => {
        const merged = mergeSingboxPayload(anytls as never, null);
        assert.equal(merged?.enabled, true);
        assert.deepEqual(merged?.anytls, anytls.anytls);
        assert.equal('naive' in (merged ?? {}), false);
    });

    it('sends both sections together', () => {
        const merged = mergeSingboxPayload(anytls as never, naive);
        assert.equal(merged?.enabled, true);
        assert.deepEqual(merged?.anytls, anytls.anytls);
        assert.deepEqual(merged?.naive, naive);
    });

    it('runs naive alone when AnyTLS has no instance on the node', () => {
        const merged = mergeSingboxPayload(null, naive);
        assert.equal(merged?.enabled, true);
        assert.equal(merged?.anytls, null);
        assert.deepEqual(merged?.naive, naive);
    });

    it('does not let a disabled AnyTLS switch naive off, and vice versa', () => {
        const off = { enabled: false, anytls: null };
        const a = mergeSingboxPayload(off as never, naive);
        assert.equal(a?.enabled, true);
        assert.equal(a?.anytls, null);
        const b = mergeSingboxPayload({ enabled: true, anytls: anytls.anytls } as never, null);
        assert.equal(b?.enabled, true);
        const c = mergeSingboxPayload(off as never, null);
        assert.equal(c?.enabled, false);
    });
});

describe('cert_source auto', () => {
    it('asks node-X to find the certificate for the SNI and the public host names', () => {
        const inbound = buildNaiveSection({
            settings,
            instance: { ...instance, certSource: 'auto', sni: 'naive.example.com' },
            users,
            autoDomains: ['naive.example.com', 'edge.example.com', '203.0.113.7'],
        });
        assert.deepEqual(inbound?.tls, {
            enabled: true,
            serverName: 'naive.example.com',
            auto: true,
            autoDomains: ['edge.example.com'],
        });
    });

    it('sends no self-signed SNI, PEM or paths, even if some are stored', () => {
        const inbound = buildNaiveSection({
            settings: { ...settings, defaultCertificatePem: 'C', defaultKeyPem: 'K' },
            instance: { ...instance, certSource: 'auto', certificatePath: '/c', keyPath: '/k' },
            users,
            autoDomains: ['node.example.net'],
        });
        assert.deepEqual(inbound?.tls, {
            enabled: true,
            auto: true,
            autoDomains: ['node.example.net'],
        });
    });

    it('an empty stored source on a new listener resolves to auto', () => {
        const inbound = buildNaiveSection({
            settings,
            instance: { ...instance, certSource: '' },
            users,
        });
        assert.deepEqual(inbound?.tls, { enabled: true, auto: true });
    });
});
