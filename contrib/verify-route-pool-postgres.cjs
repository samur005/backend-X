/* Run from backend repo after npm ci, prisma generate and migrate deploy in a
 * disposable PostgreSQL database named rwx_route_pool_test:
 *   DATABASE_URL='postgresql://.../rwx_route_pool_test?connection_limit=3&pool_timeout=2' node contrib/verify-route-pool-postgres.cjs
 * No network node IO; exact production repository + Prisma and SQL admission.
 * Refuses any other DB name/host; generated rows are synthetic and cleaned.
 */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const Module=require('node:module');
const ts=require('typescript');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const url=new URL(process.env.DATABASE_URL||'');
assert.equal(url.pathname,'/rwx_route_pool_test');
assert.ok(['localhost','127.0.0.1','[::1]','postgres','db'].includes(url.hostname),'disposable fixture host only');
assert.equal(url.searchParams.get('connection_limit'),'3');
assert.equal(url.searchParams.get('pool_timeout'),'2');
assert.equal(fs.existsSync(path.join(root,'src/common/axios/managed-route-repository.ts')),true);
const aliases={'@common/':'src/common/','@modules/':'src/modules/','@libs/':'libs/','@contract/':'libs/contract/'};
const originalResolve=Module._resolveFilename;
Module._resolveFilename=function(request,parent,...rest){
  for(const [prefix,target] of Object.entries(aliases))if(request.startsWith(prefix)){request=path.join(root,target,request.slice(prefix.length));break;}
  return originalResolve.call(this,request,parent,...rest);
};
require.extensions['.ts']=function(mod,filename){
  const out=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,emitDecoratorMetadata:true,esModuleInterop:true},reportDiagnostics:true});
  if(out.diagnostics?.length)throw Error('TypeScript fixture compilation failed');
  mod._compile(out.outputText,filename);
};
require('reflect-metadata');
const {PrismaService}=require(path.join(root,'src/common/database/prisma.service.ts'));
const {ManagedRouteRepository}=require(path.join(root,'src/common/axios/managed-route-repository.ts'));
const {ManagedRouteManager,ManagedBroker,digest}=require(path.join(root,'src/common/axios/managed-route-core.ts'));
const {PlainRecoveryLedger}=require(path.join(root,'src/common/management/plain-recovery-ledger.ts'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const db=new PrismaService();
 const ids=Array.from({length:8},randomUUID);
 const pin='a'.repeat(64), secret='c'.repeat(64), broker=new ManagedBroker(ids[7],pin,'172.18.0.1',36001,secret);
 const manager=new ManagedRouteManager(new ManagedRouteRepository(db),{get:async()=>broker},{probe:async()=> 'verified'});
 const ledger=new PlainRecoveryLedger(db);
 try{
  await db.$connect();
  const [{database}]=await db.$queryRaw`SELECT current_database() AS database`;assert.equal(database,'rwx_route_pool_test');
  await ledger.assertAdmissionReady();
  for(let i=0;i<ids.length;i++)await db.nodes.create({data:{uuid:ids[i],name:'pool-test-'+ids[i],address:'pool-test-'+ids[i]+'.example.net',port:2222}});
  // Reproduce old application exactly: all three transaction slots held, each
  // then attempts global Prisma admission on a fourth unavailable connection.
  let entered=0,unblock;
  const barrier=new Promise(r=>unblock=r);
  const old=ids.slice(0,3).map(id=>manager.routeRequest(id,10000,async()=>{
   if(++entered===3)unblock();await barrier;
   return ledger.admit(id,'read');
  }));
  const prior=await Promise.allSettled(old);
  assert.ok(prior.some(x=>x.status==='rejected'&&(
    x.reason?.code==='P2024'||String(x.reason).includes('Timed out fetching a new connection'))),'expected real old pool P2024');
  console.log('REAL_POSTGRES_OLD_NESTED_POOL_P2024_REPRODUCED');
  // Seven distinct rows and same-row concurrent health requests. A read on
  // two synthetic slow nodes occupies those transaction slots; other nodes
  // complete in the remaining slot. No actual network/auth credentials.
  for(const nodes of [ids.slice(0,7),Array(7).fill(ids[0])]){
   let dispatched=0;
   const result=await Promise.all(nodes.map((id,i)=>manager.routeRequestWithAdmission(id,10000,'read',async route=>{
    assert.equal(route.pin,null);assert.equal(route.proxy,null);assert.equal(route.address,'pool-test-'+id+'.example.net');
    dispatched++;
    await delay(i<2?1500:100);
    return 'ok';
   },()=>assert.fail('unmanaged row denied'))));
   assert.deepEqual(result,Array(7).fill('ok'));assert.equal(dispatched,7);
  }
  console.log('REAL_POSTGRES_POOL3_7_DISTINCT_AND_SAME_ROW_PASS');
  // Optional gate companion: exactly two route transactions may hold
  // connections; a third connection remains available for regular writes.
  if(process.env.RWX_VERIFY_ROUTE_GATE==='1'){
   let active=0,peak=0,started=0,releaseSlow,ready;
   const barrier=new Promise(r=>releaseSlow=r),bothStarted=new Promise(r=>ready=r);
   const calls=ids.slice(0,7).map((id,i)=>manager.routeRequestWithAdmission(id,10000,'read',async route=>{
    active++;peak=Math.max(peak,active);started++;
    if(started===2)ready();
    try{if(i<2)await barrier;else await delay(50);return route.address;}
    finally{active--;}
   },()=>assert.fail('wrong admission')));
   try{
    await bothStarted;await delay(100);
    assert.equal(started,2,'waiting calls must own no route transaction');
    const [{n}]=await db.$queryRaw`SELECT 1::integer AS n`;assert.equal(n,1);
   }finally{releaseSlow();}
   const out=await Promise.all(calls);assert.equal(out.length,7);assert.equal(peak,2);
   console.log('REAL_POSTGRES_POOL3_GATE_TWO_SLOW_SPARE_CONNECTION_PASS');
  }
  // Real managed metadata enrollment on this disposable DB, with exact
  // route identity; no direct/legacy fallback if broker binding is invalid.
  const id=ids[7],address='pool-test-'+id+'.example.net';
  const [{revision}]=await db.$queryRaw`SELECT revision FROM public.rwx_management_lifecycle_revision WHERE node_uuid=${id}::uuid`;
  const [{enrolled}]=await db.$queryRaw`SELECT public.rwx_management_lifecycle_commit(${id}::uuid,${address}::text,${revision}::bigint,NULL::bigint,'enroll',${pin}::text,${digest(broker.marker)}::text,${BigInt(Date.now()+20000)}::bigint) AS enrolled`;
  assert.equal(enrolled,true);
  await manager.routeRequestWithAdmission(id,10000,'read',async route=>{assert.equal(route.pin,pin);assert.equal(route.address,address);assert.equal(route.proxy,null);},()=>assert.fail('managed route denied'));
  const snap=await manager.snapshot(id);
  const proof=await manager.probe(snap,'reverse');
  assert.equal(proof.health,'verified');
  assert.equal(await manager.compareAndSet(snap,'reverse',proof.proof),true);
  await manager.routeRequestWithAdmission(id,10000,'read',async route=>{assert.equal(route.pin,pin);assert.equal(route.proxy,broker.privateUrl());},()=>assert.fail('managed route denied'));
  const missing=new ManagedRouteManager(new ManagedRouteRepository(db),{get:async()=>{throw Error('missing broker');}},{probe:async()=> 'verified'});
  await assert.rejects(missing.routeRequestWithAdmission(id,10000,'read',async()=>assert.fail('invalid route dispatched'),()=>assert.fail('invalid route fell back')));
  console.log('REAL_POSTGRES_PIN_EXACT_REVERSE_AND_MISSING_BROKER_FAIL_CLOSED');
 }finally{
  await db.nodes.deleteMany({where:{uuid:{in:ids}}}).catch(()=>{});
  await db.$disconnect();
 }
})().catch(err=>{console.error('ROUTE_POOL_POSTGRES_TEST_FAILED',err?.code||err?.name,err?.message?.slice(0,180));process.exitCode=1;});
