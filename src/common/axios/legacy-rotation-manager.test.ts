import test from 'node:test';
import assert from 'node:assert/strict';
import {LegacyRotationManager} from './legacy-rotation-manager';
import {isolatedScopeDigest} from './isolated-scope';
import {ManagedBroker,digest,ProbeTarget,HealthState} from './managed-route-core';
import type {RotationSnapshot} from './legacy-rotation-repository';
const node='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',op='1'.repeat(32),id='2'.repeat(32),now=1800000000000;
const pin=(c:string)=>c.repeat(64),s={nodeUuid:node,address:'node.example.net',serverPin:pin('a'),caPin:pin('b'),clientPin:pin('c'),jwtPin:pin('d')};
const scope={...s,scopeDigest:isolatedScopeDigest(s)},oldTrust={serverPin:pin('1'),caPin:pin('2'),jwtPin:pin('3')};
const broker=new ManagedBroker(node,scope.serverPin,'10.99.0.1',35001,pin('e'));
function fixture(qualified=true){
 let snapshot:RotationSnapshot={nodeUuid:node,address:s.address,enabled:true,state:null,operationId:null,revision:'1',phaseRevision:null,scope:null,oldTrust:null,generation:null,routePin:null,proxy:null};
 const mutations:string[]=[],probes:ProbeTarget[]=[];
 let changeDuringProbe=false,throwDb=false,cred=true,readCount=0,health:HealthState='verified',direct:HealthState='verified';
 const session={node,operation:op,targetIdentity:pin('4'),sshHostKey:pin('5'),scopeDigest:scope.scopeDigest,backupDigest:pin('6'),mode:'direct' as const,expiresAt:now+60000};
 let proof:any={version:1,proofId:id,action:'begin',operationId:op,scope,oldTrust,revision:'1',generation:null,proxyMode:'absent',mode:'direct',
  markerDigest:digest(broker.marker),targetIdentity:session.targetIdentity,backupDigest:session.backupDigest,
  target:{containerId:pin('7'),imageId:'sha256:acf76d888ccffae0501387a5543e2131925632bfcd60a8cb2674c8a7a3ddaf53',...oldTrust,sshHostKey:session.sshHostKey,checkedAt:now},
  fence:{receiptDigest:pin('8'),stage:'cutover',panelSourceAllowed:false,checkedAt:now},
  topology:{brokerHost:broker.host,brokerPort:broker.port,guardDigest:pin('9'),checkedAt:now},issuedAt:now};
 const mutation=async(k:string,..._:unknown[])=>{mutations.push(k);if(throwDb)throw Error('private db detail');return '2'};
 const manager=new LegacyRotationManager({inspect:async()=>snapshot,begin:(...a)=>mutation('begin',...a),commit:(...a)=>mutation('commit',...a),beginRollback:(...a)=>mutation('beginRollback',...a),cancel:(...a)=>mutation('cancel',...a),finishRollback:(...a)=>mutation('finishRollback',...a)},
 {read:async()=>{readCount++;return structuredClone(changeDuringProbe&&readCount>1?{...proof,backupDigest:pin('f')}:proof)}},{get:async()=>broker},
 {probe:async t=>{probes.push(t);return t.proxy===null?direct:health} },()=>({caPin:oldTrust.caPin,jwtPin:oldTrust.jwtPin}),async()=>cred,session,()=>now,qualified);
 return {manager,mutations,probes,proof, setSnapshot:(v:Partial<RotationSnapshot>)=>{snapshot={...snapshot,...v}},setChanged:()=>{changeDuringProbe=true},setThrow:()=>{throwDb=true},setCred:()=>{cred=false},setHealth:(v:HealthState)=>{health=v},setDirect:(v:HealthState)=>{direct=v}};
}
test('legacy begin uses actual old pin and exact reserve, consumes proof once',async()=>{
 const f=fixture();assert.deepEqual(await f.manager.mutate(node,op,'begin',id),{revision:'2'});
 assert.equal(f.probes.length,1);assert.equal(f.probes[0].pin,oldTrust.serverPin);assert.equal(f.probes[0].proxy,broker.privateUrl());assert.equal(f.probes[0].isolatedScope,null);
 assert.deepEqual(await f.manager.mutate(node,op,'begin',id),{revision:null});assert.deepEqual(f.mutations,['begin']);
});
test('bad target, expired proof, missing new credentials, manual and stale all refuse before network',async()=>{
 for(const mutate of ([(f:ReturnType<typeof fixture>)=>{f.proof.target.caPin=pin('f')},f=>{f.proof.issuedAt=now-30001},f=>f.setCred(),f=>f.setSnapshot({proxy:'http://manual:SECRET@host'}),f=>f.setSnapshot({revision:'2'}),f=>{f.proof.target.sshHostKey=pin('f')}] as Array<(f:ReturnType<typeof fixture>)=>void>)){
  const f=fixture();mutate(f);assert.deepEqual(await f.manager.mutate(node,op,'begin',id),{revision:null});assert.equal(f.probes.length,0);assert.equal(f.mutations.length,0);
 }
});
test('commit with prepared row requires independent new trust and direct route verification with exact panel allowance',async()=>{
 for(const health of ['verified','identity_error','auth_error','unreachable','unknown'] as const){
  const f=fixture();f.setSnapshot({state:'prepared',operationId:op,scope,oldTrust,revision:'3'});
  Object.assign(f.proof,{action:'commit',revision:'3'});Object.assign(f.proof.target,{serverPin:scope.serverPin,caPin:scope.caPin,jwtPin:scope.jwtPin});f.proof.fence.panelSourceAllowed=true;
  f.setDirect(health);
  const x=await f.manager.mutate(node,op,'commit',id);assert.equal(x.revision,health==='verified'?'2':null);
  assert.equal(f.probes[0]?.isolatedScope?.scopeDigest,scope.scopeDigest);assert.equal(f.probes[0]?.pin,scope.serverPin);
 }
});
test('proof changed after health refuses, uncertain DB commit propagates',async()=>{
 const f=fixture();f.setChanged();assert.equal((await f.manager.mutate(node,op,'begin',id)).revision,null);assert.equal(f.mutations.length,0);
 const g=fixture();g.setThrow();await assert.rejects(g.manager.mutate(node,op,'begin',id));assert.deepEqual(g.mutations,['begin']);
});
test('rollback pending old trust requires restored target and same route generation',async()=>{
 const f=fixture();f.setSnapshot({state:'rollback_pending',operationId:op,scope,oldTrust,revision:'5',generation:'4',routePin:scope.serverPin,proxy:broker.marker});
 Object.assign(f.proof,{action:'finishRollback',revision:'5',generation:'4',proxyMode:'reverse'});
 f.proof.fence.stage='rollback';
 assert.equal((await f.manager.mutate(node,op,'finishRollback',id)).revision,'2');assert.deepEqual(f.mutations,['finishRollback']);assert.equal(f.probes[0].pin,oldTrust.serverPin);
});
test('unqualified manager refuses and snapshot does not expose a manual proxy',async()=>{
 const f=fixture(false);assert.equal((await f.manager.mutate(node,op,'begin',id)).revision,null);await assert.rejects(f.manager.snapshot(node,op));
 const g=fixture();g.setSnapshot({proxy:'socks5://secret:password@example.org:1080'});const d=await g.manager.snapshot(node,op);assert.equal(d?.proxyMode,'invalid');assert.ok(!JSON.stringify(d).includes('secret'));
});
test('actual legacy-only signed endpoint rejects ordinary lifecycle/route actions and replay',async()=>{
 const {ManagedRouteProtocolEndpoint,signRequest,signResponse,IPC_REQUEST_PATH}=await import('./managed-route-ipc');
 const {Readable}=await import('node:stream');
 const {mkdtempSync,chmodSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path');
 const {tmpdir}=await import('node:os');
 const {randomBytes}=await import('node:crypto');
 const f=fixture(),dir=mkdtempSync(join(tmpdir(),'legacy-wire-'));chmodSync(dir,0o700);
 const key=Buffer.alloc(32,7),endpoint=new ManagedRouteProtocolEndpoint(f.manager,join(dir,'nonce-state.json'),key,()=>now);
 async function request(value:unknown,nonce=randomBytes(16).toString('hex')){
  const body=Buffer.from(JSON.stringify(value)),ts=String(now/1000);
  const req=Readable.from([body]) as any;
  Object.assign(req,{method:'POST',url:IPC_REQUEST_PATH,httpVersion:'1.1',rawHeaders:['Content-Type','application/json','Content-Length',String(body.length),'Connection','close','X-Rwx-Timestamp',ts,'X-Rwx-Nonce',nonce,'X-Rwx-Signature',signRequest(key,ts,nonce,body)]});
  return new Promise<{status:number;value:any}>((resolve,reject)=>{
    let status=0,headers:any={};let sent=false;
    const res={get headersSent(){return sent},destroyed:false,writeHead:(s:number,h:unknown)=>{status=s;headers=h;sent=true;},end:(b:Buffer)=>{try{
        assert.equal(headers['X-Rwx-Nonce'],nonce);assert.equal(headers['X-Rwx-Signature'],signResponse(key,ts,nonce,status,b));resolve({status,value:JSON.parse(b.toString())});
      }catch(e){reject(e)}},destroy:()=>reject(Error('response destroyed'))};
    endpoint.handle(req,res as any);
  });
 }
 try{
  assert.equal((await request({action:'legacy.snapshot',nodeUuid:node,operationId:op})).value.result.revision,'1');
  for(const action of ['snapshot','probe','cas','lifecycle.enroll','diagnostic.snapshot'])assert.equal((await request({action,nodeUuid:node,operationId:op,attestationId:id})).status,400);
  const args={action:'legacy.begin',nodeUuid:node,operationId:op,attestationId:id};const nonce=randomBytes(16).toString('hex');
  assert.deepEqual((await request(args,nonce)).value,{ok:true,result:{revision:'2'}});
  assert.equal((await request(args,nonce)).status,409);
  assert.deepEqual(f.mutations,['begin']);
 }finally{await endpoint.close();rmSync(dir,{recursive:true,force:true});}
});
