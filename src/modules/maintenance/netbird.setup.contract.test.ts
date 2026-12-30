import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateMaintenanceRequest, MaintenanceInputError, netbirdPlanShape } from './maintenance.transport';

const node = '7e234a94-c8f5-4e16-b25b-698d4ffe8b66';
const id = 'a'.repeat(32);
const key = 'one-time-fixture-123456';
const cloud = 'https://api.netbird.io';
const install = { includePanel: true, nodeUuids: [node], join: false, managementUrl: cloud };
const cloudJoin = { includePanel: true, nodeUuids: [], join: true, managementUrl: cloud };
const fixed = { ...install, join: true, managementUrl: 'https://mesh.example.net', fixedOriginIp: '8.8.8.8' };

test('install-only and NetBird Cloud join use strict 4-field schema', () => {
    assert.deepEqual(validateMaintenanceRequest({ action: 'netbird.setup.plan', payload: install, confirm: false }).payload, install);
    assert.deepEqual(validateMaintenanceRequest({ action: 'netbird.setup.plan', payload: cloudJoin, confirm: false }).payload, cloudJoin);
    for (const bad of [
        { ...cloudJoin, fixedOriginIp: '8.8.8.8' },
        { ...cloudJoin, managementUrl: 'https://api.netbird.io/' },
        { ...cloudJoin, managementUrl: 'http://api.netbird.io' },
        { ...cloudJoin, managementUrl: 'https://custom.netbird.io' },
        { ...install, nodeUuids: [node, node] },
        { ...install, includePanel: false, nodeUuids: [] },
    ]) {
        assert.equal(netbirdPlanShape(bad), false);
        assert.throws(() => validateMaintenanceRequest({ action: 'netbird.setup.plan', payload: bad }), MaintenanceInputError);
    }
});

test('fixed-origin join schema requires public IPv4 and stays gated off', () => {
    assert.equal(netbirdPlanShape(fixed), true);
    assert.throws(() => validateMaintenanceRequest({ action: 'netbird.setup.plan', payload: fixed, confirm: false }), /not release-qualified/);
    for (const bad of [
        { includePanel: true, nodeUuids: [], join: true, managementUrl: 'https://mesh.example.net' },
        { ...fixed, fixedOriginIp: '10.0.0.1' },
        { ...fixed, fixedOriginIp: '127.0.0.1' },
    ]) {
        assert.equal(netbirdPlanShape(bad), false);
        assert.throws(() => validateMaintenanceRequest({ action: 'netbird.setup.plan', payload: bad }), MaintenanceInputError);
    }
});

test('apply validates setup keys strictly and never leaks key in errors', () => {
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'netbird.setup.apply', payload: { planId: id, setupKeys: { panel: key } }, confirm: true }).payload,
        { planId: id, setupKeys: { panel: key } },
    );
    assert.throws(() => validateMaintenanceRequest({ action: 'netbird.setup.apply', payload: { planId: id, setupKeys: { panel: key } }, confirm: false }), MaintenanceInputError);
    for (const bad of [
        { planId: id, setupKeys: { panel: 'short' } },
        { planId: id, setupKeys: { panel: key + '\n' } },
        { planId: id, setupKeys: { panel: key, [node]: key } },
    ]) {
        assert.throws(
            () => validateMaintenanceRequest({ action: 'netbird.setup.apply', payload: bad, confirm: true }),
            (e: unknown) => e instanceof MaintenanceInputError && !e.message.includes(key),
        );
    }
});
