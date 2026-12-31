import test from 'node:test';
import assert from 'node:assert/strict';
import { validTunnelRequest } from './tunnels.contract';
import { MaintenanceInputError, validateMaintenanceRequest } from './maintenance.transport';

const OP = 'a'.repeat(32);
const PLAN = 'b'.repeat(32);
const ENTRY = '11111111-1111-4111-8111-111111111111';
const EXIT = '22222222-2222-4222-8222-222222222222';
const JUMP = '66666666-6666-4666-8666-666666666666';
const SOURCE = '33333333-3333-4333-8333-333333333333';
const SQUAD = '44444444-4444-4444-8444-444444444444';

const basePlan = () => ({
    entryUuid: ENTRY,
    exitUuid: EXIT,
    sourceHostUuid: SOURCE,
    clientPort: 8443,
    bridgePort: 39443,
    tunnelPort: 39444,
    sshPort: 39222,
    mode: 'reverse',
    remark: 'RU via JP',
    squadUuids: [SQUAD],
});

test('tunnels.cascade.plan accepts optional jumpUuid and rejects invalid jump targets', () => {
    assert.equal(validTunnelRequest('tunnels.cascade.plan', basePlan(), false), true);
    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: null }, false), true);
    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: 'panel' }, false), true);
    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: JUMP }, false), true);

    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: ENTRY }, false), false);
    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: EXIT }, false), false);
    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: 'bad-id' }, false), false);
    assert.equal(validTunnelRequest('tunnels.cascade.plan', { ...basePlan(), jumpUuid: JUMP, extra: 1 }, false), false);
});

test('tunnels.cascade.jump.plan and apply enforce strict schema and confirm:true', () => {
    for (const jumpUuid of [null, 'panel', JUMP]) {
        assert.equal(validTunnelRequest('tunnels.cascade.jump.plan', { operationId: OP, jumpUuid }, false), true);
        assert.equal(
            validateMaintenanceRequest({ action: 'tunnels.cascade.jump.plan', payload: { operationId: OP, jumpUuid } }).action,
            'tunnels.cascade.jump.plan',
        );
    }
    assert.equal(validTunnelRequest('tunnels.cascade.jump.plan', { operationId: OP, jumpUuid: 'nope' }, false), false);
    assert.equal(validTunnelRequest('tunnels.cascade.jump.plan', { operationId: 'bad', jumpUuid: JUMP }, false), false);
    assert.equal(validTunnelRequest('tunnels.cascade.jump.plan', { operationId: OP }, false), false);

    assert.equal(validTunnelRequest('tunnels.cascade.jump.apply', { planId: PLAN }, false), false);
    assert.equal(validTunnelRequest('tunnels.cascade.jump.apply', { planId: PLAN }, true), true);
    assert.throws(
        () => validateMaintenanceRequest({ action: 'tunnels.cascade.jump.apply', payload: { planId: PLAN }, confirm: false }),
        MaintenanceInputError,
    );
    assert.equal(
        validateMaintenanceRequest({ action: 'tunnels.cascade.jump.apply', payload: { planId: PLAN }, confirm: true }).confirm,
        true,
    );
});
