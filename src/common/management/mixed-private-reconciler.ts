import {randomBytes} from 'node:crypto';
import type {MixedIsolatedScope} from '@common/axios/mixed-isolated-scope';
import {mixedIsolatedScopeValid} from '@common/axios/mixed-isolated-scope';
import type {MixedPrivateRouteRunner,MixedRoutePlan} from '@common/axios/mixed-private-route-runner';
import {MixedRecoveryLedger,type MixedClaimSnapshot} from './mixed-recovery-ledger';
import {MixedReceiptCustody} from './mixed-receipt-custody';
import {callMixedPrivate} from './mixed-private-client';
import type {MixedPrivateResponse} from './mixed-private-wire';
import {checkMixedReceipt,type MixedRuntimeReceipt} from './mixed-runtime-receipt';
import {digest} from './plain-vless-recovery';
function refuse():never{throw Error('MIXED_PRIVATE_RECONCILER_REFUSED');}
function current(d:number){if(!Number.isSafeInteger(d)||Date.now()>=d)return refuse();}
function observed(response:MixedPrivateResponse):unknown{
 if(response.status!=='applied'||!response.payload||typeof response.payload!=='object'||Array.isArray(response.payload)||Object.keys(response.payload).join(',')!=='receipt')return refuse();
 return (response.payload as {receipt:unknown}).receipt;
}
export interface MixedInitialPlan extends MixedRoutePlan {scope:MixedIsolatedScope;operationId:string;expectedRevision:string;expiresMs:number}
/** Private orchestration only. A production factory must require the actual
 * fleet writer fence and root commissioning authority before construction. */
export class MixedPrivateReconciler {
 constructor(private readonly ledger:MixedRecoveryLedger,private readonly custody:MixedReceiptCustody,private readonly route:MixedPrivateRouteRunner,
 private readonly dataProof:(scope:MixedIsolatedScope,snapshot:MixedClaimSnapshot,receipt:MixedRuntimeReceipt,deadline:number)=>Promise<boolean>){}
 private async execute(scope:MixedIsolatedScope,snapshot:MixedClaimSnapshot,prior:MixedRuntimeReceipt|null,initial:MixedRoutePlan|null,deadline:number):Promise<MixedRuntimeReceipt>{
  const {claim,body,challenge}=snapshot;current(deadline);
  return this.route.withClaim(scope,snapshot,initial,deadline,async a=>{
   const status=await callMixedPrivate(a,'status',{});
   if(prior?status.status!=='applied'||digest(observed(status))!==digest(prior):status.status!=='not_started')return refuse();
   const response=await callMixedPrivate(a,prior?'reconcile':'apply',prior?{body,challenge,previousReceipt:prior,claimId:claim.claimId}:{body,challenge});
   const receipt=checkMixedReceipt(body,challenge,observed(response),claim.assetGeneration);current(deadline);
   if(prior&&receipt.nodeIncarnation!==prior.nodeIncarnation)return refuse();
   if(await this.dataProof(scope,snapshot,receipt,deadline)!==true)return refuse();current(deadline);
   const fresh=checkMixedReceipt(body,challenge,observed(await callMixedPrivate(a,'recheck',{receipt})),claim.assetGeneration);
   if(digest(fresh)!==digest(receipt))return refuse();current(deadline);return receipt;
  });
 }
 async initial(plan:MixedInitialPlan):Promise<MixedRuntimeReceipt>{
  const {scope,operationId,expectedRevision}=plan,deadline=Math.min(plan.expiresMs,Date.now()+115000);current(deadline);
  if(!mixedIsolatedScopeValid(scope,scope.nodeUuid,scope.address,2222))return refuse();
  const id={nodeUuid:scope.nodeUuid,operationId,scopeDigest:scope.scopeDigest},claimId=randomBytes(16).toString('hex');
  const {attempt,previous}=await this.custody.begin(id,claimId,true);if(previous!==null)return refuse();
  if(!await this.ledger.reserve(scope,operationId,expectedRevision))return refuse();
  const s=await this.ledger.claim(scope,operationId,claimId,null,deadline);if(!s||s.claim.route.mode!=='initial')return refuse();
  const receipt=await this.execute(scope,s,null,plan,deadline),asset=s.claim.assetGeneration;
  await this.custody.candidate(attempt,s.body,s.challenge,receipt,asset);current(deadline);
  if(!await this.ledger.acknowledge(s,receipt))return refuse();
  await this.custody.committed(attempt,s.body,s.challenge,receipt,asset);current(deadline);
  // One late transactional route CAS, independently recaptures source and
  // verifies the same signed runtime receipt. No lease release here.
  if(!await this.ledger.activate(scope,s,receipt,{mode:plan.mode,marker:plan.marker,brokerDigest:plan.brokerDigest,deadline:Math.min(deadline,Date.now()+30000)}))return refuse();
  return receipt;
 }
 async reconcile(scope:MixedIsolatedScope,operationId:string):Promise<MixedRuntimeReceipt|null>{
  if(!mixedIsolatedScopeValid(scope,scope.nodeUuid,scope.address,2222))return refuse();
  const id={nodeUuid:scope.nodeUuid,operationId,scopeDigest:scope.scopeDigest},claimId=randomBytes(16).toString('hex'),deadline=Date.now()+115000;
  const previous=await this.custody.readHeld(id),{attempt,previous:exact}=await this.custody.begin(id,claimId,false);
  if(!exact||digest(exact)!==digest(previous))return refuse();
  const s=await this.ledger.claim(scope,operationId,claimId,digest(previous),deadline);
  if(!s){await this.custody.noClaim(attempt);return null;}
  if(s.claim.route.mode==='initial')return refuse();
  const receipt=await this.execute(scope,s,previous,null,deadline),asset=s.claim.assetGeneration;
  await this.custody.candidate(attempt,s.body,s.challenge,receipt,asset);current(deadline);
  if(!await this.ledger.acknowledge(s,receipt))return refuse();
  await this.custody.committed(attempt,s.body,s.challenge,receipt,asset);return receipt;
 }
}
