import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalAdmission,AdmissionClosed,assertRuntimeWriterFenceQualified,admitQueueProducer } from './local-admission';
import { LocalWorker,LocalWorkerDrain } from './local-worker-drain';
const deferred=()=>{let resolve!:()=>void; const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve};};
test('tracks asynchronous producer completion and one-way seal refuses new work',async()=>{
 const gate=new LocalAdmission(),d=deferred();const p=gate.runQueue(async()=>{await d.promise;return 7});
 const release=gate.enter('http');assert.deepEqual(gate.snapshot().pending,{http:1,queueProducer:1});
 gate.seal();assert.equal(gate.localIdle(),false);
 await assert.rejects(gate.runQueue(async()=>{assert.fail('queue side effect');}),AdmissionClosed);
 assert.throws(()=>gate.enter('http'),AdmissionClosed);
 d.resolve();assert.equal(await p,7);assert.equal(gate.localIdle(),false);
 release();release();assert.equal(gate.localIdle(),true);
});
test('sync throw and asynchronous reject release counts without swallowing failure',async()=>{
 const g=new LocalAdmission();await assert.rejects(g.runQueue(()=>{throw Error('sync');}),/sync/);
 await assert.rejects(g.runQueue(async()=>{throw Error('async');}),/async/);
 assert.equal(g.snapshot().pending.queueProducer,0);
});
test('actual stock helper stays open; production qualification always denied',async()=>{
 assert.equal(await admitQueueProducer(async()=>42),42);
 assert.throws(()=>assertRuntimeWriterFenceQualified(),AdmissionClosed);
});
class Worker implements LocalWorker{
 paused=false;running=true;called:boolean[]=[];fail=false;
 constructor(readonly name:string,readonly pending=deferred()){}
 isPaused(){return this.paused} isRunning(){return this.running}
 async pause(v?:boolean){this.called.push(v===true);if(this.fail)throw Error('worker fault');this.paused=true;await this.pending.promise;this.running=false;}
}
test('exact local worker inventory, wait active work, do not drop jobs',async()=>{
 const a=new Worker('A'),b=new Worker('B');assert.throws(()=>new LocalWorkerDrain([a,b],['A','C']));
 assert.throws(()=>new LocalWorkerDrain([a,a],['A','B']));
 const d=new LocalWorkerDrain([a,b],['A','B']); const p=d.drain();assert.equal(d.localDrained(),false);
 a.pending.resolve();b.pending.resolve();await p;assert.equal(d.localDrained(),true);
 assert.deepEqual(a.called,[false]);assert.deepEqual(b.called,[false]);
 b.running=true;assert.equal(d.localDrained(),false);
});
test('preexisting paused worker refuses without touching other worker',async()=>{
 const a=new Worker('A'),b=new Worker('B');a.paused=true;
 const d=new LocalWorkerDrain([a,b],['A','B']);await assert.rejects(d.drain());assert.equal(b.called.length,0);
});
test('failed or timed-out drain never certifies or retries itself',async()=>{
 const a=new Worker('A'),b=new Worker('B');a.fail=true;b.pending.resolve();
 const d=new LocalWorkerDrain([a,b],['A','B']);await assert.rejects(d.drain());assert.equal(d.localDrained(),false);await assert.rejects(d.drain());
 const c=new Worker('C'),q=new LocalWorkerDrain([c],['C']);await assert.rejects(q.drain(10));c.pending.resolve();await Promise.resolve();assert.equal(q.localDrained(),false);
});
