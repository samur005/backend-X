import assert from 'node:assert/strict';
import test from 'node:test';
import { ManagedRouteRepository } from './managed-route-repository';
import { ManagedRouteManager, ManagedBroker, digest } from './managed-route-core';
import type {NodeRow} from './managed-route-core';
import type {PrismaService} from '../database/prisma.service';
const id='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',pin='a'.repeat(64),secret='c'.repeat(64);
const broker=new ManagedBroker(id,pin,'172.18.0.1',36001,secret);
const plain:NodeRow={nodeUuid:id,address:'node.example.net',port:2222,disabled:false,proxy:null,pin:null,brokerDigest:null,generation:null,valid:null,isolatedScope:null,legacyTransition:null};
const managed:NodeRow={...plain,pin,brokerDigest:digest(broker.marker),generation:0n,valid:true,proxy:broker.marker};
class FakeDb {
    events:string[]=[];active=0;n=0;reads=0;trigger=true;revision=true;row=plain;changeOnRefresh=false;
    async $transaction<T>(run:(tx:unknown)=>Promise<T>):Promise<T>{
        assert.equal(this.active,0,'broad path must start after releasing narrow tx');
        this.active++;const num=++this.n;this.events.push('begin'+num);
        const tx={
            $queryRaw:async(s:TemplateStringsArray)=>{
                assert.equal(this.active,1);
                const q=s.join('?');
                if(q.includes('FOR KEY SHARE')){this.events.push('key-share');return [{uuid:id}];}
                if(q.includes('SELECT uuid FROM public.nodes')&&q.includes('FOR SHARE')){this.events.push('broad-share');return [{uuid:id}];}
                if(q.includes('FROM public.nodes n')&&q.includes('LEFT JOIN')){this.events.push('route-read');this.reads++;if(this.changeOnRefresh&&this.reads>=2)return [managed];return [this.row];}
                if(q.includes('pg_catalog.pg_trigger')){this.events.push('trigger-check');return [{ready:this.trigger}];}
                if(q.includes('rwx_management_lifecycle_revision')){this.events.push('lifecycle-share');return this.revision?[{revision:1n}]:[];}
                if(q.includes('rwx_plain_recovery_admit')){this.events.push('admission');return [{admission:'passthrough'}];}
                throw Error('unexpected query');
            },
            $executeRaw:async(s:TemplateStringsArray)=>{assert.equal(this.active,1);assert.ok(s.join('?').includes('ROW EXCLUSIVE MODE'));this.events.push('table-guard');return 0;}
        };
        try{return await run(tx);}finally{this.active--;this.events.push('end'+num);}
    }
}
const setup=()=>{const db=new FakeDb();const manager=new ManagedRouteManager(new ManagedRouteRepository(db as unknown as PrismaService),{get:async()=>broker},{probe:async()=> 'verified'});return {db,manager};};
test('ordinary unmanaged locks existence and lifecycle, verifies trigger before re-read and same-tx admission/network',async()=>{
    const {db,manager}=setup();
    await manager.routeRequestWithAdmission(id,1000,'read',async route=>{
        assert.equal(db.active,1);assert.equal(route.pin,null);db.events.push('network');
    },()=>assert.fail('wrong admission'));
    assert.deepEqual(db.events,['begin1','key-share','route-read','table-guard','trigger-check','lifecycle-share','route-read','admission','network','end1']);
});
test('route becomes managed after first read; release narrow locks BEFORE broad tx; exact pin preserved',async()=>{
    const {db,manager}=setup();db.changeOnRefresh=true;
    await manager.routeRequestWithAdmission(id,1000,'read',async route=>{
        assert.equal(db.active,1);assert.equal(route.pin,pin);assert.equal(route.proxy,broker.privateUrl());db.events.push('network');
    },()=>assert.fail('wrong admission'));
    assert.deepEqual(db.events,['begin1','key-share','route-read','table-guard','trigger-check','lifecycle-share','route-read','end1','begin2','broad-share','route-read','admission','network','end2']);
});
test('managed row immediately uses broad lock; no unpinned route',async()=>{
    const {db,manager}=setup();db.row=managed;
    await manager.routeRequestWithAdmission(id,1000,'read',async route=>{assert.equal(route.pin,pin);db.events.push('network');},()=>assert.fail('wrong admission'));
    assert.deepEqual(db.events,['begin1','key-share','route-read','end1','begin2','broad-share','route-read','admission','network','end2']);
});
test('missing/disabled trigger or lifecycle revision cannot dispatch or broaden fallback',async()=>{
    for(const missing of ['trigger','revision'] as const){
        const {db,manager}=setup();db[missing]=false;
        await assert.rejects(manager.routeRequestWithAdmission(id,1000,'read',async()=>assert.fail('network dispatched'),()=>assert.fail('wrong fallback')));
        assert.equal(db.n,1);assert.equal(db.events.includes('admission'),false);
    }
});
