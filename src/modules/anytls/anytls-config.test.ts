import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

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
    it('default listen port is 56010, not 443', () => {
        assert.equal(ANYTLS_DEFAULT_LISTEN_PORT, 56010);
        assert.equal(validateListenPort(56010), null);
        assert.match(validateListenPort(443) ?? '', /reserved for Xray/);
        assert.match(validateListenPort(0) ?? '', /out of range/);
        assert.match(validateListenPort(70000) ?? '', /out of range/);
    });

    it('padding scheme falls back to the sing-box / 3s-ui default', () => {
        assert.equal(
            parsePaddingScheme(undefined).join('\n'),
            DEFAULT_ANYTLS_PADDING_SCHEME.join('\n'),
        );
        assert.deepEqual(parsePaddingScheme('stop=8\n0=30-30\n\n1=100-400'), [
            'stop=8',
            '0=30-30',
            '1=100-400',
        ]);
        assert.match(validateAnytlsSettings({ paddingScheme: '\n\n' }) ?? '', /must not be empty/);
    });

    it('alpn defaults to h2,http/1.1', () => {
        assert.deepEqual(parseAlpn(undefined), ['h2', 'http/1.1']);
        assert.deepEqual(parseAlpn('h3, http/1.1'), ['h3', 'http/1.1']);
    });

    it('rejects an unknown cert source and incomplete pem/files', () => {
        assert.match(validateAnytlsInstance({ certSource: 'acme' }) ?? '', /must be one of/);
        assert.match(
            validateAnytlsInstance({
                listenPort: 56010,
                certSource: 'pem',
                certificatePem: 'CERT',
            }) ?? '',
            /key PEM/,
        );
        assert.match(
            validateAnytlsInstance({
                certSource: 'files',
                certificatePath: '/etc/ssl/cert.pem',
            }) ?? '',
            /key path/,
        );
        assert.equal(
            validateAnytlsInstance({
                listen: '0.0.0.0',
                listenPort: 56010,
                certSource: 'self-signed',
            }),
            null,
        );
    });


    it('cert_source=pem accepts a stored instance PEM or the global default', () => {
        assert.match(validateAnytlsInstance({ certSource: 'pem' }) ?? '', /certificate PEM/);
        assert.equal(
            validateAnytlsInstance(
                { certSource: 'pem' },
                { certificatePem: 'DEFAULT-CERT', keyPem: 'DEFAULT-KEY' },
            ),
            null,
        );
        assert.equal(
            validateAnytlsInstance(
                { certSource: 'pem', certificatePem: 'NEW-CERT' },
                { certificatePem: 'OLD-CERT', keyPem: 'OLD-KEY' },
            ),
            null,
        );
        assert.match(
            validateAnytlsInstance({ certSource: 'files' }, { certificatePath: '/c.pem' }) ?? '',
            /key path/,
        );
        assert.equal(
            validateAnytlsInstance(
                { certSource: 'files' },
                { certificatePath: '/c.pem', keyPath: '/k.pem' },
            ),
            null,
        );
    });

    it('resolves cert source from what was actually provided', () => {
        assert.equal(resolveCertSource({}), 'self-signed');
        assert.equal(
            resolveCertSource({
                certificatePem: 'CERT',
                keyPem: 'KEY',
            }),
            'pem',
        );
        assert.equal(
            resolveCertSource({
                certificatePath: '/cert.pem',
                keyPath: '/key.pem',
            }),
            'files',
        );
    });

    it('global settings accept an empty default cert (instances can fill it in)', () => {
        assert.equal(
            validateAnytlsSettings({
                defaultListenPort: 56010,
                defaultCertificatePem: '',
                defaultKeyPem: '',
            }),
            null,
        );
        assert.match(validateAnytlsSettings({ defaultListenPort: 443 }) ?? '', /reserved for Xray/);
    });
});
