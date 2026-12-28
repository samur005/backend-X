import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {LifecycleManager,bindingFingerprint,dispatchLifecycle} from './managed-lifecycle';
import type {Attestation,LifecycleSnapshot} from './managed-lifecycle';
import {ManagedBroker,digest} from './managed-route-core';
import type {HealthState} from './managed-route-core';
const uuid='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',id='f'.repeat(32),pin='a'.repeat(64),hostkey='b'.repeat(64),address='node.example.net',now=1800000000000;
function fixture(enable=true){
 let t=now,probes=0,calls=0,reads=0;
 const broker=new ManagedBroker(uuid,pin,'172.20.0.1',35001,'c'.repeat(64)),markerDigest=digest(broker.marker);
 const row:LifecycleSnapshot={revision:'7',row:{nodeUuid:uuid,address,port:2222,disabled:false,proxy:null,generation:null,pin:null,brokerDigest:null,valid:null}};
 const img='sha256:'+'1'.repeat(64),entry='sha256:'+'2'.repeat(64);
 const a:Attestation={version:1,operation:'bootstrap',attestationId:id,nodeUuid:uuid,revision:'7',address,generatedAt:now,pin,markerDigest,
 ssh:{verifiedHostKey:hostkey,approvedHostKey:hostkey,source:'approved-inventory',certificateFromRunningService:true,uniquenessAcrossAllNodes:true},
 topology:{reverseLoopback:true,oneNodeOnly:true,privateBroker:true,peerFirewallVerified:true,noPublicExposure:true,reversePort:31001,brokerHost:'172.20.0.1',brokerPort:35001,peerSource:'172.20.0.2',dedicatedSshKeyFingerprint:'d'.repeat(64)},
 fleet:{expectedImage:img,expectedEntrypoints:{api:entry,processor:entry,scheduler:entry},expectedCounts:{api:1,processor:1,scheduler:1},
 workers:(['api','processor','scheduler'] as const).map(role=>({role,processId:role,imageDigest:img,entrypointDigest:entry,guardVersion:'rwx-managed-route-v1',idleAndFrozen:true})),
 allDbClientsAccounted:true,noStaleQueuePayloads:true,dbSchemaAndCasVerified:true,privateSecretMountVerified:true,collectedAt:now},
 bindingFingerprint:'',approvedDetachToLegacy:false,approvedOfflineBootstrap:true};
 a.bindingFingerprint=bindingFingerprint(a);
 const f={a,row,broker,direct:'unreachable' as HealthState,reverse:'verified' as HealthState,race:false,expire:false,replace:false,
 get probes(){return probes},get calls(){return calls},get reads(){return reads}};
 const manager=new LifecycleManager({
 readLifecycle:async()=>structuredClone(row),withLifecycleLocked:async(_uuid,run)=>run(structuredClone(row)),
 commitLifecycle:async()=>{throw Error('wrong operation')},
 commitOfflineBootstrap:async(s,p,d,m,e)=>{
   calls++;if(f.race||s.revision!==row.revision||row.row.proxy!==null)return false;
   assert.equal(p,pin);assert.equal(d,markerDigest);assert.equal(m,broker.marker);assert.ok(!m.includes('c'.repeat(64)));assert.ok(e>=t);
   Object.assign(row.row,{generation:9n,pin,brokerDigest:markerDigest,valid:true,proxy:m});row.revision='9';return true;
 }},{read:async()=>{reads++;if(f.replace&&probes)a.approvedOfflineBootstrap=false;return structuredClone(a)}},
 {get:async()=>broker},{probe:async target=>{probes++;assert.equal(target.pin,pin);if(f.expire)t+=31000;
  if(target.proxy===null)return f.direct;assert.equal(target.proxy,broker.privateUrl());return f.reverse;}},()=>t,enable);
 return Object.assign(f,{manager,run:()=>manager.apply(uuid,'bootstrap',id)});
}
test('explicit offline bootstrap succeeds only via atomic dedicated repository method',async()=>{
 const f=fixture();assert.deepEqual(await dispatchLifecycle(f.manager,{action:'lifecycle.bootstrap',nodeUuid:uuid,attestationId:id}),{committed:true});
 assert.equal(f.calls,1);assert.equal(f.probes,2);const s=await f.manager.snapshot(uuid);assert.equal(s?.snapshot.mode,'reverse');assert.equal(s?.snapshot.pin,pin);
 assert.deepEqual(await f.run(),{committed:false});
});
test('default disabled before attestation or network',async()=>{const f=fixture(false);assert.deepEqual(await f.run(),{committed:false});assert.equal(f.reads,0);assert.equal(f.probes,0);assert.equal(f.calls,0);});
for(const direct of ['verified','identity_error','auth_error','unknown'] as const)test('direct '+direct+' never probes reverse',async()=>{
 const f=fixture();f.direct=direct;assert.deepEqual(await f.run(),{committed:false});assert.equal(f.probes,1);assert.equal(f.calls,0);
});
for(const reverse of ['unreachable','identity_error','auth_error','unknown'] as const)test('reverse '+reverse+' no commit',async()=>{
 const f=fixture();f.reverse=reverse;assert.deepEqual(await f.run(),{committed:false});assert.equal(f.probes,2);assert.equal(f.calls,0);
});
for(const [name,mutate] of [
 ['no explicit bootstrap approval',(f:ReturnType<typeof fixture>)=>{delete f.a.approvedOfflineBootstrap}],
 ['TOFU',(f:ReturnType<typeof fixture>)=>{f.a.ssh.approvedHostKey='1'.repeat(64)}],
 ['shared cert',(f:ReturnType<typeof fixture>)=>{(f.a.ssh as any).uniquenessAcrossAllNodes=false}],
 ['old worker',(f:ReturnType<typeof fixture>)=>{f.a.fleet.workers[0].guardVersion='old'}],
 ['no firewall',(f:ReturnType<typeof fixture>)=>{(f.a.topology as any).peerFirewallVerified=false}],
 ['wrong marker',(f:ReturnType<typeof fixture>)=>{f.a.markerDigest='1'.repeat(64);f.a.bindingFingerprint=bindingFingerprint(f.a)}],
 ['manual route',(f:ReturnType<typeof fixture>)=>{f.row.row.proxy='socks5://manual.example.net:1080'}],
 ['stale revision',(f:ReturnType<typeof fixture>)=>{f.row.revision='8'}],
 ['disabled node',(f:ReturnType<typeof fixture>)=>{f.row.row.disabled=true}],
 ['expired attestation',(f:ReturnType<typeof fixture>)=>{f.a.generatedAt-=31000}],
 ['expired while probing',(f:ReturnType<typeof fixture>)=>{f.expire=true}],
 ['approval replaced',(f:ReturnType<typeof fixture>)=>{f.replace=true}]
] as const)test(name,async()=>{const f=fixture();mutate(f);assert.deepEqual(await f.run(),{committed:false});assert.equal(f.calls,0);});
test('race at commit refuses without writing',async()=>{const f=fixture();f.race=true;assert.deepEqual(await f.run(),{committed:false});assert.equal(f.calls,1);assert.equal(f.row.row.proxy,null);});
test('bootstrap attestation cannot enroll normally or accept caller marker',async()=>{
 const f=fixture();assert.deepEqual(await f.manager.apply(uuid,'enroll',id),{committed:false});
 await assert.rejects(dispatchLifecycle(f.manager,{action:'lifecycle.bootstrap',nodeUuid:uuid,attestationId:id,marker:f.broker.marker}));
 assert.equal(f.probes,0);assert.equal(f.calls,0);
});
