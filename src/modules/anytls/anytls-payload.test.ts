import { describe, expect, test } from 'bun:test';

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
    test('emits integrations.singbox anytls users and TLS, disabled when settings are off', () => {
        const enabled = buildSingboxSyncRequest({
            settings,
            instance,
            users: [
                { name: 'alice', password: 'secret' },
                { name: 'bob', password: 'hidden', enabled: false },
            ],
        });
        expect(enabled.enabled).toBe(true);
        expect(enabled.anytls).toMatchObject({
            listen: '0.0.0.0',
            listenPort: 56010,
            users: [{ name: 'alice', password: 'secret' }],
        });
        expect(enabled.anytls?.paddingScheme?.[0]).toBe('stop=8');
        expect(enabled.anytls?.tls).toMatchObject({
            enabled: true,
            serverName: 'vpn.example.com',
            alpn: ['h2', 'http/1.1'],
        });
        expect(enabled.anytls?.tls.certificate).toBeUndefined();
        expect(enabled.anytls?.tls.key).toBeUndefined();

        const off = buildSingboxSyncRequest({
            settings: { ...settings, enabled: false },
            instance,
            users: [{ name: 'alice', password: 'secret' }],
        });
        expect(off).toEqual({ enabled: false, anytls: null });
    });

    test('prefers instance PEM and files over the global default', () => {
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
        expect(pem.anytls?.tls.certificate).toBe('NODE_CERT');
        expect(pem.anytls?.tls.key).toBe('NODE_KEY');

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
        expect(files.anytls?.tls.certificatePath).toBe('/etc/ssl/cert.pem');
        expect(files.anytls?.tls.keyPath).toBe('/etc/ssl/key.pem');
        expect(files.anytls?.tls.certificate).toBeUndefined();
    });
});
