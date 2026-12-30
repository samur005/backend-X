import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdmissionClosed, assertRuntimeWriterFenceQualified } from '../../common/management/local-admission';
import {
    MANAGEMENT_ACTIONS,
    MANAGEMENT_HOT_FAILOVER_ENABLED,
    MANAGEMENT_TUNNEL_RELEASE_VERIFIED,
    validTunnelRequest,
} from './tunnels.contract';
import { MaintenanceInputError, validateMaintenanceRequest } from './maintenance.transport';

const NODE_UUID = '11111111-1111-4111-8111-111111111111';
const PLAN_ID = 'a'.repeat(32);
const OP_ID = 'b'.repeat(32);

test('management tunnel contract enforces strict payloads and explicit confirmation', () => {
    assert.equal(MANAGEMENT_TUNNEL_RELEASE_VERIFIED, true);
    assert.equal(MANAGEMENT_HOT_FAILOVER_ENABLED, false);
    assert.throws(() => assertRuntimeWriterFenceQualified(), AdmissionClosed);

    assert.equal(validTunnelRequest('tunnels.management.catalog', {}, false), true);
    assert.equal(validTunnelRequest('tunnels.management.status', { nodeUuid: NODE_UUID }, false), true);
    assert.equal(validTunnelRequest('tunnels.management.plan', { nodeUuid: NODE_UUID }, false), true);
    assert.equal(validTunnelRequest('tunnels.management.firewall.plan', { nodeUuid: NODE_UUID }, false), true);

    for (const [action, payload] of [
        ['tunnels.management.apply', { planId: PLAN_ID }],
        ['tunnels.management.disable', { nodeUuid: NODE_UUID }],
        ['tunnels.management.firewall.apply', { planId: PLAN_ID }],
        ['tunnels.management.firewall.rollback', { operationId: OP_ID }],
    ] as const) {
        assert.equal(validTunnelRequest(action, payload, false), false);
        assert.equal(validTunnelRequest(action, payload, true), true);
        assert.equal(validTunnelRequest(action, { ...payload, sshKey: 'forbidden' }, true), false);
        assert.equal(validTunnelRequest(action, { ...payload, proxyUrl: 'socks5h://127.0.0.1:1080' }, true), false);
    }
});

test('maintenance transport admits only exact management actions and rejects caller targets', () => {
    assert.deepEqual([...MANAGEMENT_ACTIONS], [
        'tunnels.management.catalog',
        'tunnels.management.plan',
        'tunnels.management.apply',
        'tunnels.management.status',
        'tunnels.management.disable',
        'tunnels.management.firewall.plan',
        'tunnels.management.firewall.apply',
        'tunnels.management.firewall.rollback',
    ]);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.management.catalog' }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.management.status', payload: { nodeUuid: NODE_UUID } }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.management.plan', payload: { nodeUuid: NODE_UUID } }).confirm, false);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.management.firewall.plan', payload: { nodeUuid: NODE_UUID } }).confirm, false);

    for (const [action, payload] of [
        ['tunnels.management.apply', { planId: PLAN_ID }],
        ['tunnels.management.disable', { nodeUuid: NODE_UUID }],
        ['tunnels.management.firewall.apply', { planId: PLAN_ID }],
        ['tunnels.management.firewall.rollback', { operationId: OP_ID }],
    ] as const) {
        assert.throws(() => validateMaintenanceRequest({ action, payload }), MaintenanceInputError);
        assert.equal(validateMaintenanceRequest({ action, payload, confirm: true }).confirm, true);
        assert.throws(() => validateMaintenanceRequest({ action, payload: { ...payload, sshCommand: 'id' }, confirm: true }), MaintenanceInputError);
    }

    for (const action of ['tunnels.management.shell', 'tunnels.management.autofailover', 'tunnels.management.hotfailover']) {
        assert.throws(() => validateMaintenanceRequest({ action, payload: {}, confirm: true }), MaintenanceInputError);
    }
});
