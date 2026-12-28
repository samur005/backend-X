import test from 'node:test';
import assert from 'node:assert/strict';
import {ScopedActivationManager,ScopedAttestation,ScopedStore} from './scoped-activation';
import {ManagedBroker,digest,NodeRow,HealthState,ProbeTarget} from './managed-route-core';
import {LifecycleSnapshot,bindingFingerprint} from './managed-lifecycle';
import {IsolatedScope,isolatedScopeDigest} from './isolated-scope';
const U='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',ID='1'.repeat(32),PIN='a'.repeat(64),T=1800000000000;
const scopeBase={nodeUuid:U,address:'node.example.net',serverPin:PIN,caPin:'b'.repeat(64),clientPin:'c'.repeat(64),jwtPin:'d'.repeat(64)};
const scope:IsolatedScope={...scopeBase,scopeDigest:isolatedScopeDigest(scopeBase)};
const broker=new ManagedBroker(U,PIN,'10.99.0.1',35001,'e'.repeat(64));
function make(mode:'direct'|'reverse'='reverse',qualified=true){
 let now=T,reads=0,probes:ProbeTarget[]=[],commits=0,commitResult=true;
 let direct:HealthState=mode==='reverse'?'unreachable':'verified',reserve:HealthState='verified';
 const row:NodeRow={nodeUuid:U,address:scope.address,port:2222,disabled:false,proxy:null,pin:null,brokerDigest:null,generation:null,valid:null,isolatedScope:scope};
 const state:LifecycleSnapshot={revision:'4',row};
 const a:ScopedAttestation={version:1,approvalId:ID,mode,issuedAt:T,candidate:{version:1,attestationId:'2'.repeat(32),nodeUuid:U,revision:'4',address:scope.address,generatedAt:T,pin:PIN,markerDigest:digest(broker.marker),ssh:{verifiedHostKey:'f'.repeat(64),approvedHostKey:'f'.repeat(64),source:'approved-inventory',certificateFromRunningService:true,uniquenessAcrossAllNodes:true},topology:{reverseLoopback:true,oneNodeOnly:true,privateBroker:true,peerFirewallVerified:true,noPublicExposure:true,reversePort:30001,brokerHost:broker.host,brokerPort:broker.port,peerSource:'10.99.0.2',dedicatedSshKeyFingerprint:'1'.repeat(64)},bindingFingerprint:''},target:{version:1,nodeUuid:U,address:scope.address,scopeDigest:scope.scopeDigest,serverPin:PIN,caPin:scope.caPin,jwtPin:scope.jwtPin,nodeContainerId:'2'.repeat(64),imageDigest:'sha256:acf76d888ccffae0501387a5543e2131925632bfcd60a8cb2674c8a7a3ddaf53',containerPid:123,processStartTicks:'456',checkedAt:T,sshHostKey:'f'.repeat(64)}};
 a.candidate.bindingFingerprint=bindingFingerprint(a.candidate);
 let locked=false;
 const st:ScopedStore={
  withLifecycleLocked:async(_u,run)=>{locked=true;try{return await run(state)}finally{locked=false}},
  commitScopedActivation:async(s,sc,m,md,marker,expires)=>{
   assert.equal(locked,false);assert.equal(s.revision,'4');assert.equal(sc.scopeDigest,scope.scopeDigest);assert.equal(m,mode);assert.equal(md,digest(broker.marker));assert.equal(marker,mode==='reverse'?broker.marker:null);assert.equal(expires,T+30000);commits++;return commitResult;
  },
 };
 const manager=new ScopedActivationManager(st,{read:async()=>{reads++;return structuredClone(a)}},{get:async()=>broker},{probe:async t=>{assert.equal(locked,true);assert.equal(t.isolatedScope?.scopeDigest,scope.scopeDigest);probes.push(t);return t.proxy?reserve:direct;}},()=>now,qualified);
 return {manager,state,a,probes,reads:()=>reads,commits:()=>commits,advance:(ms:number)=>now+=ms,direct:(h:HealthState)=>direct=h,reserve:(h:HealthState)=>reserve=h,commit:(x:boolean)=>commitResult=x};
}
test('new scoped reverse exact target proofs and fresh health, one use',async()=>{
 const f=make();assert.deepEqual(await f.manager.activate(U,ID),{committed:true});assert.equal(f.probes.length,2);assert.equal(f.commits(),1);assert.equal(f.reads(),2);
 assert.deepEqual(await f.manager.activate(U,ID),{committed:false});assert.equal(f.commits(),1);
});
test('new scoped direct requires direct and reserve verified',async()=>{const f=make('direct');assert.deepEqual(await f.manager.activate(U,ID),{committed:true});assert.equal(f.commits(),1)});
test('blocked by default before proof or network',async()=>{const f=make('reverse',false);assert.deepEqual(await f.manager.activate(U,ID),{committed:false});assert.equal(f.reads(),0)});
test('legacy/manual/disabled/stale/mismatched loaded identity all fail before network',async()=>{
 const changes:((f:ReturnType<typeof make>)=>void)[]=[(f)=>{f.state.row.isolatedScope=null},f=>{f.state.row.proxy='socks5://manual.example.net:1080'},f=>{f.state.row.disabled=true},f=>{f.state.revision='5'},f=>{f.a.target.caPin='f'.repeat(64)},f=>{f.a.target.jwtPin='f'.repeat(64)},f=>{f.a.target.imageDigest='sha256:'+'f'.repeat(64)},f=>{f.a.target.sshHostKey='a'.repeat(64)},f=>{f.advance(31000)}];
 for(const c of changes){const f=make();c(f);assert.deepEqual(await f.manager.activate(U,ID),{committed:false});assert.equal(f.probes.length,0);assert.equal(f.commits(),0)}
});
test('identity/auth/unknown/verified-direct never switch reverse',async()=>{
 for(const h of ['identity_error','auth_error','unknown','verified'] as const){const f=make();f.direct(h);assert.deepEqual(await f.manager.activate(U,ID),{committed:false});assert.equal(f.probes.length,1);assert.equal(f.commits(),0)}
});
test('reserve refusal and concurrent SQL rejection do not claim activated',async()=>{
 const f=make();f.reserve('auth_error');assert.deepEqual(await f.manager.activate(U,ID),{committed:false});assert.equal(f.commits(),0);
 const g=make();g.commit(false);assert.deepEqual(await g.manager.activate(U,ID),{committed:false});assert.equal(g.commits(),1);
});
