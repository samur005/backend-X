import test from 'node:test';
import assert from 'node:assert/strict';
import {ManagedRouteManager,NodeRow,RouteStore,digest,ManagedBroker} from './managed-route-core';
import {IsolatedScope,isolatedScopeDigest} from './isolated-scope';
const U='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de',PIN='a'.repeat(64);
const prefix={nodeUuid:U,address:'node.example.net',serverPin:PIN,caPin:'b'.repeat(64),clientPin:'c'.repeat(64),jwtPin:'d'.repeat(64)};
const scope:IsolatedScope={...prefix,scopeDigest:isolatedScopeDigest(prefix)};
const broker=new ManagedBroker(U,PIN,'10.99.0.1',35001,'e'.repeat(64));
function make(){
 const row:NodeRow={nodeUuid:U,address:scope.address,port:2222,disabled:false,proxy:null,pin:null,brokerDigest:null,generation:null,valid:null,isolatedScope:null,legacyTransition:null};
 const store:RouteStore={read:async()=>row,withLocked:async(_u,_m,run)=>run(row),cas:async()=>null};
 return {row,m:new ManagedRouteManager(store,{get:async()=>broker},{probe:async()=>{assert.fail('forbidden probe')}})};
}
test('prepared and rollback-pending states refuse old association and all network commands',async()=>{
 for(const phase of ['prepared','rollback_pending'] as const){const f=make();f.row.legacyTransition=phase;
  await assert.rejects(f.m.routeRequest(U,1000,async()=>assert.fail('network dispatched')));
  const s=await f.m.snapshot(U);assert.equal(s?.mode,'invalid');assert.equal((await f.m.probe(s!,'reverse')).health,'unknown');
 }
});
test('scoped state requires actual managed pin/scope and resolves only intended broker',async()=>{
 const f=make();f.row.legacyTransition='scoped';await assert.rejects(f.m.routeRequest(U,1000,async()=>assert.fail('legacy fallback')));
 f.row.isolatedScope=scope;await assert.rejects(f.m.routeRequest(U,1000,async()=>assert.fail('unmanaged fallback')));
 f.row.pin=PIN;f.row.brokerDigest=digest(broker.marker);f.row.generation=3n;f.row.valid=true;f.row.proxy=broker.marker;
 await f.m.routeRequest(U,1000,async r=>{assert.equal(r.isolatedScope?.scopeDigest,scope.scopeDigest);assert.equal(r.proxy,broker.privateUrl());assert.equal(r.pin,PIN)});
});
test('rolled-back ordinary row restores exact legacy path, inconsistent residual scope refuses',async()=>{
 const f=make();f.row.legacyTransition='rolled_back';
 await f.m.routeRequest(U,1000,async r=>{assert.equal(r.pin,null);assert.equal(r.proxy,null)});
 f.row.isolatedScope=scope;await assert.rejects(f.m.routeRequest(U,1000,async()=>assert.fail('residual scope ignored')));
});
