import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    defaultTrustTunnelName,
    effectiveHostname,
    effectiveProtocols,
    TRUSTTUNNEL_DEFAULT_HOSTNAME,
    TRUSTTUNNEL_DEFAULT_LISTEN_PORT,
    validateListenPort,
    validateTrustTunnelCredentials,
    validateTrustTunnelInstance,
    validateTrustTunnelSettings,
} from './trusttunnel-config';

describe('trusttunnel config', () => {
    it('defaults to port 56013 and refuses 443', () => {
        assert.equal(TRUSTTUNNEL_DEFAULT_LISTEN_PORT, 56013);
        assert.equal(validateListenPort(56013), null);
        assert.match(validateListenPort(443) ?? '', /reserved for Xray/);
        assert.match(validateListenPort(0) ?? '', /out of range/);
        assert.match(validateTrustTunnelSettings({ defaultListenPort: 443 }) ?? '', /Xray/);
    });

    it('validates protocols', () => {
        assert.equal(validateTrustTunnelSettings({ defaultProtocols: 'http3' }), null);
        assert.match(validateTrustTunnelSettings({ defaultProtocols: '' }) ?? '', /protocols/);
        assert.equal(validateTrustTunnelInstance({ protocols: '' }), null);
        assert.match(validateTrustTunnelInstance({ protocols: 'quic' }) ?? '', /protocols/);
        assert.equal(effectiveProtocols('', 'http2'), 'http2');
        assert.equal(effectiveProtocols('http3', 'http2'), 'http3');
        assert.equal(effectiveProtocols('', 'bogus'), 'both');
    });

    it('rejects ":" in user names (HTTP Basic auth)', () => {
        assert.equal(validateTrustTunnelCredentials('alice', 'p:a ss@#'), null);
        assert.match(validateTrustTunnelCredentials('al:ice', 'x') ?? '', /':'/);
        assert.match(validateTrustTunnelCredentials('a b', 'x') ?? '', /whitespace/);
        assert.match(validateTrustTunnelCredentials('alice', '') ?? '', /password/);
        assert.match(validateTrustTunnelCredentials('alice', 'a\nb') ?? '', /control/);
        assert.equal(defaultTrustTunnelName('team:alice smith'), 'team_alice_smith');
    });

    it('derives the TLS host name', () => {
        assert.equal(effectiveHostname('VPN.Example.com.'), 'vpn.example.com');
        assert.equal(
            effectiveHostname('', ['1.2.3.4', '2001:db8::1', 'tt.example.org']),
            'tt.example.org',
        );
        assert.equal(effectiveHostname('', ['1.2.3.4']), TRUSTTUNNEL_DEFAULT_HOSTNAME);
    });

    it('checks certificate sources', () => {
        assert.equal(validateTrustTunnelInstance({ certSource: 'self-signed' }), null);
        assert.match(
            validateTrustTunnelInstance({
                certSource: 'pem',
                hostname: 'a.example',
                certificatePem: 'x',
                keyPem: 'y',
            }) ?? '',
            /PEM certificate/,
        );
        assert.match(
            validateTrustTunnelInstance({
                certSource: 'pem',
                certificatePem: '-----BEGIN CERTIFICATE-----',
                keyPem: '-----BEGIN PRIVATE KEY-----',
            }) ?? '',
            /hostname/,
        );
        assert.equal(
            validateTrustTunnelInstance({
                certSource: 'files',
                hostname: 'a.example',
                certificatePath: '/etc/letsencrypt/live/a.example/fullchain.pem',
                keyPath: '/etc/letsencrypt/live/a.example/privkey.pem',
            }),
            null,
        );
        assert.match(
            validateTrustTunnelInstance({
                certSource: 'files',
                hostname: 'a.example',
                certificatePath: 'rel',
                keyPath: '/k',
            }) ?? '',
            /absolute/,
        );
        assert.match(validateTrustTunnelInstance({ hostname: 'bad host' }) ?? '', /DNS name/);
        assert.match(validateTrustTunnelInstance({ certSource: 'auto' }) ?? '', /certSource/);
    });
});
