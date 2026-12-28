import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {validateScopedCredentials,CredentialDocument} from './isolated-credentials';
import {isolatedScopeDigest,IsolatedScope} from './isolated-scope';
import {ManagedRouteManager,NodeRow,RouteStore,Snapshot,ManagedBroker,digest} from './managed-route-core';
const root=process.env.RWX_SYNTHETIC_ISOLATED_ROOT!;
const read=(n:string):CredentialDocument=>JSON.parse(readFileSync(join(root,n,'backend-credential.json'),'utf8'));
const old=read('old'),fresh=read('new');
const shared={ca:old.caCert,cert:old.clientCert,jwtPublicKey:old.jwtPublicKey};
test('real OpenSSL unique issuer credentials validate, backend never needs signing keys',()=>{
 const c=validateScopedCredentials(fresh,fresh.scope,shared);
 assert.equal(c.mtls.ca,fresh.caCert);assert.equal(c.authorization,'Bearer '+fresh.jwtToken);
 assert.notEqual(c.mtls.ca,old.caCert);assert.notEqual(c.authorization,'Bearer '+old.jwtToken);
});
test('refuse old shared issuer, old JWT, wrong client private key, wrong scope and expired token',()=>{
 for(const bad of [{...fresh,jwtToken:old.jwtToken},{...fresh,clientKey:old.clientKey},{...fresh,caCert:old.caCert},{...fresh,scope:old.scope}]){
  assert.throws(()=>validateScopedCredentials(bad,fresh.scope,shared),/Isolated node credentials unavailable/);
 }
 assert.throws(()=>validateScopedCredentials(old,old.scope,shared));
 assert.throws(()=>validateScopedCredentials(fresh,fresh.scope,shared,Date.now()+7200000));
});
function manager(){
 const row:NodeRow={nodeUuid:fresh.scope.nodeUuid,address:fresh.scope.address,port:2222,disabled:false,proxy:null,pin:null,brokerDigest:null,generation:null,valid:null,isolatedScope:fresh.scope};
 const broker=new ManagedBroker(row.nodeUuid,fresh.scope.serverPin,'10.99.0.1',35001,'a'.repeat(64));
 const store:RouteStore={read:async()=>row,withLocked:async(_u,_m,run)=>run(row),cas:async()=>null};
 const targets:any[]=[];
 const m=new ManagedRouteManager(store,{get:async()=>broker},{probe:async t=>{targets.push(t);return 'verified'}});
 return {m,row,broker,targets};
}
test('isolated row routes direct using explicit scope and SPKI before conventional route enrollment',async()=>{
 const {m,row}=manager();await m.routeRequest(row.nodeUuid,1000,async r=>{
  assert.equal(r.isolatedScope?.scopeDigest,fresh.scope.scopeDigest);assert.equal(r.pin,fresh.scope.serverPin);assert.equal(r.proxy,null);
 });
});
test('isolation refuses disabled, altered address, manual proxy or conflicting managed pin before network',async()=>{
 for(const kind of ['disabled','changed','manual','pin'] as const){
  const {m,row}=manager();if(kind==='disabled')row.disabled=true;if(kind==='changed')row.address='other.example.net';if(kind==='manual')row.proxy='socks5://other.example.net:1080';if(kind==='pin'){row.pin='e'.repeat(64);row.brokerDigest='a'.repeat(64);row.generation=1n;row.valid=true;}
  await assert.rejects(m.routeRequest(row.nodeUuid,1000,async()=>assert.fail('network dispatched')));
 }
});
test('enrolled scoped reverse route and probes retain exact scope',async()=>{
 const {m,row,broker,targets}=manager();row.pin=fresh.scope.serverPin;row.brokerDigest=digest(broker.marker);row.generation=1n;row.valid=true;row.proxy=broker.marker;
 await m.routeRequest(row.nodeUuid,1000,async r=>{assert.equal(r.proxy,broker.privateUrl());assert.equal(r.isolatedScope?.scopeDigest,fresh.scope.scopeDigest)});
 const s=await m.snapshot(row.nodeUuid);assert.ok(s);assert.equal((await m.probe(s,'direct')).health,'verified');assert.equal(targets[0].isolatedScope.scopeDigest,fresh.scope.scopeDigest);
});
