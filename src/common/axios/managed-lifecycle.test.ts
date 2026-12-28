import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {LifecycleManager,bindingFingerprint,dispatchLifecycle} from './managed-lifecycle';
import type {Attestation,LifecycleSnapshot,Operation} from './managed-lifecycle';
import {ManagedBroker,digest} from './managed-route-core';
const uuid='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',id='f'.repeat(32),pin='a'.repeat(64),hostkey='b'.repeat(64),
  address='node.example.net',now=1800000000000;
function fixture(operation:Operation='enroll'){
 let t=now,probes=0,calls=0;
 const broker=new ManagedBroker(uuid,pin,'172.20.0.1',35001,'c'.repeat(64)),markerDigest=digest(broker.marker);
 const row:LifecycleSnapshot={revision:'7',row:{nodeUuid:uuid,address,port:2222,disabled:false,proxy:null,
   generation:operation==='detach'?7n:null,pin:operation==='detach'?pin:null,brokerDigest:operation==='detach'?markerDigest:null,valid:operation==='detach'?true:null}};
 const image='sha256:'+'1'.repeat(64),entry='sha256:'+'2'.repeat(64);
 const a:Attestation={version:1,operation,attestationId:id,nodeUuid:uuid,revision:'7',address,generatedAt:now,pin,markerDigest,
  ssh:{verifiedHostKey:hostkey,approvedHostKey:hostkey,source:'approved-inventory',certificateFromRunningService:true,uniquenessAcrossAllNodes:true},
  topology:{reverseLoopback:true,oneNodeOnly:true,privateBroker:true,peerFirewallVerified:true,noPublicExposure:true,reversePort:31001,brokerHost:'172.20.0.1',brokerPort:35001,peerSource:'172.20.0.2',dedicatedSshKeyFingerprint:'d'.repeat(64)},
  fleet:{expectedImage:image,expectedEntrypoints:{api:entry,processor:entry,scheduler:entry},expectedCounts:{api:1,processor:1,scheduler:1},
   workers:(['api','processor','scheduler'] as const).map(role=>({role,processId:role,imageDigest:image,entrypointDigest:entry,
   guardVersion:'rwx-managed-route-v1',idleAndFrozen:true})),allDbClientsAccounted:true,noStaleQueuePayloads:true,dbSchemaAndCasVerified:true,
   privateSecretMountVerified:true,collectedAt:now},bindingFingerprint:'',approvedDetachToLegacy:operation==='detach'};
 a.bindingFingerprint=bindingFingerprint(a);
 const f={a,row,broker,health:'verified' as 'verified'|'identity_error'|'unreachable',expire:false,race:false,replace:false,
   get probes(){return probes},get calls(){return calls}};
 const manager=new LifecycleManager({readLifecycle:async()=>structuredClone(row),withLifecycleLocked:async(_uuid,run)=>run(structuredClone(row)),commitLifecycle:async(s,op,p,d,e)=>{
   calls++;if(f.race||s.revision!==row.revision)return false;
   assert.equal(p,pin);assert.equal(d,markerDigest);assert.ok(e>=t);
   row.revision=(BigInt(row.revision)+1n).toString();
   if(op==='enroll')Object.assign(row.row,{generation:BigInt(row.revision),pin,brokerDigest:markerDigest,valid:true});
   else Object.assign(row.row,{generation:null,pin:null,brokerDigest:null,valid:null});
   return true;
 }},{read:async()=>{if(f.replace&&probes)a.markerDigest='e'.repeat(64);return structuredClone(a)}},
 {get:async()=>broker},{probe:async target=>{probes++;assert.equal(target.pin,pin);if(f.expire)t+=31000;
    if(operation==='detach')assert.equal(target.proxy,null); return f.health;}},()=>t);
 return Object.assign(f,{manager,run:()=>manager.apply(uuid,operation,id)});
}
test('enrollment authenticates both routes and rejects replay',async()=>{const f=fixture();assert.deepEqual(await f.run(),{committed:true});
 assert.equal(f.probes,2);assert.equal((await f.manager.snapshot(uuid))?.snapshot.mode,'direct');assert.deepEqual(await f.run(),{committed:false});});
test('detach requires direct and refuses replay',async()=>{const f=fixture('detach');assert.deepEqual(await f.run(),{committed:true});
 assert.equal(f.probes,1);assert.equal((await f.manager.snapshot(uuid))?.snapshot.mode,'unmanaged');assert.deepEqual(await f.run(),{committed:false});});
for(const [name,mutate] of [
 ['TOFU', (f:ReturnType<typeof fixture>)=>{f.a.ssh.approvedHostKey='2'.repeat(64)}],
 ['shared pin', (f:ReturnType<typeof fixture>)=>{(f.a.ssh as any).uniquenessAcrossAllNodes=false}],
 ['old worker', (f:ReturnType<typeof fixture>)=>{f.a.fleet.workers[0].guardVersion='old'}],
 ['exposed broker', (f:ReturnType<typeof fixture>)=>{(f.a.topology as any).noPublicExposure=false}],
 ['wrong digest', (f:ReturnType<typeof fixture>)=>{f.a.markerDigest='2'.repeat(64); f.a.bindingFingerprint=bindingFingerprint(f.a)}],
 ['stale revision', (f:ReturnType<typeof fixture>)=>{f.row.revision='8'}],
 ['manual proxy', (f:ReturnType<typeof fixture>)=>{f.row.row.proxy='socks5://manual.example.net:1080'}],
 ['identity error', (f:ReturnType<typeof fixture>)=>{f.health='identity_error'}],
 ['expired while probing', (f:ReturnType<typeof fixture>)=>{f.expire=true}],
 ['file replaced', (f:ReturnType<typeof fixture>)=>{f.replace=true}]
] as const)test(name,async()=>{const f=fixture();mutate(f);assert.deepEqual(await f.run(),{committed:false});assert.equal(f.calls,0);});
test('CAS race no commit',async()=>{const f=fixture();f.race=true;assert.deepEqual(await f.run(),{committed:false});assert.equal(f.calls,1);});
test('detach refuses active reverse/manual and unapproved legacy',async()=>{
 for(const proxy of ['socks5://manual.example.net:1080',fixture('detach').broker.marker]){
 const f=fixture('detach');f.row.row.proxy=proxy;assert.deepEqual(await f.run(),{committed:false});assert.equal(f.probes,0);}
 const f=fixture('detach');f.a.approvedDetachToLegacy=false;assert.deepEqual(await f.run(),{committed:false});
});
test('scoped dispatch rejects secret injection',async()=>{const f=fixture();await assert.rejects(dispatchLifecycle(f.manager,{action:'lifecycle.enroll',nodeUuid:uuid,attestationId:id,proxy:'secret'}));
 assert.equal(f.calls,0);assert.deepEqual(await dispatchLifecycle(f.manager,{action:'lifecycle.enroll',nodeUuid:uuid,attestationId:id}),{committed:true});});
