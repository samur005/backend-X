import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {isPin,isUuid,safeGeneration,validManagedAddress} from './managed-route-core';
import {isolatedScopeValid} from './isolated-scope';
import type {PlainRouteCommit} from '../management/plain-recovery-ledger';
import {digest,type PlainAppliedReceipt} from '../management/plain-vless-recovery';
const ROOT='/run/remnawave-management/plain-commission-attestations';
const operation=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const image=(s:unknown):s is string=>typeof s==='string'&&/^sha256:[0-9a-f]{64}$/.test(s);
const exact=(d:unknown,keys:string[]):d is Record<string,unknown>=>!!d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).sort().join(',')===keys.slice().sort().join(',');
function refuse():never{throw Error('PLAIN_INITIAL_COMMISSIONING_REFUSED');}
export type CommissionSessionApproval=Readonly<{
 nodeUuid:string;operationId:string;scopeDigest:string;planDigest:string;targetIdentity:string;sshHostKey:string;
 backupDigest:string;fenceDigest:string;workerPlanDigest:string;releaseEvidenceDigest:string;imageId:string;mainSha:string;authoritySha:string;expiresMs:number;
}>;
type TargetWitness=Readonly<{containerId:string;imageId:string;mainSha:string;authoritySha:string;scopeDigest:string;serverPin:string;caPin:string;jwtPin:string;pid:number;startTicks:string}>;
type CommissionWitness=Readonly<{version:1;proofId:string;stage:'initial'|'final';nodeUuid:string;operationId:string;scopeDigest:string;planDigest:string;targetIdentity:string;sshHostKey:string;backupDigest:string;fenceDigest:string;workerPlanDigest:string;releaseEvidenceDigest:string;target:TargetWitness;checkedAt:number;receiptDigest:string|null;nodeIncarnation:string|null}>;
const fixed=['nodeUuid','operationId','scopeDigest','planDigest','targetIdentity','sshHostKey','backupDigest','fenceDigest','workerPlanDigest','releaseEvidenceDigest'] as const;
function approvalValid(a:CommissionSessionApproval,now:number){
 return exact(a,[...fixed,'imageId','mainSha','authoritySha','expiresMs'])&&isUuid(a.nodeUuid)&&operation(a.operationId)&&
 [a.scopeDigest,a.planDigest,a.targetIdentity,a.sshHostKey,a.backupDigest,a.fenceDigest,a.workerPlanDigest,a.releaseEvidenceDigest,a.mainSha,a.authoritySha].every(isPin)&&
 image(a.imageId)&&Number.isSafeInteger(a.expiresMs)&&a.expiresMs>now&&a.expiresMs<=now+900000;
}
export async function readCommissionWitness(operationId:string,stage:'initial'|'final'):Promise<unknown>{
 if(process.getuid?.()!==0||!operation(operationId)||!['initial','final'].includes(stage))return refuse();
 for(const path of ['/run','/run/remnawave-management',ROOT]){
  const s=await lstat(path);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0||(path==='/run'?(s.mode&0o022)!==0:(s.mode&0o777)!==0o700))return refuse();
 }
 const f=await open(ROOT+'/'+operationId+'-'+stage+'.json',constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=await f.stat();if(!s.isFile()||s.uid!==0||s.nlink!==1||(s.mode&0o777)!==0o600||s.size<1||s.size>16384)return refuse();
  const b=Buffer.alloc(s.size+1);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}
  const end=await f.stat();if(n!==s.size||end.size!==s.size||end.mtimeMs!==s.mtimeMs||end.ctimeMs!==s.ctimeMs)return refuse();
  return JSON.parse(b.subarray(0,n).toString('utf8'));
 }finally{await f.close();}
}
/** One-use, private root-authorized session. No ordinary caller can provide
 * proof URLs or credentials. Only the independently qualified host
 * coordinator may create the approval and publish fresh worker witnesses.
 * A local root session is a trust boundary, never proof of a release itself. */
export class PlainInitialCommissionSession{
 private readonly approval:CommissionSessionApproval;
 private first:CommissionWitness|null=null;
 private entered=false;private completed=false;
 constructor(a:CommissionSessionApproval,private readonly clock=Date.now){
  if(process.getuid?.()!==0||!approvalValid(a,clock()))return refuse();
  this.approval=Object.freeze({...a});
 }
 private validPlan(p:PlainRouteCommit){
  const a=this.approval,s=p.scope,now=this.clock();
  if(!approvalValid(a,now)||!isolatedScopeValid(s,a.nodeUuid,s.address,2222)||!validManagedAddress(s.address)||s.scopeDigest!==a.scopeDigest||
   p.operationId!==a.operationId||!safeGeneration(p.expectedRevision)||p.expectedRevision==='0'||!['legacy','new'].includes(p.kind)||
   !isPin(p.brokerDigest)||!['direct','reverse'].includes(p.mode)||!Number.isSafeInteger(p.expiresMs)||p.expiresMs<=now||p.expiresMs>a.expiresMs||digest(p)!==a.planDigest)return refuse();
 }
 private validate(raw:unknown,p:PlainRouteCommit,stage:'initial'|'final',receipt?:PlainAppliedReceipt):CommissionWitness{
  this.validPlan(p);const a=this.approval,now=this.clock();
  if(!exact(raw,['version','proofId','stage',...fixed,'target','checkedAt','receiptDigest','nodeIncarnation']))return refuse();
  const w=raw as unknown as CommissionWitness;
  if(w.version!==1||!operation(w.proofId)||w.stage!==stage||fixed.some(k=>w[k]!==a[k])||!Number.isSafeInteger(w.checkedAt)||w.checkedAt>now||now-w.checkedAt>30000)return refuse();
  const t=w.target,s=p.scope;
  if(!exact(t,['containerId','imageId','mainSha','authoritySha','scopeDigest','serverPin','caPin','jwtPin','pid','startTicks'])||
   !isPin(t.containerId)||t.imageId!==a.imageId||t.mainSha!==a.mainSha||t.authoritySha!==a.authoritySha||t.scopeDigest!==a.scopeDigest||
   t.serverPin!==s.serverPin||t.caPin!==s.caPin||t.jwtPin!==s.jwtPin||!Number.isSafeInteger(t.pid)||t.pid<1||!safeGeneration(t.startTicks)||t.startTicks==='0')return refuse();
  if(stage==='initial'){
   if(w.receiptDigest!==null||w.nodeIncarnation!==null)return refuse();
  }else if(!receipt||!this.first||w.proofId===this.first.proofId||w.checkedAt<this.first.checkedAt||digest(w.target)!==digest(this.first.target)||
   receipt.nodeUuid!==a.nodeUuid||receipt.operationId!==a.operationId||w.receiptDigest!==digest(receipt)||w.nodeIncarnation!==receipt.nodeIncarnation)return refuse();
  return w;
 }
 async prepare(p:PlainRouteCommit):Promise<void>{
  if(this.first||this.entered||this.completed)return refuse();
  this.first=this.validate(await readCommissionWitness(p.operationId,'initial'),p,'initial');
 }
 async enter(p:PlainRouteCommit):Promise<void>{
  if(!this.first||this.entered||this.completed)return refuse();
  const again=this.validate(await readCommissionWitness(p.operationId,'initial'),p,'initial');
  if(digest(again)!==digest(this.first))return refuse();
  this.entered=true;
 }
 async finish(p:PlainRouteCommit,r:PlainAppliedReceipt,deadline:number):Promise<number>{
  if(!this.first||!this.entered||this.completed||!Number.isSafeInteger(deadline)||deadline<=this.clock())return refuse();
  // Fresh final witness is supplied only by the independently controlled
  // worker/probe coordinator after target apply; bounded waiting for file
  // arrival is allowed, but a malformed/changed completed file never retries.
  const limit=Math.min(deadline,this.clock()+15000);let raw:unknown;
  for(;;){
   try{raw=await readCommissionWitness(p.operationId,'final');break;}catch(e){
    if((e as NodeJS.ErrnoException).code!=='ENOENT'||this.clock()>=limit)return refuse();
    await new Promise(resolve=>setTimeout(resolve,200));
   }
  }
  const w=this.validate(raw,p,'final',r);
  const expires=Math.min(w.checkedAt+30000,p.expiresMs,deadline,this.approval.expiresMs);
  if(expires<=this.clock())return refuse();
  this.completed=true;return expires;
 }
}
