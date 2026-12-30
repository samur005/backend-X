import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateMaintenanceRequest, MaintenanceInputError } from './maintenance.transport';

const node='7e234a94-c8f5-4e16-b25b-698d4ffe8b66', id='a'.repeat(32), key='one-time-fixture-123456', cloud='https://api.netbird.io';
const install={includePanel:true,nodeUuids:[node],join:false,managementUrl:cloud};
const plan={includePanel:true,nodeUuids:[node],join:true,managementUrl:'https://mesh.example.net',fixedOriginIp:'8.8.4.4'};
test('setup plan only accepts explicit and distinct enrolled-target identities and approved fixed HTTPS origin',()=>{
    assert.deepEqual(validateMaintenanceRequest({action:'netbird.setup.plan',payload:plan,confirm:false}).payload,plan);
    assert.deepEqual(validateMaintenanceRequest({action:'netbird.setup.plan',payload:install,confirm:false}).payload,install);
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.plan',payload:{...install,join:true}}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.plan',payload:{...plan,managementUrl:cloud}}),MaintenanceInputError);
    for (const payload of [{...plan,nodeUuids:[node,node]},{...plan,nodeUuids:['../etc']},{...plan,nodeUuids:['a','b','c','d']},{...plan,includePanel:false,nodeUuids:[]},{...plan,includePanel:false},{...plan,managementUrl:'http://api.netbird.io'},{...plan,managementUrl:'https://api.netbird.io@evil.com'},{...plan,managementUrl:'https://api.netbird.io/path'},{...plan,script:'echo hi'},{...plan,join:false,managementUrl:'https://custom.netbird.io'}])
        assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.plan',payload}),MaintenanceInputError);
});
test('apply and recovery require explicit confirmation and bounded one-time secrets',()=>{
    const payload={planId:id,setupKeys:{panel:key,[node]:'second-fixture-key-123456'}};
    assert.deepEqual(validateMaintenanceRequest({action:'netbird.setup.apply',payload,confirm:true}).payload,payload);
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.recover',payload:{planId:id},confirm:false}),MaintenanceInputError);
    assert.doesNotThrow(()=>validateMaintenanceRequest({action:'netbird.setup.recover',payload:{planId:id},confirm:true}));
    for(const bad of [{planId:id,setupKeys:{panel:key,[node]:key}},{planId:id,setupKeys:{panel:key+'\n'}},{planId:id,setupKeys:{'../x':key}},{planId:id,setupKeys:{panel:'x'.repeat(129)}},{planId:'../x',setupKeys:{panel:key}},{...payload,command:'ssh root@x'}])
        assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload:bad,confirm:true}),e=>e instanceof MaintenanceInputError&&!e.message.includes(key));
});
test('catalog and status have exact bounded fields',()=>{
    assert.doesNotThrow(()=>validateMaintenanceRequest({action:'netbird.setup.catalog',payload:{}}));
    assert.doesNotThrow(()=>validateMaintenanceRequest({action:'netbird.setup.status',payload:{planId:id}}));
    for(const [action,payload] of [['netbird.setup.status',{planId:id,token:key}],['netbird.setup.catalog',{command:'id'}]])
        assert.throws(()=>validateMaintenanceRequest({action,payload}),MaintenanceInputError);
});
