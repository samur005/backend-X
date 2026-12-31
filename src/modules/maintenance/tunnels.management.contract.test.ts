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
        'tunnels.management.check',
        'tunnels.management.enable.plan',
        'tunnels.management.enable.apply',
        'tunnels.management.disable.plan',
        'tunnels.management.disable.apply',
        'tunnels.management.delete.plan',
        'tunnels.management.delete.apply',
        'tunnels.management.rollback',
        'tunnels.management.mode.get',
        'tunnels.management.mode.set',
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

test('management tunnel lifecycle automation actions (enable/disable/delete/check/rollback) enforce strict schema and confirm', () => {
    for (const action of [
        'tunnels.management.check',
        'tunnels.management.enable.plan',
        'tunnels.management.disable.plan',
        'tunnels.management.delete.plan',
    ] as const) {
        assert.equal(validTunnelRequest(action, { nodeUuid: NODE_UUID }, false), true);
        assert.equal(validTunnelRequest(action, { nodeUuid: 'not-a-uuid' }, false), false);
        assert.equal(validTunnelRequest(action, { nodeUuid: NODE_UUID, extra: 1 }, false), false);
        assert.equal(validateMaintenanceRequest({ action, payload: { nodeUuid: NODE_UUID } }).confirm, false);
        assert.throws(
            () => validateMaintenanceRequest({ action, payload: { nodeUuid: NODE_UUID, host: '1.2.3.4' } }),
            MaintenanceInputError,
        );
    }

    for (const [action, payload] of [
        ['tunnels.management.enable.apply', { planId: PLAN_ID }],
        ['tunnels.management.disable.apply', { planId: PLAN_ID }],
        ['tunnels.management.delete.apply', { planId: PLAN_ID }],
        ['tunnels.management.rollback', { operationId: OP_ID }],
    ] as const) {
        assert.equal(validTunnelRequest(action, payload, false), false);
        assert.equal(validTunnelRequest(action, payload, true), true);
        assert.equal(validTunnelRequest(action, { ...payload, permitopen: '0.0.0.0:*' }, true), false);
        assert.throws(() => validateMaintenanceRequest({ action, payload }), MaintenanceInputError);
        assert.equal(validateMaintenanceRequest({ action, payload, confirm: true }).confirm, true);
        assert.throws(
            () => validateMaintenanceRequest({ action, payload: { ...payload, sshCommand: 'rm -rf /' }, confirm: true }),
            MaintenanceInputError,
        );
    }

    assert.equal(validTunnelRequest('tunnels.management.rollback', { operationId: 'bad-id' }, true), false);
    assert.equal(validTunnelRequest('tunnels.management.enable.apply', { planId: 'bad-id' }, true), false);
});

test('reserve tunnel auto/manual mode actions are strictly validated', () => {
    const NODE_UUID = '11111111-1111-4111-8111-111111111111';
    assert.ok(MANAGEMENT_ACTIONS.includes('tunnels.management.mode.get'));
    assert.ok(MANAGEMENT_ACTIONS.includes('tunnels.management.mode.set'));
    assert.equal(MANAGEMENT_HOT_FAILOVER_ENABLED, false);

    assert.equal(validTunnelRequest('tunnels.management.mode.get', {}, false), true);
    assert.equal(validTunnelRequest('tunnels.management.mode.get', { nodeUuid: NODE_UUID }, false), true);
    assert.equal(validTunnelRequest('tunnels.management.mode.get', { nodeUuid: 'bad' }, false), false);
    assert.equal(validTunnelRequest('tunnels.management.mode.get', { mode: 'auto' }, false), false);

    assert.equal(validTunnelRequest('tunnels.management.mode.set', { mode: 'auto' }, false), false);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { mode: 'auto' }, true), true);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { mode: 'manual' }, true), true);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { mode: 'inherit' }, true), false);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { mode: 'AUTO' }, true), false);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { nodeUuid: NODE_UUID, mode: 'inherit' }, true), true);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { nodeUuid: NODE_UUID, mode: 'auto' }, true), true);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { nodeUuid: 'bad', mode: 'auto' }, true), false);
    assert.equal(validTunnelRequest('tunnels.management.mode.set', { mode: 'auto', command: 'id' }, true), false);
    assert.throws(() => validateMaintenanceRequest({ action: 'tunnels.management.mode.set', payload: { mode: 'auto' } }), MaintenanceInputError);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.management.mode.set', payload: { mode: 'auto' }, confirm: true }).confirm, true);
    assert.equal(validateMaintenanceRequest({ action: 'tunnels.management.mode.get', payload: {} }).action, 'tunnels.management.mode.get');
});
