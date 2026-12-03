import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    buildTrustTunnelSyncRequest,
    type ITrustTunnelPayloadInstance,
    type ITrustTunnelPayloadSettings,
} from './trusttunnel-payload';

const settings: ITrustTunnelPayloadSettings = {
    enabled: true,
    defaultProtocols: 'both',
    ipv6Available: true,
};

const instance: ITrustTunnelPayloadInstance = {
    listen: '',
    listenPort: 56013,
    protocols: '',
    certSource: 'self-signed',
    certificatePem: '',
    keyPem: '',
    certificatePath: '',
    keyPath: '',
};

describe('trusttunnel payload', () => {
    it('builds the node-X sync body', () => {
        const request = buildTrustTunnelSyncRequest({
            settings,
            instance,
            hostname: 'trusttunnel.remnawave',
            users: [
                { name: 'alice', password: 'p1' },
                { name: 'alice', password: 'dup' },
                { name: 'bad:name', password: 'x' },
                { name: 'off', password: 'x', enabled: false },
                { name: 'bob', password: 'p:2' },
            ],
        });
        assert.deepEqual(request, {
            enabled: true,
            listen: '0.0.0.0',
            listenPort: 56013,
            hostname: 'trusttunnel.remnawave',
            protocols: 'both',
            users: [
                { name: 'alice', password: 'p1' },
                { name: 'bob', password: 'p:2' },
            ],
            ipv6Available: true,
            tls: {},
        });
    });

    it('carries PEM or file certificates and the protocol override', () => {
        const pem = buildTrustTunnelSyncRequest({
            settings: { ...settings, defaultProtocols: 'http2', ipv6Available: false },
            instance: { ...instance, certSource: 'pem', certificatePem: 'C', keyPem: 'K' },
            hostname: 'vpn.example.com',
            users: [],
        });
        assert.deepEqual(pem.tls, { certificate: 'C', key: 'K' });
        assert.equal(pem.protocols, 'http2');
        assert.equal(pem.ipv6Available, false);
        const files = buildTrustTunnelSyncRequest({
            settings,
            instance: {
                ...instance,
                protocols: 'http3',
                certSource: 'files',
                certificatePath: '/c',
                keyPath: '/k',
            },
            hostname: 'vpn.example.com',
            users: [],
        });
        assert.deepEqual(files.tls, { certificatePath: '/c', keyPath: '/k' });
        assert.equal(files.protocols, 'http3');
    });

    it('disables the sidecar when off or unassigned', () => {
        assert.equal(
            buildTrustTunnelSyncRequest({
                settings: { ...settings, enabled: false },
                instance,
                hostname: 'x',
                users: [],
            }).enabled,
            false,
        );
        assert.equal(
            buildTrustTunnelSyncRequest({ settings, instance: null, hostname: 'x', users: [] })
                .enabled,
            false,
        );
    });
});
