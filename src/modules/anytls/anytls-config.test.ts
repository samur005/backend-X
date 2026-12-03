import { describe, expect, test } from 'bun:test';

import {
    ANYTLS_DEFAULT_LISTEN_PORT,
    DEFAULT_ANYTLS_PADDING_SCHEME,
    parseAlpn,
    parsePaddingScheme,
    resolveCertSource,
    validateAnytlsInstance,
    validateAnytlsSettings,
    validateListenPort,
} from './anytls-config';

describe('anytls settings validation', () => {
    test('default listen port is 56010, not 443', () => {
        expect(ANYTLS_DEFAULT_LISTEN_PORT).toBe(56010);
        expect(validateListenPort(56010)).toBeNull();
        expect(validateListenPort(443)).toMatch(/reserved for Xray/);
        expect(validateListenPort(0)).toMatch(/out of range/);
        expect(validateListenPort(70000)).toMatch(/out of range/);
    });

    test('padding scheme falls back to the sing-box / 3s-ui default', () => {
        expect(parsePaddingScheme(undefined).join('\n')).toBe(
            DEFAULT_ANYTLS_PADDING_SCHEME.join('\n'),
        );
        expect(parsePaddingScheme('stop=8\n0=30-30\n\n1=100-400')).toEqual([
            'stop=8',
            '0=30-30',
            '1=100-400',
        ]);
        expect(validateAnytlsSettings({ paddingScheme: '\n\n' })).toMatch(/must not be empty/);
    });

    test('alpn defaults to h2,http/1.1', () => {
        expect(parseAlpn(undefined)).toEqual(['h2', 'http/1.1']);
        expect(parseAlpn('h3, http/1.1')).toEqual(['h3', 'http/1.1']);
    });

    test('rejects an unknown cert source and incomplete pem/files', () => {
        expect(validateAnytlsInstance({ certSource: 'acme' })).toMatch(/must be one of/);
        expect(
            validateAnytlsInstance({
                listenPort: 56010,
                certSource: 'pem',
                certificatePem: 'CERT',
            }),
        ).toMatch(/key PEM/);
        expect(
            validateAnytlsInstance({
                certSource: 'files',
                certificatePath: '/etc/ssl/cert.pem',
            }),
        ).toMatch(/key path/);
        expect(
            validateAnytlsInstance({
                listen: '0.0.0.0',
                listenPort: 56010,
                certSource: 'self-signed',
            }),
        ).toBeNull();
    });

    test('cert_source=pem accepts a stored instance PEM or the global default', () => {
        expect(validateAnytlsInstance({ certSource: 'pem' })).toMatch(/certificate PEM/);
        expect(
            validateAnytlsInstance(
                { certSource: 'pem' },
                { certificatePem: 'DEFAULT-CERT', keyPem: 'DEFAULT-KEY' },
            ),
        ).toBeNull();
        expect(
            validateAnytlsInstance(
                { certSource: 'pem', certificatePem: 'NEW-CERT' },
                { certificatePem: 'OLD-CERT', keyPem: 'OLD-KEY' },
            ),
        ).toBeNull();
        expect(
            validateAnytlsInstance({ certSource: 'files' }, { certificatePath: '/c.pem' }),
        ).toMatch(/key path/);
        expect(
            validateAnytlsInstance(
                { certSource: 'files' },
                { certificatePath: '/c.pem', keyPath: '/k.pem' },
            ),
        ).toBeNull();
    });

    test('resolves cert source from what was actually provided', () => {
        expect(resolveCertSource({})).toBe('self-signed');
        expect(
            resolveCertSource({
                certificatePem: 'CERT',
                keyPem: 'KEY',
            }),
        ).toBe('pem');
        expect(
            resolveCertSource({
                certificatePath: '/cert.pem',
                keyPath: '/key.pem',
            }),
        ).toBe('files');
    });

    test('global settings accept an empty default cert (instances can fill it in)', () => {
        expect(
            validateAnytlsSettings({
                defaultListenPort: 56010,
                defaultCertificatePem: '',
                defaultKeyPem: '',
            }),
        ).toBeNull();
        expect(validateAnytlsSettings({ defaultListenPort: 443 })).toMatch(/reserved for Xray/);
    });
});
