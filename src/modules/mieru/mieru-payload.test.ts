import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildMieruSyncRequest } from './mieru-payload';

const settings = { enabled: true, mtu: null, userHintIsMandatory: false };
const instance = {
    listen: '0.0.0.0',
    listenPort: 56011,
    transport: 'TCP',
    trafficPatternSeed: null,
    trafficPatternUnlockAll: false,
};

describe('internals.integrations.mieru payload', () => {
    it('disabled settings or no instance send a disabled payload', () => {
        const disabled = buildMieruSyncRequest({
            settings: { ...settings, enabled: false },
            instance,
            users: [],
        });
        assert.equal(disabled.enabled, false);
        assert.deepEqual(disabled.users, []);
        assert.equal(buildMieruSyncRequest({ settings, instance: null, users: [] }).enabled, false);
    });

    it('one listener with enabled, valid, unique users', () => {
        const payload = buildMieruSyncRequest({
            settings,
            instance,
            users: [
                { name: 'alice', password: 'a' },
                { name: 'bob', password: 'b', enabled: false },
                { name: 'alice', password: 'dup' },
                { name: 'x'.repeat(65), password: 'long-name' },
                { name: 'carol', password: '' },
            ],
        });
        assert.deepEqual(payload, {
            enabled: true,
            listen: '0.0.0.0',
            listenPort: 56011,
            transport: 'TCP',
            users: [{ name: 'alice', password: 'a' }],
        });
    });

    it('UDP, MTU, user hint and traffic pattern', () => {
        const payload = buildMieruSyncRequest({
            settings: { enabled: true, mtu: 1400, userHintIsMandatory: true },
            instance: {
                ...instance,
                listen: '',
                transport: 'udp',
                trafficPatternSeed: -7,
                trafficPatternUnlockAll: true,
            },
            users: [{ name: 'alice', password: 'a' }],
        });
        assert.deepEqual(payload, {
            enabled: true,
            listen: '0.0.0.0',
            listenPort: 56011,
            transport: 'UDP',
            users: [{ name: 'alice', password: 'a' }],
            mtu: 1400,
            userHintIsMandatory: true,
            trafficPattern: { seed: -7, unlockAll: true },
        });
    });
});
