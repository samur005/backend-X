import {constants} from 'node:fs';
import {lstat,open,rename,unlink} from 'node:fs/promises';
import {digest} from './plain-vless-recovery';
import {checkMixedReceipt, MixedRuntimeReceipt, MixedRuntimeChallenge} from './mixed-runtime-receipt';
import {isUuid,isPin,safeGeneration} from '@common/axios/managed-route-core';
const ROOT='/var/lib/remnawave-management/plain-receipts';
const HEX32=/^[a-f0-9]{32}$/;
function refuse():never{throw Error('MIXED_RECEIPT_CUSTODY_REFUSED');}
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
type Identity={nodeUuid:string;operationId:string;scopeDigest:string};
export type MixedCustodyHeld=Identity&{version:2;receipt:MixedRuntimeReceipt};
export type MixedCustodyAttempt=Identity&{version:2;attemptId:string;previousReceiptDigest:string|null};
function validIdentity(i:Identity){return isUuid(i.nodeUuid)&&HEX32.test(i.operationId)&&isPin(i.scopeDigest);}
function held(raw:unknown,id:Identity):MixedCustodyHeld{
 if(!exact(raw,['version','nodeUuid','operationId','scopeDigest','receipt']))return refuse();const h=raw as MixedCustodyHeld,r=h.receipt;
 if(h.version!==2||!validIdentity(h)||h.nodeUuid!==id.nodeUuid||h.operationId!==id.operationId||h.scopeDigest!==id.scopeDigest||
 !exact(r,['version','operationId','nonce','generation','nodeUuid','requestDigest','assetGeneration','tlsDigest','observedTlsDigest','effectiveConfigDigest','usersDigest','coreVersion','nodeVersion','nodeIncarnation','pid','startTicks','servedReads'])||r.version!==2||
 r.nodeUuid!==id.nodeUuid||r.operationId!==id.operationId||!safeGeneration(r.generation)||r.generation==='0'||![r.nonce,r.requestDigest,r.assetGeneration,r.tlsDigest,r.observedTlsDigest,r.effectiveConfigDigest,r.usersDigest,r.nodeIncarnation].every(isPin)||r.observedTlsDigest!==r.tlsDigest||r.coreVersion!=='26.11.9'||typeof r.nodeVersion!=='string'||!Number.isSafeInteger(r.pid)||r.pid<1||!safeGeneration(r.startTicks)||!Number.isSafeInteger(r.servedReads)||r.servedReads<1||r.servedReads>16)return refuse();
 return h;
}
async function root(){if(process.getuid?.()!==0)return refuse();for(const p of ['/var/lib','/var/lib/remnawave-management',ROOT]){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0||(p==='/var/lib'?(s.mode&0o022)!==0:(s.mode&0o777)!==0o700))return refuse();}}
function file(node:string,suffix:string){if(!isUuid(node)||!['held','pending','candidate'].includes(suffix))return refuse();return ROOT+'/'+node+'.'+suffix+'.json';}
async function syncRoot(){const f=await open(ROOT,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await f.sync();}finally{await f.close();}}
async function read(p:string):Promise<unknown|null>{
 await root();let f;try{f=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
 try{const before=await f.stat();if(!before.isFile()||before.uid!==0||before.nlink!==1||(before.mode&0o777)!==0o600||before.size<1||before.size>16384)return refuse();const b=Buffer.alloc(before.size+1);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}const after=await f.stat();if(n!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)return refuse();return JSON.parse(b.subarray(0,n).toString('utf8'));}finally{await f.close();}
}
async function create(p:string,v:unknown){await root();const f=await open(p,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await f.writeFile(JSON.stringify(v));await f.sync();}finally{await f.close();}await syncRoot();}
export class MixedReceiptCustody{
 async readHeld(id:Identity):Promise<MixedRuntimeReceipt>{
  if(!validIdentity(id)||await read(file(id.nodeUuid,'pending'))!==null||await read(file(id.nodeUuid,'candidate'))!==null)return refuse();
  const raw=await read(file(id.nodeUuid,'held'));if(raw===null)return refuse();return held(raw,id).receipt;
 }

 async begin(id:Identity,attemptId:string,initial:boolean):Promise<{attempt:MixedCustodyAttempt;previous:MixedRuntimeReceipt|null}>{
  if(!validIdentity(id)||!HEX32.test(attemptId))return refuse();const old=await read(file(id.nodeUuid,'held'));if(initial?old!==null:old===null)return refuse();const previous=old===null?null:held(old,id).receipt;
  if(await read(file(id.nodeUuid,'candidate'))!==null)return refuse();
  const attempt:MixedCustodyAttempt={...id,version:2,attemptId,previousReceiptDigest:previous===null?null:digest(previous)};
  // Cross-process O_EXCL. Persist pending BEFORE claiming/reserving DB state.
  await create(file(id.nodeUuid,'pending'),attempt);
  const same=await read(file(id.nodeUuid,'held'));if(digest(same)!==digest(old))return refuse();
  return {attempt,previous};
 }
 private async exactPending(a:MixedCustodyAttempt){const v=await read(file(a.nodeUuid,'pending'));if(!v||digest(v)!==digest(a))return refuse();}
 async candidate(a:MixedCustodyAttempt,body:unknown,challenge:MixedRuntimeChallenge,receipt:MixedRuntimeReceipt,currentAssetGeneration:string):Promise<void>{await this.exactPending(a);checkMixedReceipt(body,challenge,receipt,currentAssetGeneration);const h=held({version:2,nodeUuid:a.nodeUuid,operationId:a.operationId,scopeDigest:a.scopeDigest,receipt},a);await create(file(a.nodeUuid,'candidate'),h);}
 async noClaim(a:MixedCustodyAttempt):Promise<void>{await this.exactPending(a);if(await read(file(a.nodeUuid,'candidate'))!==null)return refuse();await unlink(file(a.nodeUuid,'pending'));await syncRoot();}
 async committed(a:MixedCustodyAttempt,body:unknown,challenge:MixedRuntimeChallenge,receipt:MixedRuntimeReceipt,currentAssetGeneration:string):Promise<void>{
  await this.exactPending(a);checkMixedReceipt(body,challenge,receipt,currentAssetGeneration);const h=held(await read(file(a.nodeUuid,'candidate')),a);if(digest(h.receipt)!==digest(receipt))return refuse();
  const old=await read(file(a.nodeUuid,'held'));if((old===null?null:digest(held(old,a).receipt))!==a.previousReceiptDigest)return refuse();
  // DB CAS/ack MUST already have completed. A crash before pending removal
  // intentionally blocks all future attempts, even if held was promoted.
  await rename(file(a.nodeUuid,'candidate'),file(a.nodeUuid,'held'));await syncRoot();await unlink(file(a.nodeUuid,'pending'));await syncRoot();
 }
}
