import test from 'node:test';
import assert from 'node:assert/strict';
import {DiagnosticManager,Candidate,candidateValid} from './managed-diagnostics';
import {ManagedBroker,digest,NodeRow,ProbeTarget,HealthState} from './managed-route-core';
import {bindingFingerprint,LifecycleSnapshot} from './managed-lifecycle';
const U='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',V='ce0b5ad0-8059-4cdd-9370-e71b5e32c3df',A='1'.repeat(32),PIN='a'.repeat(64),START=1800000000000;
const broker=new ManagedBroker(U,PIN,'10.99.3.1',35003,'b'.repeat(64));
function make(){
 let now=START;
 const candidate:Candidate={version:1,attestationId:A,nodeUuid:U,revision:'4',address:'node.example.net',generatedAt:START,pin:PIN,markerDigest:digest(broker.marker),ssh:{verifiedHostKey:'c'.repeat(64),approvedHostKey:'c'.repeat(64),source:'approved-inventory',certificateFromRunningService:true,uniquenessAcrossAllNodes:true},topology:{reverseLoopback:true,oneNodeOnly:true,privateBroker:true,peerFirewallVerified:true,noPublicExposure:true,reversePort:30003,brokerHost:broker.host,brokerPort:broker.port,peerSource:'10.99.3.2',dedicatedSshKeyFingerprint:'d'.repeat(64)},bindingFingerprint:''};
 candidate.bindingFingerprint=bindingFingerprint(candidate);
 const row:NodeRow={nodeUuid:U,address:candidate.address,port:2222,disabled:false,proxy:null,pin:null,brokerDigest:null,generation:null,valid:null};
 const state:LifecycleSnapshot={revision:'4',row};let locked=false;
 const targets:ProbeTarget[]=[];
 let direct:HealthState='unreachable',reserve:HealthState='verified';
 const manager=new DiagnosticManager({readLifecycle:async()=>state,withLifecycleLocked:async(_u,run)=>{locked=true;try{return await run(state)}finally{locked=false}}},{read:async()=>structuredClone(candidate)},{get:async()=>broker},{probe:async t=>{assert.equal(locked,true);targets.push(t);return t.proxy?reserve:direct;}},U,START+100000,()=>now);
 return {manager,state,candidate,targets,direct:(v:HealthState)=>{direct=v},reserve:(v:HealthState)=>{reserve=v},advance:(n:number)=>{now+=n}};
}
test('candidate only exact pinned direct/reserve health, no reusable proof',async()=>{
 const f=make();assert.deepEqual(await f.manager.diagnosticInspect(U,A),{status:'candidate_only',direct:'unreachable',reserve:'verified'});
 assert.equal(f.targets.length,2);assert.equal(f.targets[1].proxy,broker.privateUrl());
 const s=await f.manager.diagnosticSnapshot(U);assert.equal(s?.revision,'4');
 assert.equal(JSON.stringify(s).includes(broker.privateUrl()),false);
});
test('manual/disabled/stale/active route never probed',async()=>{
 for(const mode of ['manual','disabled','revision','managed'] as const){
  const f=make();if(mode==='manual')f.state.row.proxy='socks5://example.net:1080';if(mode==='disabled')f.state.row.disabled=true;if(mode==='revision')f.state.revision='5';if(mode==='managed'){f.state.row.pin=PIN;f.state.row.generation=1n;f.state.row.brokerDigest=digest(broker.marker);f.state.row.valid=true;}
  assert.equal((await f.manager.diagnosticInspect(U,A)).status,'refused');assert.equal(f.targets.length,0);
 }
});
test('identity/auth/unknown direct result never tries reserve',async()=>{
 for(const h of ['identity_error','auth_error','unknown'] as const){const f=make();f.direct(h);assert.deepEqual(await f.manager.diagnosticInspect(U,A),{status:'candidate_only',direct:h,reserve:'unknown'});assert.equal(f.targets.length,1);}
});
test('expiry, foreign node, extra enrollment fields, wrong pin/topology refused',async()=>{
 const f=make();assert.equal((await f.manager.diagnosticInspect(V,A)).status,'refused');await assert.rejects(f.manager.diagnosticSnapshot(V));
 assert.equal(candidateValid({...f.candidate,fleet:{}},U,A,START),false);
 f.candidate.topology.peerSource=f.candidate.topology.brokerHost;assert.equal((await f.manager.diagnosticInspect(U,A)).status,'refused');assert.equal(f.targets.length,0);
 const g=make();g.advance(31000);assert.equal((await g.manager.diagnosticInspect(U,A)).status,'refused');assert.equal(g.targets.length,0);
 const j=make();j.advance(100001);await assert.rejects(j.manager.diagnosticSnapshot(U));
});

test('actual authenticated protocol handler refuses every mutation in memory',async()=>{
 const {ManagedRouteProtocolEndpoint,signRequest,signResponse,IPC_REQUEST_PATH}=await import('./managed-route-ipc');
 const {Readable}=await import('node:stream');
 const {mkdtempSync,chmodSync,rmSync}=await import('node:fs');
 const {join}=await import('node:path');
 const {tmpdir}=await import('node:os');
 const {randomBytes}=await import('node:crypto');
 const f=make(),dir=mkdtempSync(join(tmpdir(),'candidate-wire-'));chmodSync(dir,0o700);
 const key=Buffer.alloc(32,7),endpoint=new ManagedRouteProtocolEndpoint(f.manager,join(dir,'nonce-state.json'),key,()=>START);
 async function request(value:unknown,nonce=randomBytes(16).toString('hex')){
  const body=Buffer.from(JSON.stringify(value)),ts=String(START/1000);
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
  const snapshot=await request({action:'diagnostic.snapshot',nodeUuid:U});
  assert.equal(snapshot.status,200);assert.equal(snapshot.value.result.revision,'4');
  const nonce=randomBytes(16).toString('hex'),args={action:'diagnostic.inspect',nodeUuid:U,attestationId:A};
  const result=await request(args,nonce);assert.deepEqual(result.value,{ok:true,result:{status:'candidate_only',direct:'unreachable',reserve:'verified'}});
  assert.equal((await request(args,nonce)).status,409);
  for(const payload of [{action:'cas',nodeUuid:U,target:'reverse',proofId:A},{action:'probe',nodeUuid:U,expected:snapshot.value.result.snapshot,route:'reverse'},...['lifecycle.snapshot','lifecycle.enroll','lifecycle.detach','lifecycle.bootstrap','snapshot'].map(action=>({action,nodeUuid:U,attestationId:A}))]){
   assert.equal((await request(payload)).status,400);
  }
  assert.equal(f.targets.length,2);
 }finally{await endpoint.close();rmSync(dir,{recursive:true,force:true});}
});
