/* Disposable PostgreSQL18 fixture; exact production Prisma repository,
 * manager, gated dispatch and migrated SQL. Never point at a live DB.
 * DATABASE_URL must be .../rwx_route_pool_test?connection_limit=3&pool_timeout=2.
 * Run from backend checkout after npm ci, prisma generate and migrate deploy.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module');
const ts=require('typescript');
const {randomUUID}=require('node:crypto');
const root=path.resolve(__dirname,'..'),url=new URL(process.env.DATABASE_URL||'');
assert.equal(url.pathname,'/rwx_route_pool_test');
assert.ok(['localhost','127.0.0.1','[::1]','postgres','db'].includes(url.hostname),'disposable fixture host only');
assert.equal(url.searchParams.get('connection_limit'),'3');assert.equal(url.searchParams.get('pool_timeout'),'2');
const aliases={'@common/':'src/common/','@modules/':'src/modules/','@libs/':'libs/','@contract/':'libs/contract/'};
const originalResolve=Module._resolveFilename;
Module._resolveFilename=function(request,parent,...rest){for(const [prefix,target] of Object.entries(aliases))if(request.startsWith(prefix)){request=path.join(root,target,request.slice(prefix.length));break;}return originalResolve.call(this,request,parent,...rest);};
require.extensions['.ts']=function(mod,filename){const out=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,emitDecoratorMetadata:true,esModuleInterop:true},reportDiagnostics:true});if(out.diagnostics?.length)throw Error('fixture transpilation failed');mod._compile(out.outputText,filename);};
require('reflect-metadata');
const {PrismaClient}=require('@prisma/client');
const {PrismaService}=require(path.join(root,'src/common/database/prisma.service.ts'));
const {ManagedRouteRepository}=require(path.join(root,'src/common/axios/managed-route-repository.ts'));
const {ManagedRouteManager,ManagedBroker,digest}=require(path.join(root,'src/common/axios/managed-route-core.ts'));
const {PlainRecoveryLedger}=require(path.join(root,'src/common/management/plain-recovery-ledger.ts'));
const {BulkUpdateUserUsedTrafficBuilder}=require(path.join(root,'src/modules/users/builders/bulk-update-user-used-traffic/bulk-update-user-used-traffic.builder.ts'));
const {BulkUpsertHistoryEntryBuilder}=require(path.join(root,'src/modules/nodes-user-usage-history/builders/bulk-upsert-history-entry/bulk-upsert-history-entry.builder.ts'));
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function barrier(){let release;const done=new Promise(r=>release=r);return {done,release};}
function failureCode(e){return e?.code==='P2024'||String(e).includes('Timed out fetching a new connection');}
(async()=>{
  const db=new PrismaService();
  const observerUrl=new URL(url);observerUrl.searchParams.set('connection_limit','1');observerUrl.searchParams.set('pool_timeout','5');
  const observer=new PrismaClient({datasourceUrl:observerUrl.toString()});
  const ids=Array.from({length:9},()=>randomUUID()),pin='a'.repeat(64),secret='c'.repeat(64);
  const broker=new ManagedBroker(ids[7],pin,'172.18.0.1',36001,secret);
  const manager=new ManagedRouteManager(new ManagedRouteRepository(db),{get:async()=>broker},{probe:async()=> 'verified'});
  const ledger=new PlainRecoveryLedger(db);
  let syntheticUser;
  const addresses=new Map(ids.map(id=>[id,'route-lock-'+id+'.example.net']));
  const blocked=async(match)=>{
    for(let i=0;i<30;i++){
      const rows=await observer.$queryRaw`SELECT query,wait_event_type FROM pg_catalog.pg_stat_activity WHERE datname=current_database() AND cardinality(pg_catalog.pg_blocking_pids(pid))>0`;
      if(rows.some(x=>x.wait_event_type==='Lock'&&match(x.query)))return true;
      await delay(50);
    }
    return false;
  };
  const request=(id,work)=>manager.routeRequestWithAdmission(id,20000,'read',work,()=>assert.fail('unexpected admission denial'));
  const checkPlain=(id,route)=>{assert.equal(route.pin,null);assert.equal(route.proxy,null);assert.equal(route.address,addresses.get(id));};
  const guardedBlock=async(id,mutation,match)=>{
    const held=barrier(),started=barrier();
    const req=request(id,async route=>{checkPlain(id,route);started.release();await held.done;return route.address;});
    await started.done;
    let complete=false;
    const write=mutation().then(v=>{complete=true;return v;});
    try{
      assert.equal(await blocked(match),true,'route-affecting mutation failed to block');
      assert.equal(complete,false,'mutation committed before route release');
    }finally{held.release();}
    await req;return await write;
  };
  try{
    await db.$connect();await observer.$connect();
    const [{database}]=await db.$queryRaw`SELECT current_database() AS database`;assert.equal(database,'rwx_route_pool_test');
    await ledger.assertAdmissionReady();
    for(const id of ids)await db.nodes.create({data:{uuid:id,name:'route-lock-'+id,address:addresses.get(id),port:2222}});
    syntheticUser=await db.users.create({data:{shortUuid:randomUUID().replaceAll('-','').slice(0,12),username:'fixture-'+randomUUID(),expireAt:new Date(Date.now()+3600000),trojanPassword:'fixture-only',vlessUuid:randomUUID(),ssPassword:'fixture-only'}});
    await db.userTraffic.upsert({where:{id:syntheticUser.id},create:{id:syntheticUser.id},update:{}});
    // Reproduce RC5 broad node locks: two route tx occupy two slots; same-node
    // counter write waits on row lock, third-slot query gets P2024.
    const oldHeld=barrier(),oldStarted=barrier();let nOld=0;
    const oldRequests=ids.slice(0,2).map(id=>manager.routeRequest(id,20000,async route=>{
      checkPlain(id,route);if(++nOld===2)oldStarted.release();await oldHeld.done;
    }));
    await oldStarted.done;
    let oldWriteDone=false;
    const oldWrite=db.nodes.update({where:{uuid:ids[0]},data:{trafficUsedBytes:{increment:1n}}}).then(()=>{oldWriteDone=true;});
    try{
      assert.equal(await blocked(q=>/UPDATE/i.test(q)&&/nodes/i.test(q)),true,'old broad lock did not block counter update');
      assert.equal(oldWriteDone,false);
      await assert.rejects(db.$queryRaw`SELECT 1`,failureCode);
      console.log('REAL_POSTGRES_OLD_BROAD_LOCK_COUNTER_WRITE_P2024_REPRODUCED');
    }finally{oldHeld.release();}
    await Promise.all([...oldRequests,oldWrite]);

    // Production narrow path. Seven calls and two 15-second offline-like
    // endpoints; five wait outside SQL. During both held tx, use the third
    // connection to update BOTH held nodes and ordinary subscriber traffic
    // history/counters, repeatedly. No P2024 and no route snapshot mutation.
    const slowStarted=barrier();let started=0,active=0,peak=0,slowFinished=0;
    const calls=ids.slice(0,7).map((id,i)=>request(id,async route=>{
      checkPlain(id,route);started++;active++;peak=Math.max(peak,active);
      if(started===2)slowStarted.release();
      try{if(i<2){await delay(15000);slowFinished++;}else await delay(100);return 'ok';}finally{active--;}
    }));
    await slowStarted.done;await delay(100);assert.equal(started,2);
    const startedWrites=Date.now();
    const nodes=await db.nodes.findMany({where:{uuid:{in:ids.slice(0,2)}},select:{id:true,uuid:true}});
    assert.equal(nodes.length,2);
    for(let n=0;n<5;n++){
      for(const node of nodes){
        // Exact production IncrementUsedTraffic write, plus ordinary status update.
        await db.nodes.update({where:{uuid:node.uuid},data:{trafficUsedBytes:{increment:10n},isConnecting:false,lastStatusMessage:'fixture status'}});
      }
      // Exact production builders: includes user_traffic FK to last connected
      // node and history FK to nodes.id, as in the actual P2024 call sites.
      await db.$executeRaw(new BulkUpsertHistoryEntryBuilder(nodes.map(node=>({nodeId:node.id,userId:syntheticUser.id,totalBytes:2n}))).query);
      await db.$queryRaw(new BulkUpdateUserUsedTrafficBuilder([{u:String(syntheticUser.id),b:'5',n:nodes[0].uuid}]).query);
    }
    const writesMs=Date.now()-startedWrites;
    assert.equal(slowFinished,0,'ordinary writes waited for offline network completion');
    assert.ok(writesMs<10000,'ordinary writes unexpectedly slow');
    assert.equal(started,2,'queued requests acquired route tx early');
    const [{n}]=await db.$queryRaw`SELECT 1::integer AS n`;assert.equal(n,1);
    assert.deepEqual(await Promise.all(calls),Array(7).fill('ok'));assert.equal(peak,2);
    const usage=await db.userTraffic.findUnique({where:{id:syntheticUser.id}});assert.equal(usage.usedTrafficBytes,25n);
    const history=await db.nodesUserUsageHistory.findMany({where:{userId:syntheticUser.id}});assert.equal(history.length,2);assert.ok(history.every(x=>x.totalBytes===10n));
    console.log('REAL_POSTGRES_POOL3_7_HEALTH_2_OFFLINE_15S_UNRELATED_WRITES_PASS',writesMs);

    // Non-key route-field update is blocked by lifecycle revision lock.
    // Unique address/explicit enrollment/delete additionally conflict KEY SHARE.
    const routeId=ids[6],nodeUpdate=data=>()=>db.nodes.update({where:{uuid:routeId},data});
    for(const [data,restore] of [[{port:2223},{port:2222}],[{proxyUrl:'socks5://fixture.example.net:1080'},{proxyUrl:null}],[{isDisabled:true},{isDisabled:false}]]){
      await guardedBlock(routeId,nodeUpdate(data),q=>/UPDATE/i.test(q)&&/nodes/i.test(q));
      await db.nodes.update({where:{uuid:routeId},data:restore});
    }
    const changed='changed-'+routeId+'.example.net';
    await guardedBlock(routeId,nodeUpdate({address:changed}),q=>/UPDATE/i.test(q)&&/nodes/i.test(q));addresses.set(routeId,changed);
    await request(routeId,async route=>checkPlain(routeId,route));
    console.log('REAL_POSTGRES_ROUTE_FIELDS_CANNOT_COMMIT_DURING_DIRECT_DISPATCH_PASS');
    const id=ids[7],address=addresses.get(id);
    const [{revision}]=await db.$queryRaw`SELECT revision FROM public.rwx_management_lifecycle_revision WHERE node_uuid=${id}::uuid`;
    const enrolled=await guardedBlock(id,()=>db.$queryRaw`SELECT public.rwx_management_lifecycle_commit(${id}::uuid,${address}::text,${revision}::bigint,NULL::bigint,'enroll',${pin}::text,${digest(broker.marker)}::text,${BigInt(Date.now()+20000)}::bigint) AS enrolled`,q=>q.includes('rwx_management_lifecycle_commit'));
    assert.equal(enrolled[0].enrolled,true);
    await request(id,async route=>{assert.equal(route.pin,pin);assert.equal(route.address,address);assert.equal(route.proxy,null);});
    const snapshot=await manager.snapshot(id),proof=await manager.probe(snapshot,'reverse');
    assert.equal(proof.health,'verified');assert.equal(await manager.compareAndSet(snapshot,'reverse',proof.proof),true);
    await request(id,async route=>{assert.equal(route.pin,pin);assert.equal(route.proxy,broker.privateUrl());});
    const missing=new ManagedRouteManager(new ManagedRouteRepository(db),{get:async()=>{throw Error('missing broker');}},{probe:async()=> 'verified'});
    await assert.rejects(missing.routeRequestWithAdmission(id,10000,'read',async()=>assert.fail('missing broker dispatched'),()=>assert.fail('missing broker fallback')));
    console.log('REAL_POSTGRES_ENROLLMENT_SERIALIZED_MANAGED_PIN_FAIL_CLOSED_PASS');
    // Trigger disable must wait for table ROW EXCLUSIVE; then guarded path
    // refuses all network use while trigger is disabled. Disposable DB only.
    const ddlId=ids[5];
    try{
      await guardedBlock(ddlId,()=>db.$executeRaw`ALTER TABLE public.nodes DISABLE TRIGGER rwx_management_lifecycle_change`,q=>/ALTER TABLE/i.test(q));
      await assert.rejects(request(ddlId,async()=>assert.fail('disabled trigger dispatched')));
    }finally{await db.$executeRaw`ALTER TABLE public.nodes ENABLE TRIGGER rwx_management_lifecycle_change`;}
    const missingRevId=ids[4];
    const [{revision:rev}]=await db.$queryRaw`SELECT revision FROM public.rwx_management_lifecycle_revision WHERE node_uuid=${missingRevId}::uuid`;
    try{
      await db.$executeRaw`DELETE FROM public.rwx_management_lifecycle_revision WHERE node_uuid=${missingRevId}::uuid`;
      await assert.rejects(request(missingRevId,async()=>assert.fail('missing revision dispatched')));
    }finally{await db.$executeRaw`INSERT INTO public.rwx_management_lifecycle_revision(node_uuid,revision) VALUES(${missingRevId}::uuid,${rev}::bigint)`;}
    await guardedBlock(ids[8],()=>db.nodes.delete({where:{uuid:ids[8]}}),q=>/DELETE/i.test(q)&&/nodes/i.test(q));
    await assert.rejects(request(ids[8],async()=>assert.fail('deleted node dispatched')));
    console.log('REAL_POSTGRES_TRIGGER_AND_REVISION_FAIL_CLOSED_DELETE_GUARD_PASS');
  }finally{
    if(syntheticUser)await db.users.deleteMany({where:{id:syntheticUser.id}}).catch(()=>{});
    await db.nodes.deleteMany({where:{uuid:{in:ids}}}).catch(()=>{});
    await db.$disconnect();await observer.$disconnect();
  }
})().catch(err=>{console.error('ROUTE_LOCK_POSTGRES_TEST_FAILED',err?.code||err?.name,String(err?.message||'').replace(/postgres(?:ql)?:\/\/[^\s]+/g,'postgresql://<redacted>').slice(0,220));process.exitCode=1;});
