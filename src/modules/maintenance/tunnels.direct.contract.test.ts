import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DIRECT_CASCADE_ACTIONS, DIRECT_CASCADE_RELEASE_VERIFIED, validTunnelRequest } from './tunnels.contract';
import { validateMaintenanceRequest } from './maintenance.transport';
const U=(n:string)=>`${n.repeat(8)}-${n.repeat(4)}-${n.repeat(4)}-${n.repeat(4)}-${n.repeat(12)}`;
const spec={entryUuid:U('1'),exitUuid:U('2'),sourceHostUuid:U('3'),exitSourceHostUuid:U('4'),clientPort:9443,bridgePort:14443,mode:'direct',remark:'Direct fixture',squadUuids:[U('5')]};
test('direct request restricts hosts, ports, fields and mode',()=>{
    assert.equal(validTunnelRequest('tunnels.direct.plan',spec,false),true);
    for (const change of [{exitUuid:spec.entryUuid},{exitSourceHostUuid:spec.sourceHostUuid},{clientPort:22},{bridgePort:2222},{mode:'reverse'},{squadUuids:[]},{squadUuids:[U('5'),U('5')]},{sshPort:12345},{command:'bad'}]) assert.equal(validTunnelRequest('tunnels.direct.plan',{...spec,...change},false),false);
});
test('direct apply/recover need explicit confirmation, no caller targets',()=>{
    const id='a'.repeat(32);
    for (const [action,payload] of [['tunnels.direct.apply',{planId:id}],['tunnels.direct.recover',{operationId:id}]] as const) {
        assert.equal(validTunnelRequest(action,payload,true),true);assert.equal(validTunnelRequest(action,payload,false),false);assert.equal(validTunnelRequest(action,{...payload,sshTarget:'anything'},true),false);
    }
    assert.equal(validTunnelRequest('tunnels.direct.status',{operationId:id},false),true);
    assert.equal(validTunnelRequest('tunnels.direct.catalog',{},false),true);
});
test('qualified direct actions admit only validated plans and explicit mutations',()=>{
    assert.equal(DIRECT_CASCADE_RELEASE_VERIFIED,true);
    assert.deepEqual([...DIRECT_CASCADE_ACTIONS],['tunnels.direct.catalog','tunnels.direct.plan','tunnels.direct.apply','tunnels.direct.status','tunnels.direct.recover','tunnels.direct.remove.plan','tunnels.direct.remove.apply']);
    assert.equal(validateMaintenanceRequest({action:'tunnels.direct.catalog'}).confirm,false);
    assert.equal(validateMaintenanceRequest({action:'tunnels.direct.plan',payload:spec}).confirm,false);
    assert.equal(validateMaintenanceRequest({action:'tunnels.direct.status',payload:{operationId:'a'.repeat(32)}}).confirm,false);
    for (const [action,payload] of [['tunnels.direct.apply',{planId:'a'.repeat(32)}],['tunnels.direct.recover',{operationId:'b'.repeat(32)}]] as const) {
        assert.throws(()=>validateMaintenanceRequest({action,payload}));
        assert.equal(validateMaintenanceRequest({action,payload,confirm:true}).confirm,true);
        assert.throws(()=>validateMaintenanceRequest({action,payload:{...payload,sshTarget:'bad'},confirm:true}));
    }
    for(const action of ['tunnels.direct.shell','tunnels.management.shell','tunnels.management.autofailover']) assert.throws(()=>validateMaintenanceRequest({action,payload:{},confirm:true}));
    assert.throws(()=>validateMaintenanceRequest({action:'tunnels.direct.plan',payload:{...spec,mode:'reverse'}}));
    assert.throws(()=>validateMaintenanceRequest({action:'tunnels.direct.plan',payload:{...spec,sshCommand:'bad'}}));
});
