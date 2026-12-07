import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSingboxSyncRequest } from './anytls-payload';

const settings = {
    enabled: true,
    paddingScheme: 'stop=8\n0=30-30',
    defaultSni: 'vpn.example.com',
    defaultAlpn: 'h2,http/1.1',
    defaultInsecure: false,
    defaultCertificatePem: '',
    defaultKeyPem: '',
};

const instance = {
    listen: '0.0.0.0',
    listenPort: 56010,
    sni: '',
    alpn: '',
    insecure: false,
    certSource: 'self-signed',
    certificatePem: '',
    keyPem: '',
    certificatePath: '',
    keyPath: '',
    paddingScheme: '',
};

describe('sing-box node payload', () => {
    it('emits integrations.singbox anytls users and TLS, disabled when settings are off', () => {
        const enabled = buildSingboxSyncRequest({
            settings,
            instance,
            users: [
                { name: 'alice', password: 'secret' },
                { name: 'bob', password: 'hidden', enabled: false },
            ],
        });
        assert.equal(enabled.enabled, true);
        assert.equal(enabled.anytls?.listen, '0.0.0.0');
        assert.equal(enabled.anytls?.listenPort, 56010);
        assert.deepEqual(enabled.anytls?.users, [{ name: 'alice', password: 'secret' }]);
        assert.equal(enabled.anytls?.paddingScheme?.[0], 'stop=8');
        assert.equal(enabled.anytls?.tls.enabled, true);
        assert.equal(enabled.anytls?.tls.serverName, 'vpn.example.com');
        assert.deepEqual(enabled.anytls?.tls.alpn, ['h2', 'http/1.1']);
        assert.equal(enabled.anytls?.tls.certificate, undefined);
        assert.equal(enabled.anytls?.tls.key, undefined);

        const off = buildSingboxSyncRequest({
            settings: { ...settings, enabled: false },
            instance,
            users: [{ name: 'alice', password: 'secret' }],
        });
        assert.deepEqual(off, { enabled: false, anytls: null });
    });

    it('prefers instance PEM and files over the global default', () => {
        const pem = buildSingboxSyncRequest({
            settings: {
                ...settings,
                defaultCertificatePem: 'GLOBAL_CERT',
                defaultKeyPem: 'GLOBAL_KEY',
            },
            instance: {
                ...instance,
                certSource: 'pem',
                certificatePem: 'NODE_CERT',
                keyPem: 'NODE_KEY',
            },
            users: [],
        });
        assert.equal(pem.anytls?.tls.certificate, 'NODE_CERT');
        assert.equal(pem.anytls?.tls.key, 'NODE_KEY');

        const files = buildSingboxSyncRequest({
            settings,
            instance: {
                ...instance,
                certSource: 'files',
                certificatePath: '/etc/ssl/cert.pem',
                keyPath: '/etc/ssl/key.pem',
            },
            users: [],
        });
        assert.equal(files.anytls?.tls.certificatePath, '/etc/ssl/cert.pem');
        assert.equal(files.anytls?.tls.keyPath, '/etc/ssl/key.pem');
        assert.equal(files.anytls?.tls.certificate, undefined);
    });
});

describe('cert_source auto', () => {
    const users = [{ name: 'alice', password: 'secret' }];

    it('asks node-X to find the certificate for the SNI and the public host names', () => {
        const request = buildSingboxSyncRequest({
            settings,
            instance: { ...instance, certSource: 'auto', sni: 'anytls.example.com' },
            users,
            autoDomains: ['anytls.example.com', 'edge.example.com', '203.0.113.7'],
        });
        assert.deepEqual(request.anytls?.tls, {
            enabled: true,
            serverName: 'anytls.example.com',
            alpn: ['h2', 'http/1.1'],
            auto: true,
            autoDomains: ['edge.example.com'],
        });
    });

    it('sends no self-signed SNI, PEM or paths, even if some are stored', () => {
        const request = buildSingboxSyncRequest({
            settings: {
                ...settings,
                defaultSni: '',
                defaultCertificatePem: 'C',
                defaultKeyPem: 'K',
            },
            instance: { ...instance, certSource: 'auto', certificatePath: '/c', keyPath: '/k' },
            users,
            autoDomains: ['node.example.net'],
        });
        assert.deepEqual(request.anytls?.tls, {
            enabled: true,
            alpn: ['h2', 'http/1.1'],
            auto: true,
            autoDomains: ['node.example.net'],
        });
    });

    it('self-signed and empty stored sources are unchanged', () => {
        for (const certSource of ['self-signed', '']) {
            const request = buildSingboxSyncRequest({
                settings: { ...settings, defaultSni: '' },
                instance: { ...instance, certSource },
                users,
            });
            assert.equal(request.anytls?.tls.auto, undefined);
            assert.equal(request.anytls?.tls.serverName, 'anytls.remnawave');
        }
    });
});
