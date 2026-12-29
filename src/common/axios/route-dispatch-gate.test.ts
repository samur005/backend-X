import assert from 'node:assert/strict';
import test from 'node:test';
import { RouteDispatchGate, RouteDispatchBusy } from './route-dispatch-gate';
import { ManagedRouteManager } from './managed-route-core';
import type {NodeRow, RouteStore, Snapshot, LockedAdmission} from './managed-route-core';
const delay=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
const id='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de';
const row:NodeRow={nodeUuid:id,address:'node.example.net',port:2222,disabled:false,proxy:null,pin:null,brokerDigest:null,generation:null,valid:null};
test('FIFO cap, permit handoff and release on thrown callback',async()=>{
    const gate=new RouteDispatchGate(2,8,1000);let active=0,peak=0;
    const starts:number[]=[];
    const result=await Promise.allSettled(Array.from({length:7},(_,i)=>gate.run(async()=>{
        starts.push(i);active++;peak=Math.max(peak,active);
        try{await delay(i<2?25:1);if(i===2)throw new Error('network failure');return i;}
        finally{active--;}
    })));
    assert.deepEqual(starts,[0,1,2,3,4,5,6]);assert.equal(peak,2);assert.equal(result[2].status,'rejected');
    assert.equal(await gate.run(async()=> 'still usable'),'still usable');
});
test('bounded queue, wait timeout removal, double-release cannot leak permits',async()=>{
    const gate=new RouteDispatchGate(1,1,20);
    const release=await gate.acquire();
    const waiting=gate.acquire();
    await assert.rejects(gate.acquire(),RouteDispatchBusy);
    await assert.rejects(waiting,RouteDispatchBusy);
    const next=gate.acquire();
    release();release();
    const second=await next;
    const blocked=gate.acquire();
    await assert.rejects(gate.acquire(),RouteDispatchBusy);
    second();(await blocked)();
    assert.equal(await gate.run(async()=>42),42);
});
class DB implements RouteStore{
    active=0;peak=0;acquired=0;
    current={...row};
    async read(){return this.current;}
    async withLocked<T>(_id:string,_timeout:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>){
        this.acquired++;this.active++;this.peak=Math.max(this.peak,this.active);
        try{return await run(this.current,async()=> 'passthrough');}finally{this.active--;}
    }
    async withOrdinaryLocked<T>(id:string,timeout:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>){return this.withLocked(id,timeout,run);}
    async cas(_s:Snapshot,_o:string|null,_n:string|null){return null;}
}
test('7 health calls with 2 slow endpoints wait outside tx, fresh route resolution and spare third pool slot',async()=>{
    const db=new DB();const gate=new RouteDispatchGate(2,16,1000);
    const manager=new ManagedRouteManager(db,{get:async()=>{throw new Error('unexpected broker');}},{probe:async()=> 'verified'},Date.now,gate);
    let releaseSlow!:()=>void;
    const slow=new Promise<void>(r=>releaseSlow=r);
    const calls=Array.from({length:7},(_,i)=>manager.routeRequestWithAdmission(id,10000,'read',async route=>{
        if(i<2){assert.equal(route.address,row.address);await slow;}else assert.equal(route.address,'updated.example.net');
        return i;
    },()=>assert.fail('wrong admission')));
    await delay(5);assert.equal(db.acquired,2);assert.equal(db.active,2);
    // Third pool slot remains free; route state isn't captured by waiters.
    db.current={...row,address:'updated.example.net'};
    releaseSlow();assert.deepEqual(await Promise.all(calls),[0,1,2,3,4,5,6]);assert.equal(db.peak,2);assert.equal(db.acquired,7);
});
