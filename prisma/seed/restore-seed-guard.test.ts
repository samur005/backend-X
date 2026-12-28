import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RESTORE_CACHE_GUARD_PATH,configuredCacheDb,parseRestoreCacheSeedGuard,verifyRestoreCacheSeedGuard,seedAttestationKey,restoreMappingKey} from './restore-seed-guard';
const bootId='00000000-0000-0000-0000-000000000000';
const operationToken='a'.repeat(16),nonce='b'.repeat(32);
const now=123456789;
const candidate={version:1,operationToken,nonce,cacheDb:1,spareDb:15,mode:'candidate',bootId,expiresAtMs:now+1000};
const parse=(v:unknown)=>parseRestoreCacheSeedGuard(JSON.stringify(v),1,now,bootId);
test('strict guard, exact db and expiry/boot checks',()=>{
  assert.equal(RESTORE_CACHE_GUARD_PATH,'/run/remnawave-restore-seed/restore-cache-seed.json');
  assert.equal(configuredCacheDb(undefined),1);
  assert.throws(()=>configuredCacheDb('01'));
  assert.deepEqual(parse(candidate),candidate);
  for(const bad of [{...candidate,cacheDb:0},{...candidate,spareDb:1},{...candidate,nonce:nonce+'\n'},
    {...candidate,operationToken:'../bad'},{...candidate,bootId:'1'+bootId.slice(1)},{...candidate,expiresAtMs:now-1},
    {...candidate,expiresAtMs:now+700000},{...candidate,mode:'skip'},{...candidate,extra:true}])
    assert.throws(()=>parse(bad),/invalid or unverified/);
});
function mock(active:string|null,retained:string|null,attested:string|null=nonce){
 let db=1;const calls:string[]=[];
 return {calls,select:async(n:number)=>{calls.push('select:'+n);db=n},get:async(key:string)=>{calls.push('get:'+db+':'+key);
   if(db===1&&key===seedAttestationKey(nonce))return attested;
   if(key===restoreMappingKey(operationToken))return db===1?active:retained;
   throw new Error('unexpected key');
 }};
}
test('candidate/original/unchanged mappings only with exact nonce',async()=>{
 for(const [mode,active,retained] of [['candidate','candidate','original'],['original','original','candidate'],['unchanged',null,null]] as const){
   const redis=mock(active,retained);
   await verifyRestoreCacheSeedGuard(parse({...candidate,mode}),redis);
   assert.deepEqual(redis.calls,['select:1','get:1:'+seedAttestationKey(nonce),'get:1:'+restoreMappingKey(operationToken),'select:15','get:15:'+restoreMappingKey(operationToken),'select:1']);
 }
});
test('missing candidate marker is refused; no flush fallback or spare damage accepted',async()=>{
 for(const redis of [mock(null,'original'),mock('candidate',null),mock('candidate','candidate'),mock('candidate','original',null),mock('candidate','original','wrong')])
    await assert.rejects(verifyRestoreCacheSeedGuard(parse(candidate),redis),/invalid or unverified/);
});
