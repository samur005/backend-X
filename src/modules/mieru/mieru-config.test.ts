import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    MIERU_DEFAULT_LISTEN_PORT,
    mieruTransport,
    validateListenPort,
    validateMieruCredentials,
    validateMieruInstance,
    validateMieruSettings,
} from './mieru-config';

describe('mieru settings validation', () => {
    it('default listen port is 56011, never 443', () => {
        assert.equal(MIERU_DEFAULT_LISTEN_PORT, 56011);
        assert.equal(validateListenPort(56011), null);
        assert.match(validateListenPort(443) ?? '', /reserved for Xray/);
        assert.match(validateListenPort(0) ?? '', /out of range/);
        assert.match(validateListenPort(70000) ?? '', /out of range/);
    });

    it('transport follows 3s-ui MieruTransport', () => {
        assert.equal(mieruTransport('UDP'), 'UDP');
        assert.equal(mieruTransport('udp'), 'UDP');
        assert.equal(mieruTransport('TCP'), 'TCP');
        assert.equal(mieruTransport(undefined), 'TCP');
        assert.equal(mieruTransport('quic'), 'TCP');
    });

    it('settings: port, transport, multiplexing and MTU', () => {
        assert.match(validateMieruSettings({ defaultListenPort: 443 }) ?? '', /reserved for Xray/);
        assert.match(validateMieruSettings({ defaultTransport: 'QUIC' }) ?? '', /transport/);
        assert.match(
            validateMieruSettings({ multiplexing: 'MULTIPLEXING_MAX' }) ?? '',
            /multiplexing/,
        );
        assert.equal(validateMieruSettings({ multiplexing: '' }), null);
        assert.equal(validateMieruSettings({ multiplexing: 'MULTIPLEXING_HIGH' }), null);
        assert.match(validateMieruSettings({ mtu: 9000 }) ?? '', /MTU/);
        assert.equal(validateMieruSettings({ mtu: null }), null);
        assert.equal(validateMieruSettings({ mtu: 1400 }), null);
    });

    it('instance: listen, port, transport and seed', () => {
        assert.match(validateMieruInstance({ listen: ' ' }) ?? '', /listen address/);
        assert.match(validateMieruInstance({ listenPort: 443 }) ?? '', /reserved for Xray/);
        assert.match(validateMieruInstance({ transport: 'udp' }) ?? '', /transport/);
        assert.match(validateMieruInstance({ trafficPatternSeed: 2 ** 31 }) ?? '', /32-bit/);
        assert.equal(validateMieruInstance({ trafficPatternSeed: null }), null);
        assert.equal(
            validateMieruInstance({ listen: '0.0.0.0', listenPort: 56011, transport: 'UDP' }),
            null,
        );
    });

    it('credentials fit mita limits', () => {
        assert.equal(validateMieruCredentials('alice', 'secret'), null);
        assert.match(validateMieruCredentials('', 'secret') ?? '', /name/);
        assert.match(validateMieruCredentials('я'.repeat(33), 'secret') ?? '', /name/);
        assert.match(validateMieruCredentials('alice', 'p'.repeat(65)) ?? '', /password/);
    });
});
