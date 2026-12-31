import test from 'node:test';
import assert from 'node:assert/strict';
import { validTunnelRequest } from './tunnels.contract';
import { MaintenanceInputError, validateMaintenanceRequest } from './maintenance.transport';

const OP = 'a'.repeat(32);
const PLAN = 'b'.repeat(32);

test('cascade remove plan and apply enforce strict IDs and explicit confirmation', () => {
    for (const action of ['tunnels.cascade.remove.plan', 'tunnels.direct.remove.plan']) {
        assert.equal(validTunnelRequest(action, { operationId: OP }, false), true);
        assert.equal(validTunnelRequest(action, { operationId: 'bad' }, false), false);
        assert.equal(validTunnelRequest(action, { operationId: OP, extra: 1 }, false), false);
        assert.equal(validTunnelRequest(action, { planId: PLAN }, false), false);
        assert.equal(validateMaintenanceRequest({ action, payload: { operationId: OP } }).action, action);
    }

    for (const action of ['tunnels.cascade.remove.apply', 'tunnels.direct.remove.apply']) {
        assert.equal(validTunnelRequest(action, { planId: PLAN }, false), false);
        assert.equal(validTunnelRequest(action, { planId: PLAN }, true), true);
        assert.equal(validTunnelRequest(action, { planId: 'bad' }, true), false);
        assert.equal(validTunnelRequest(action, { operationId: OP }, true), false);
        assert.throws(
            () => validateMaintenanceRequest({ action, payload: { planId: PLAN }, confirm: false }),
            MaintenanceInputError,
        );
        assert.equal(
            validateMaintenanceRequest({ action, payload: { planId: PLAN }, confirm: true }).confirm,
            true,
        );
    }
});

test('bridge remove plan and apply enforce strict IDs and explicit confirmation', () => {
    assert.equal(
        validateMaintenanceRequest({ action: 'bridge.remove.plan', payload: { operationId: OP } }).action,
        'bridge.remove.plan',
    );
    assert.throws(
        () => validateMaintenanceRequest({ action: 'bridge.remove.plan', payload: { operationId: 'invalid' } }),
        MaintenanceInputError,
    );
    assert.throws(
        () => validateMaintenanceRequest({ action: 'bridge.remove.apply', payload: { planId: PLAN }, confirm: false }),
        MaintenanceInputError,
    );
    assert.equal(
        validateMaintenanceRequest({ action: 'bridge.remove.apply', payload: { planId: PLAN }, confirm: true }).confirm,
        true,
    );
    assert.throws(
        () => validateMaintenanceRequest({ action: 'bridge.remove.apply', payload: { planId: PLAN, extra: true }, confirm: true }),
        MaintenanceInputError,
    );
});
