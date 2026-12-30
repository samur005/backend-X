import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateMaintenanceRequest, MaintenanceInputError, netbirdPlanShape } from './maintenance.transport';

const node='7e234a94-c8f5-4e16-b25b-698d4ffe8b66', id='a'.repeat(32), key='one-time-fixture-123456', cloud='https://api.netbird.io';
const install={includePanel:true,nodeUuids:[node],join:false,managementUrl:cloud};
const fixed={...install,join:true,managementUrl:'https://mesh.example.net',fixedOriginIp:'8.8.8.8'};
test('install-only plan retains the four-field schema; duplicate and unexpected targets fail closed',()=>{
    assert.deepEqual(validateMaintenanceRequest({action:'netbird.setup.plan',payload:install,confirm:false}).payload,install);
    for(const payload of [{...install,nodeUuids:[node,node]},{...install,nodeUuids:['../etc']},{...install,nodeUuids:['a','b','c','d']},{...install,includePanel:false,nodeUuids:[]},{...install,managementUrl:'http://api.netbird.io'},{...install,managementUrl:'https://custom.netbird.io'},{...install,fixedOriginIp:'8.8.8.8'},{...install,script:'echo hi'}])
        assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.plan',payload}),MaintenanceInputError);
});
test('candidate schema pairs canonical self-hosted HTTPS with fixed public IPv4; no join transport is enabled',()=>{
    assert.equal(netbirdPlanShape(fixed),true);
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.plan',payload:fixed,confirm:false}),/not release-qualified/);
    const {fixedOriginIp: omitted, ...legacy}=fixed;
    for(const bad of [legacy,{...fixed,includePanel:false},{...fixed,managementUrl:cloud},{...fixed,managementUrl:'https://MESH.example.net'},{...fixed,managementUrl:'https://mesh.example.net/'},{...fixed,managementUrl:'https://a@mesh.example.net'},
        ...['0.1.2.3','10.0.0.1','100.64.0.1','127.0.0.1','169.254.169.254','172.16.0.1','192.0.2.1','192.168.1.1','198.18.0.1','203.0.113.1','224.0.0.1','8.8.8.8/32','08.8.8.8','8.8.8.256','::1'].map(fixedOriginIp=>({...fixed,fixedOriginIp}))]){
        assert.equal(netbirdPlanShape(bad),false);
        assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.plan',payload:bad}),MaintenanceInputError);
    }
});
test('install-only apply and recovery retain explicit confirmation; unqualified join keys are not forwarded',()=>{
    assert.deepEqual(validateMaintenanceRequest({action:'netbird.setup.apply',payload:{planId:id,setupKeys:{}},confirm:true}).payload,{planId:id,setupKeys:{}});
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload:{planId:id,setupKeys:{}}}),MaintenanceInputError);
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload:{planId:id,setupKeys:{panel:key}},confirm:true}),e=>e instanceof MaintenanceInputError&&!e.message.includes(key));
    assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.recover',payload:{planId:id},confirm:false}),MaintenanceInputError);
    assert.doesNotThrow(()=>validateMaintenanceRequest({action:'netbird.setup.recover',payload:{planId:id},confirm:true}));
    for(const bad of [{planId:id,setupKeys:{panel:key,[node]:key}},{planId:id,setupKeys:{panel:key+'\n'}},{planId:id,setupKeys:{'../x':key}},{planId:id,setupKeys:{panel:'x'.repeat(129)}},{planId:'../x',setupKeys:{}},{planId:id,setupKeys:{},command:'ssh root@x'}])
        assert.throws(()=>validateMaintenanceRequest({action:'netbird.setup.apply',payload:bad,confirm:true}),e=>e instanceof MaintenanceInputError&&!e.message.includes(key));
});
test('catalog and status have exact bounded fields',()=>{
    assert.doesNotThrow(()=>validateMaintenanceRequest({action:'netbird.setup.catalog',payload:{}}));
    assert.doesNotThrow(()=>validateMaintenanceRequest({action:'netbird.setup.status',payload:{planId:id}}));
    for(const [action,payload] of [['netbird.setup.status',{planId:id,token:key}],['netbird.setup.catalog',{command:'id'}]])
        assert.throws(()=>validateMaintenanceRequest({action,payload}),MaintenanceInputError);
});
