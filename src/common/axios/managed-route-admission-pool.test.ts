import assert from 'node:assert/strict';
import test from 'node:test';
import {ManagedRouteManager, ManagedBroker, digest} from './managed-route-core';
import type {NodeRow, RouteStore, Snapshot, LockedAdmission, RouteAdmission} from './managed-route-core';

const ID='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de';
const PIN='a'.repeat(64), SECRET='c'.repeat(64);
const BROKER=new ManagedBroker(ID,PIN,'172.18.0.1',36001,SECRET);
const unmanaged:NodeRow={nodeUuid:ID,address:'node.example.net',port:2222,disabled:false,
    pin:null,brokerDigest:null,generation:null,valid:null,proxy:null};

class Pool {
    active=0; peak=0; requests=0; timedOut=0;
    private waiters: Array<()=>void>=[];
    constructor(readonly limit:number){}
    async acquire(ms=100):Promise<()=>void>{
        this.requests++;
        if(this.active>=this.limit){
            await new Promise<void>((resolve,reject)=>{
                const ready=()=>{clearTimeout(timer);resolve();};
                this.waiters.push(ready);
                const timer=setTimeout(()=>{this.waiters=this.waiters.filter(x=>x!==ready);this.timedOut++;reject(new Error('P2024 pool acquisition timeout'));},ms);
            });
        }
        this.active++;this.peak=Math.max(this.peak,this.active);
        return ()=>{this.active--;this.waiters.shift()?.();};
    }
}
class DB implements RouteStore{
    row:NodeRow|null={...unmanaged};
    outcome:RouteAdmission='passthrough';
    provide=true;admissions=0;
    constructor(readonly pool:Pool){}
    async read(){return this.row;}
    async withLocked<T>(_id:string,_timeout:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>):Promise<T>{
        const release=await this.pool.acquire(1000);
        let locked=true;
        const admit:LockedAdmission=async()=>{assert.equal(locked,true);this.admissions++;return this.outcome;};
        try{return await run(this.row,this.provide?admit:undefined);}finally{locked=false;release();}
    }
    async withOrdinaryLocked<T>(id:string,timeout:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>){return this.withLocked(id,timeout,run);}
    async cas(_s:Snapshot,_o:string|null,_n:string|null){return null;}
}
const setup=(pool=new Pool(2))=>{
    const db=new DB(pool);
    const manager=new ManagedRouteManager(db,{get:async()=>BROKER},{probe:async()=> 'verified'});
    return {db,manager,pool};
};
test('old nested global pool acquire reproduces P2024 while route transactions occupy all slots',async()=>{
    const {manager,pool}=setup();
    let entered=0;let releaseBarrier!:()=>void;
    const barrier=new Promise<void>(r=>releaseBarrier=r);
    const oldRequest=()=>manager.routeRequest(ID,10000,async()=>{
        if(++entered===2)releaseBarrier();
        await barrier;
        const release=await pool.acquire(30);release();
    });
    const results=await Promise.allSettled([oldRequest(),oldRequest()]);
    assert.equal(pool.peak,2);assert.ok(pool.timedOut>=1);
    assert.ok(results.some(x=>x.status==='rejected'&&String(x.reason).includes('P2024')));
});
test('new bound admission uses exactly one connection each with 7 startup requests and pool size 2',async()=>{
    const {db,manager,pool}=setup();
    const results=await Promise.all(Array.from({length:7},()=>manager.routeRequestWithAdmission(ID,10000,'read',async route=>{
        assert.equal(route.pin,null);assert.equal(route.proxy,null);
        await new Promise(r=>setTimeout(r,5));return 'ok';
    },()=>assert.fail('wrong admission'))));
    assert.deepEqual(results,Array(7).fill('ok'));
    assert.equal(pool.requests,7);assert.equal(db.admissions,7);assert.equal(pool.peak,2);assert.equal(pool.timedOut,0);
});
test('invalid enrolled route/missing admission/rejected states never dispatch; exact pinned route unchanged',async()=>{
    const {db,manager}=setup();let dispatched=0;
    const run=async()=>{dispatched++;return 'sent';};
    const request=()=>manager.routeRequestWithAdmission(ID,10000,'desire',run,x=>x);
    db.row={...unmanaged,valid:false,generation:0n,pin:PIN,brokerDigest:digest(BROKER.marker)};
    await assert.rejects(request());assert.equal(db.admissions,0);
    db.row={...unmanaged};db.provide=false;await assert.rejects(request());assert.equal(db.admissions,0);
    db.provide=true;
    for(const outcome of ['queued','blocked'] as const){db.outcome=outcome;assert.equal(await request(),outcome);}
    db.outcome='unknown' as RouteAdmission;await assert.rejects(request());assert.equal(dispatched,0);
    db.row={...unmanaged,pin:PIN,brokerDigest:digest(BROKER.marker),generation:0n,valid:true,proxy:BROKER.marker};db.outcome='passthrough';
    await manager.routeRequestWithAdmission(ID,10000,'read',async route=>{
        assert.equal(route.pin,PIN);assert.equal(route.proxy,BROKER.privateUrl());assert.equal(route.address,unmanaged.address);dispatched++;
    },()=>assert.fail('unexpected denial'));
    assert.equal(dispatched,1);
});
