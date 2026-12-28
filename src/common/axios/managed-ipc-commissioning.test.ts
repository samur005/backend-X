import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {approvalValid,parseStartTicks} from './managed-commissioning-proof';
const now=1800000000000,img='sha256:'+'1'.repeat(64),entry='sha256:'+'2'.repeat(64);
function make(){
 const workers=(['api','processor','scheduler'] as const).map(role=>({role,processId:role==='api'?'pid:42:1234':role,imageDigest:img,entrypointDigest:entry,guardVersion:'rwx-managed-route-v1',idleAndFrozen:true}));
 return {version:1,approvalId:'a'.repeat(32),pid:42,startTicks:'1234',offlineBootstrapEnabled:false,fleet:{expectedImage:img,expectedEntrypoints:{api:entry,processor:entry,scheduler:entry},expectedCounts:{api:1,processor:1,scheduler:1},workers,allDbClientsAccounted:true,noStaleQueuePayloads:true,dbSchemaAndCasVerified:true,privateSecretMountVerified:true,collectedAt:now}};
}
test('exact selected process and independent guard evidence required',()=>{
 const a=make();assert.ok(approvalValid(a,42,'1234',now));
 assert.equal(approvalValid(a,43,'1234',now),false);assert.equal(approvalValid(a,42,'1235',now),false);
 assert.equal(approvalValid(a,42,'1234',now+31000),false);
 a.fleet.workers[0].processId='api';assert.equal(approvalValid(a,42,'1234',now),false);
});
test('old workers or unexpected fields fail closed',()=>{
 const a=make();a.fleet.workers[1].guardVersion='old';assert.equal(approvalValid(a,42,'1234',now),false);
 assert.equal(approvalValid({...make(),secret:'unexpected'},42,'1234',now),false);
});
test('parse proc comm with parentheses and whitespace',()=>{
 const fields=Array.from({length:20},(_,i)=>i===19?'1234':'0');assert.equal(parseStartTicks('42 (name ) with spaces) '+fields.join(' ')),'1234');
 assert.throws(()=>parseStartTicks('invalid'));
});
