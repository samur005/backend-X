import assert from 'node:assert/strict';
import test from 'node:test';
import { ManagedRouteManager, ManagedBroker, mode, digest, validManagedAddress,
    publicProxyUrl, NodeRow, RouteStore, ProbeTarget, HealthState, Snapshot } from './managed-route-core';
import { fleetCanEnroll, FleetAttestation, MANAGED_ROUTE_GUARD_VERSION } from './managed-fleet-preflight';
const ID='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',PIN='a'.repeat(64),SECRET='c'.repeat(64);
const BROKER=new ManagedBroker(ID,PIN,'172.18.0.1',36001,SECRET);
const base:NodeRow={nodeUuid:ID,address:'node.example.net',port:2222,disabled:false,
    pin:PIN,generation:0n,valid:true,brokerDigest:digest(BROKER.marker),proxy:null};

class DB implements RouteStore{
    row:NodeRow|null={...base};writes=0;failCas=false;ambiguous=false;locked=false;
    changeAfterCommit:string|null=null;
    beforeCas:()=>void=()=>{};now:()=>number=()=>0;lastExpires:number|null=null;
    async read(id:string){assert.equal(id,ID);return this.row?{...this.row}:null;}
    async withLocked<T>(id:string,_max:number,run:(row:NodeRow|null)=>Promise<T>){
        assert.ok(!this.locked);this.locked=true;
        try{return await run(await this.read(id));}finally{this.locked=false;}
    }
    async cas(exp:Snapshot,old:string|null,next:string|null,expiresMs:number){
        assert.equal(exp.nodeUuid,ID);
        this.lastExpires=expiresMs;this.beforeCas();
        if(this.now()>=expiresMs)return null;
        if(this.failCas||!this.row||this.row.generation!==BigInt(exp.generation!)||
           this.row.proxy!==old||mode(this.row)!==exp.mode)return null;
        this.row.proxy=next;this.row.generation!++;this.writes++;
        if(this.changeAfterCommit!==null){this.row.proxy=this.changeAfterCommit;this.row.generation!++;}
        if(this.ambiguous)throw new Error('transaction result unknown');
        return BigInt(exp.generation!)+1n;
    }
}
function setup(){
    const db=new DB();let now=100000;db.now=()=>now;
    const calls:ProbeTarget[]=[];
    const state:{health:HealthState,broker:ManagedBroker|null}={health:'verified',broker:BROKER};
    const manager=new ManagedRouteManager(db,{
        get:async()=>{if(!state.broker)throw new Error('secret unavailable');return state.broker;},
    },{
        probe:async target=>{assert.ok(db.locked);calls.push(target);return state.health;},
    },()=>now);
    return {db,manager,calls,state,advance:(ms:number)=>now+=ms};
}
test('opaque marker stored/exposed without machine secret',async()=>{
    assert.ok(!BROKER.marker.includes(SECRET));
    assert.ok(!JSON.stringify(BROKER).includes(SECRET));
    assert.equal(publicProxyUrl(BROKER.privateUrl()),BROKER.marker);
    assert.equal(mode({...base,proxy:BROKER.privateUrl()}),'invalid');
    const {db,manager}=setup(),snapshot=(await manager.snapshot(ID))!;
    const p=await manager.probe(snapshot,'reverse');
    assert.equal(p.health,'verified');
    assert.ok(await manager.compareAndSet(snapshot,'reverse',p.proof!));
    assert.equal(db.row!.proxy,BROKER.marker);
    assert.ok(!JSON.stringify((await manager.snapshot(ID))!).includes(SECRET));
    await manager.routeRequest(ID,10000,async route=>{
        assert.equal(route.pin,PIN);
        assert.equal(route.proxy,BROKER.privateUrl());
        assert.ok(db.locked);
    });
});
test('CAS requires fresh one-use authenticated proof, exact snapshot, identity and route',async()=>{
    const {db,manager,advance,state}=setup();
    const snapshot=(await manager.snapshot(ID))!;
    assert.equal(await manager.compareAndSet(snapshot,'reverse',{}),false);
    state.health='identity_error';
    assert.deepEqual(await manager.probe(snapshot,'reverse'),{health:'identity_error'});
    state.health='verified';
    let p=await manager.probe(snapshot,'reverse');
    advance(30001);
    assert.equal(await manager.compareAndSet(snapshot,'reverse',p.proof!),false);
    p=await manager.probe(snapshot,'reverse');
    assert.equal(await manager.compareAndSet({...snapshot,address:'other.example.net'},'reverse',p.proof!),false);
    p=await manager.probe(snapshot,'reverse');
    assert.equal(await manager.compareAndSet(snapshot,'direct',p.proof!),false);
    assert.equal(db.writes,0);
    p=await manager.probe(snapshot,'reverse');
    assert.ok(await manager.compareAndSet(snapshot,'reverse',p.proof!));
    assert.equal(await manager.compareAndSet(snapshot,'reverse',p.proof!),false);
});
test('CAS passes the original deadline; the store can refuse after a lock wait',async()=>{
    const {db,manager,advance}=setup(),snapshot=(await manager.snapshot(ID))!;
    const p=await manager.probe(snapshot,'reverse');assert.equal(p.health,'verified');
    advance(29500);db.beforeCas=()=>advance(1000);
    assert.equal(await manager.compareAndSet(snapshot,'reverse',p.proof!),false);
    assert.equal(db.lastExpires,130000);assert.equal(db.writes,0);
    assert.equal(await manager.compareAndSet(snapshot,'reverse',p.proof!),false);
});
test('reverse probe uses private transport and direct probe bypass allowed only for managed route',async()=>{
    const {db,manager,calls}=setup();
    let snapshot=(await manager.snapshot(ID))!;
    let p=await manager.probe(snapshot,'reverse');
    assert.equal(calls[0].proxy,BROKER.privateUrl());
    assert.ok(await manager.compareAndSet(snapshot,'reverse',p.proof!));
    snapshot=(await manager.snapshot(ID))!;
    p=await manager.probe(snapshot,'direct');
    assert.equal(calls[1].proxy,null);
    assert.ok(await manager.compareAndSet(snapshot,'direct',p.proof!));
    db.row!.proxy='socks5h://manual_user:manual_password@other.example.net:1080';db.row!.generation!++;
    snapshot=(await manager.snapshot(ID))!;
    assert.equal(snapshot.mode,'manual');
    assert.equal((await manager.probe(snapshot,'direct')).health,'unknown');
    assert.equal((await manager.probe(snapshot,'reverse')).health,'unknown');
    assert.equal(calls.length,2);
    await manager.routeRequest(ID,10000,async route=>{
        assert.equal(route.proxy,db.row!.proxy);assert.equal(route.pin,PIN);
    });
});
test('concurrent manual edit prevents CAS; ambiguous commit not reported as false',async()=>{
    const {db,manager}=setup(),snapshot=(await manager.snapshot(ID))!;
    const p=await manager.probe(snapshot,'reverse');
    db.row!.proxy='socks5://other.example.net:1080';db.row!.generation!++;
    assert.equal(await manager.compareAndSet(snapshot,'reverse',p.proof!),false);
    assert.equal(db.writes,0);
    db.row={...base};
    db.ambiguous=true;
    const next=await manager.probe(snapshot,'reverse');
    await assert.rejects(manager.compareAndSet(snapshot,'reverse',next.proof!));
    assert.equal(db.row.proxy,BROKER.marker); // caller must reconcile
});
test('postcommit competing change also reports unknown, no compensating overwrite',async()=>{
    const {db,manager}=setup(),snapshot=(await manager.snapshot(ID))!;
    const p=await manager.probe(snapshot,'reverse');
    db.changeAfterCommit='socks5://manual.example.net:1080';
    await assert.rejects(manager.compareAndSet(snapshot,'reverse',p.proof!));
    assert.equal(db.row!.proxy,db.changeAfterCommit);
    assert.equal(db.writes,1);
});
test('missing broker secret, wrong identity/digest or marker never falls back to legacy',async()=>{
    const {db,manager,state}=setup();
    db.row!.proxy=BROKER.marker;
    state.broker=null;
    const forbidden=async()=>{assert.fail('network dispatched');};
    await assert.rejects(manager.routeRequest(ID,10000,forbidden));
    state.broker=new ManagedBroker(ID,'b'.repeat(64),'172.18.0.1',36001,SECRET);
    await assert.rejects(manager.routeRequest(ID,10000,forbidden));
    state.broker=new ManagedBroker(ID,PIN,'172.18.0.2',36001,SECRET);
    await assert.rejects(manager.routeRequest(ID,10000,forbidden));
    db.row={...base,proxy:BROKER.marker,pin:null,brokerDigest:null,generation:null,valid:null};
    await assert.rejects(manager.routeRequest(ID,10000,forbidden));
    db.row={...base,valid:false};
    await assert.rejects(manager.routeRequest(ID,10000,forbidden));
});
test('old queued data without UUID and removed UUID never dispatch; legacy route still uses fresh row',async()=>{
    const {db,manager}=setup();
    const forbidden=async()=>{assert.fail('network dispatched');};
    await assert.rejects(manager.routeRequest(undefined as unknown as string,10000,forbidden));
    db.row=null;
    await assert.rejects(manager.routeRequest(ID,10000,forbidden));
    db.row={...base,pin:null,brokerDigest:null,generation:null,valid:null,proxy:'socks5://manual.example.net:1080'};
    await manager.routeRequest(ID,10000,async r=>{
        assert.equal(r.pin,null);assert.equal(r.proxy,db.row!.proxy);
    });
});
test('bad managed addresses reject private/loopback/URL literals',()=>{
    for(const a of ['127.0.0.1','10.1.1.1','172.16.0.3','192.168.3.2','169.254.169.254','100.64.0.1','node.local',
        'https://node.example.net','node.example.net/...','[::1]','8.8.8.8\n']) assert.equal(validManagedAddress(a),false);
    assert.ok(validManagedAddress('node.example.net'));assert.ok(validManagedAddress('8.8.8.8'));
});
test('activation requires exact live fleet hashes and guard version, old/missing worker rejected',()=>{
    const image='sha256:'+'1'.repeat(64);
    const entries={api:'sha256:'+'2'.repeat(64),processor:'sha256:'+'3'.repeat(64),scheduler:'sha256:'+'4'.repeat(64)};
    const att:FleetAttestation={expectedImage:image,expectedEntrypoints:entries,expectedCounts:{api:2,processor:1,scheduler:1},
        workers:[{role:'api',processId:'a1'},{role:'api',processId:'a2'},{role:'processor',processId:'p1'},{role:'scheduler',processId:'s1'}].map(w=>({
            role:w.role as keyof typeof entries,processId:w.processId,imageDigest:image,
            entrypointDigest:entries[w.role as keyof typeof entries],guardVersion:MANAGED_ROUTE_GUARD_VERSION,idleAndFrozen:true,
        })),allDbClientsAccounted:true,noStaleQueuePayloads:true,dbSchemaAndCasVerified:true,privateSecretMountVerified:true,collectedAt:1000};
    assert.ok(fleetCanEnroll(att,2000));
    for(const modified of [
        {...att,workers:att.workers.slice(0,-1)},
        {...att,workers:[...att.workers,{...att.workers[0],processId:'old'}]},
        {...att,workers:att.workers.map(w=>w.role==='processor'?{...w,guardVersion:'old'}:w)},
        {...att,workers:att.workers.map(w=>w.role==='api'?{...w,entrypointDigest:entries.processor}:w)},
        {...att,noStaleQueuePayloads:false},{...att,allDbClientsAccounted:false},{...att,privateSecretMountVerified:false},
    ])assert.equal(fleetCanEnroll(modified,2000),false);
    assert.equal(fleetCanEnroll(att,32000),false);
});
