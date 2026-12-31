import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    validateMaintenanceRequest,
    MaintenanceInputError,
    netbirdPlanShape,
    NETBIRD_CLOUD_JOIN_RELEASE_VERIFIED,
    NETBIRD_FIXED_ORIGIN_JOIN_RELEASE_VERIFIED,
} from './maintenance.transport';

const node = '7e234a94-c8f5-4e16-b25b-698d4ffe8b66';
const id = 'a'.repeat(32);
const key = 'one-time-fixture-123456';
const apiTok = 'nbp_fixture_secret_token_0123456789ABCDEF';
const cloud = 'https://api.netbird.io';
const install = { includePanel: true, nodeUuids: [node], join: false, managementUrl: cloud };
const cloudJoin = { includePanel: true, nodeUuids: [], join: true, managementUrl: cloud };
const fixed = { ...install, join: true, managementUrl: 'https://mesh.example.net', fixedOriginIp: '8.8.8.8' };

test('install-only and NetBird Cloud join use strict 4-field schema; Cloud gate is enabled, fixed-origin stays closed', () => {
    assert.equal(NETBIRD_CLOUD_JOIN_RELEASE_VERIFIED, true);
    assert.equal(NETBIRD_FIXED_ORIGIN_JOIN_RELEASE_VERIFIED, false);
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

test('apply supports both auto-key (empty setupKeys) and manual setupKeys without leaking secrets', () => {
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'netbird.setup.apply', payload: { planId: id, setupKeys: {} }, confirm: true }).payload,
        { planId: id, setupKeys: {} },
    );
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'netbird.setup.apply', payload: { planId: id, setupKeys: { panel: key } }, confirm: true }).payload,
        { planId: id, setupKeys: { panel: key } },
    );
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

test('netbird.setup.disconnect and token actions require strict schemas, confirm, and never leak tokens', () => {
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'netbird.setup.disconnect', payload: { target: 'panel', purge: false }, confirm: true }).payload,
        { target: 'panel', purge: false },
    );
    assert.throws(() => validateMaintenanceRequest({ action: 'netbird.setup.disconnect', payload: { target: 'panel', purge: false }, confirm: false }), MaintenanceInputError);
    assert.deepEqual(validateMaintenanceRequest({ action: 'netbird.setup.token.status', payload: {} }).payload, {});
    assert.throws(() => validateMaintenanceRequest({ action: 'netbird.setup.token.status', payload: { extra: 1 } }), MaintenanceInputError);
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'netbird.setup.token.set', payload: { token: apiTok }, confirm: true }).payload,
        { token: apiTok },
    );
    assert.deepEqual(
        validateMaintenanceRequest({ action: 'netbird.setup.token.set', payload: { token: '' }, confirm: true }).payload,
        { token: '' },
    );
    assert.throws(
        () => validateMaintenanceRequest({ action: 'netbird.setup.token.set', payload: { token: apiTok }, confirm: false }),
        (e: unknown) => e instanceof MaintenanceInputError && !e.message.includes(apiTok),
    );
    for (const bad of [{}, { token: 'short' }, { token: apiTok + '\n' }, { token: apiTok, extra: 1 }]) {
        assert.throws(
            () => validateMaintenanceRequest({ action: 'netbird.setup.token.set', payload: bad, confirm: true }),
            (e: unknown) => e instanceof MaintenanceInputError && !e.message.includes(apiTok),
        );
    }
});
