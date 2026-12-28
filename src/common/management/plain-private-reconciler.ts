import {randomBytes} from 'node:crypto';
import type { StartXrayCommand } from '@remnawave/node-contract';
import {digest,checkReceipt,PlainAppliedReceipt,PlainRecoveryChallenge} from './plain-vless-recovery';
import {PlainRecoveryLedger,PlainClaim,PlainRouteCommit} from './plain-recovery-ledger';
import {PlainProfileGeneration} from './plain-profile-generation';
import {snapshotPlainVless,claimPlainVlessSnapshot} from './plain-vless-profile-snapshot';
import {PlainReceiptCustody} from './plain-receipt-custody';
import {callPlainPrivate,PrivateTransportAuthority} from './plain-private-client';
import {PlainPrivateAction,PlainPrivateResponse} from './plain-private-wire';
import {managedSecretMarker,digest as routeDigest,isUuid,isPin} from '@common/axios/managed-route-core';
import {IsolatedScope,isolatedScopeValid} from '@common/axios/isolated-scope';
type Identity={nodeUuid:string;operationId:string;scopeDigest:string};
type Snapshot={body:StartXrayCommand.Request;challenge:PlainRecoveryChallenge};
// Implemented private, exact scoped transport; caller cannot supply a generic
// proxy/address and may never widen authority. Actual route lock wraps calls.
type Send=(action:PlainPrivateAction,payload:unknown)=>Promise<PlainPrivateResponse>;
export interface PrivateRouteRunner{
 assertClaimReady(identity:Identity,previous:PlainAppliedReceipt):Promise<void>;
 assertInitialReady(plan:PlainRouteCommit):Promise<void>;
 assertInitialApplied(plan:PlainRouteCommit,receipt:PlainAppliedReceipt,deadline:number):Promise<number>;
 withClaim<T>(claim:PlainClaim,deadline:number,run:(authority:PrivateTransportAuthority)=>Promise<T>):Promise<T>;
 withInitial<T>(plan:PlainRouteCommit,deadline:number,run:(authority:PrivateTransportAuthority)=>Promise<T>):Promise<T>;
}
function refuse():never{throw Error('PLAIN_PRIVATE_RECONCILER_REFUSED');}
function current(deadline:number){if(!Number.isSafeInteger(deadline)||Date.now()>=deadline)return refuse();}
function identityOf(p:PlainRouteCommit):Identity{return {nodeUuid:p.scope.nodeUuid,operationId:p.operationId,scopeDigest:p.scope.scopeDigest};}
function authorityBound(a:PrivateTransportAuthority,id:Identity,address:string,pin:string,mode:'direct'|'reverse',brokerDigest:string,deadline:number):PrivateTransportAuthority{
 current(deadline);const s=a.scope;
 if(!isolatedScopeValid(s,id.nodeUuid,address,2222)||s.scopeDigest!==id.scopeDigest||s.serverPin!==pin||a.identity.nodeUuid!==id.nodeUuid||a.identity.operationId!==id.operationId||a.identity.scopeDigest!==id.scopeDigest||!isPin(brokerDigest))return refuse();
 if(mode==='direct' ? a.proxy!==null : typeof a.proxy!=='string'||!managedSecretMarker(a.proxy)||routeDigest(managedSecretMarker(a.proxy)!)!==brokerDigest)return refuse();
 // Shared absolute budget across apply/recheck and eventual final DB ack.
 return {...a,expiresMs:Math.min(a.expiresMs,deadline)};
}
function challengeFromReceipt(r:PlainAppliedReceipt):PlainRecoveryChallenge{return {version:r.version,operationId:r.operationId,nodeUuid:r.nodeUuid,nonce:r.nonce,generation:r.generation,requestDigest:r.requestDigest};}
function observed(r:PlainPrivateResponse):unknown{if(r.status!=='applied'||!r.payload||typeof r.payload!=='object'||Array.isArray(r.payload)||Object.keys(r.payload).join(',')!=='receipt')return refuse();return (r.payload as {receipt:unknown}).receipt;}
export class PlainPrivateReconciler {
 constructor(private readonly ledger:Pick<PlainRecoveryLedger,'reserve'|'commitInitial'|'ack'>,
 private readonly custody:Pick<PlainReceiptCustody,'readHeld'|'begin'|'candidate'|'committed'|'noClaim'>,
 private readonly snapshot:(node:string,operation:string)=>Promise<Snapshot>,
 private readonly claimSnapshot:(node:string,operation:string,claimId:string,deadline:number)=>Promise<(Snapshot&{claim:PlainClaim})|null>,
 private readonly route:PrivateRouteRunner,
 private readonly dataProof:(node:Identity,receipt:PlainAppliedReceipt,deadline:number)=>Promise<boolean>,
 private readonly request:(authority:PrivateTransportAuthority,action:PlainPrivateAction,payload:unknown)=>Promise<PlainPrivateResponse>=callPlainPrivate){}
 static production(ledger:PlainRecoveryLedger,custody:PlainReceiptCustody,generation:PlainProfileGeneration,route:PrivateRouteRunner,dataProof:(node:Identity,receipt:PlainAppliedReceipt,deadline:number)=>Promise<boolean>){return new PlainPrivateReconciler(ledger,custody,(n,o)=>snapshotPlainVless(generation,n,o),(n,o,c,d)=>claimPlainVlessSnapshot(generation,n,o,c,d),route,dataProof);}
 async initial(plan:PlainRouteCommit):Promise<'committed'>{
  const id=identityOf(plan),deadline=Math.min(plan.expiresMs,Date.now()+115000);
  current(deadline);await this.route.assertInitialReady(plan);current(deadline);const {attempt,previous}=await this.custody.begin(id,randomBytes(16).toString('hex'),true);if(previous!==null)return refuse();
  if(!await this.ledger.reserve(plan.scope,plan.operationId,plan.kind,plan.expectedRevision))return refuse();
  const {body,challenge}=await this.snapshot(id.nodeUuid,id.operationId);if(challenge.operationId!==id.operationId||challenge.nodeUuid!==id.nodeUuid)return refuse();
  const proof=await this.route.withInitial(plan,deadline,async auth=>{
   const a=authorityBound(auth,id,plan.scope.address,plan.scope.serverPin,plan.mode,plan.brokerDigest,deadline);
   const receipt=checkReceipt(body,challenge,observed(await this.request(a,'apply',{body,challenge})));current(deadline);
   if(await this.dataProof(id,receipt,deadline)!==true)return refuse();current(deadline);
   const rechecked=checkReceipt(body,challenge,observed(await this.request(a,'recheck',{receipt})));if(digest(receipt)!==digest(rechecked))return refuse();
   const verifiedUntil=await this.route.assertInitialApplied(plan,receipt,deadline);current(verifiedUntil);
   return {receipt,rechecked,verifiedUntil};
  });
  await this.custody.candidate(attempt,proof.receipt);current(deadline);
  // Commit requires fresh expiry <=30s; cannot extend trusted plan approval.
  const finalPlan={...plan,expiresMs:Math.min(plan.expiresMs,deadline,proof.verifiedUntil,Date.now()+30000)};
  if(!await this.ledger.commitInitial(finalPlan,body,challenge,proof.receipt,proof.rechecked))return refuse();
  await this.custody.committed(attempt,proof.receipt);return 'committed';
 }
 async reconcile(id:Identity):Promise<'clean-or-blocked'|'acked'>{
  if(!isUuid(id.nodeUuid)||!isPin(id.scopeDigest)||!/^[a-f0-9]{32}$/.test(id.operationId))return refuse();
  const claimId=randomBytes(16).toString('hex'),deadline=Date.now()+115000;
  const held=await this.custody.readHeld(id);await this.route.assertClaimReady(id,held);current(deadline);
  const {attempt,previous}=await this.custody.begin(id,claimId,false);if(!previous||digest(previous)!==digest(held))return refuse();
  const snapshot=await this.claimSnapshot(id.nodeUuid,id.operationId,claimId,deadline);
  if(!snapshot){await this.custody.noClaim(attempt);return 'clean-or-blocked';}
  const {claim}=snapshot;
  if(claim.claimId!==claimId||claim.nodeUuid!==id.nodeUuid||claim.operationId!==id.operationId||claim.scopeDigest!==id.scopeDigest||claim.previousReceiptDigest!==digest(previous)||claim.appliedGeneration!==previous.generation||claim.nodeIncarnation!==previous.nodeIncarnation)return refuse();
  if(snapshot.challenge.generation!==claim.claimGeneration||snapshot.challenge.nodeUuid!==id.nodeUuid||snapshot.challenge.operationId!==id.operationId)return refuse();
  const {body}=snapshot;const same=claim.claimGeneration===previous.generation;
  // Same-generation dirty signal: do not restart or synthesize new nonce.
  // Verify exact existing receipt vs latest body and fresh target recheck.
  const challenge=same?challengeFromReceipt(previous):snapshot.challenge;if(same)checkReceipt(body,challenge,previous);
  const proof=await this.route.withClaim(claim,deadline,async auth=>{
   const a=authorityBound(auth,id,claim.address,claim.serverPin,claim.mode,claim.brokerDigest,deadline);
   const receipt=same?previous:checkReceipt(body,challenge,observed(await this.request(a,'reconcile',{body,challenge,previousReceipt:previous,claimId})));
   if(receipt.nodeIncarnation!==claim.nodeIncarnation)return refuse();current(deadline);
   if(await this.dataProof(id,receipt,deadline)!==true)return refuse();current(deadline);
   const rechecked=checkReceipt(body,challenge,observed(await this.request(a,'recheck',{receipt})));if(digest(receipt)!==digest(rechecked))return refuse();
   return {receipt,rechecked};
  });
  await this.custody.candidate(attempt,proof.receipt);current(deadline);
  if(!await this.ledger.ack(claim,body,challenge,proof.receipt,proof.rechecked))return refuse();
  await this.custody.committed(attempt,proof.receipt);return 'acked';
 }
}
