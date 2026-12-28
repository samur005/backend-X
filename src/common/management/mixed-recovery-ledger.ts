import { Prisma } from '@prisma/client';
import type { StartXrayCommand } from '@remnawave/node-contract';
import { randomBytes } from 'node:crypto';
import { PlainProfileGeneration } from './plain-profile-generation';
import { buildMixedProfileBody, commitMixedProfileIfCurrent } from './mixed-profile-snapshot';
import { mixedChallengeFor, type MixedRuntimeChallenge, type MixedRuntimeReceipt } from './mixed-runtime-receipt';
import { digest } from './plain-vless-recovery';
import { mixedIsolatedScopeValid, type MixedIsolatedScope } from '@common/axios/mixed-isolated-scope';
import { digest as routeDigest, isManagedMarker } from '@common/axios/managed-route-core';

const hex32=/^[0-9a-f]{32}$/,hex64=/^[0-9a-f]{64}$/;
const gen=/^[1-9][0-9]{0,18}$/;
function refuse():never{throw Error('MIXED_RECOVERY_LEDGER_REFUSED');}
export type MixedRouteState={address:string;serverPin:string;revision:string;routeGeneration:string|null;brokerDigest:string|null;mode:'initial'|'direct'|'reverse'};
export interface MixedClaim {claimId:string;generation:string;assetGeneration:string;previousReceiptDigest:string|null;route:MixedRouteState}
export function validMixedRoute(r:unknown,scope:MixedIsolatedScope):r is MixedRouteState {
 if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).sort().join(',')!=='address,brokerDigest,mode,revision,routeGeneration,serverPin')return false;
 const a=r as MixedRouteState;
 return a.address===scope.address&&a.serverPin===scope.serverPin&&typeof a.revision==='string'&&gen.test(a.revision)&&
 (a.mode==='initial'?a.routeGeneration===null&&a.brokerDigest===null:['direct','reverse'].includes(a.mode)&&typeof a.routeGeneration==='string'&&gen.test(a.routeGeneration)&&typeof a.brokerDigest==='string'&&hex64.test(a.brokerDigest));
}
export interface MixedClaimSnapshot {claim:MixedClaim;body:StartXrayCommand.Request;challenge:MixedRuntimeChallenge}
function one<T>(rows:T[]):T{if(rows.length!==1)return refuse();return rows[0];}
// Deliberately not registered as a Nest provider or called by public APIs.
// A trusted coordinator owns the external route/issuer approval and must
// finish actual target recheck, independent data proof and fence qualification.
export class MixedRecoveryLedger {
 constructor(private readonly gate:PlainProfileGeneration){}
 public reserve(scope:MixedIsolatedScope,op:string,revision:string):Promise<boolean>{
  if(!mixedIsolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)||!hex32.test(op)||!gen.test(revision))return refuse();
  return this.gate.claimAndRead(scope.nodeUuid,async tx=>one(await tx.$queryRaw<{ok:boolean}[]>`SELECT public.rwx_mixed_recovery_reserve(${scope.nodeUuid}::uuid,${op},${scope.scopeDigest},${scope.serverPin},${scope.caPin},${scope.clientPin},${scope.jwtPin},${BigInt(revision)}::bigint) AS ok`).ok);
 }
 public claim(scope:MixedIsolatedScope,op:string,claimId:string,previousReceiptDigest:string|null,deadline:number):Promise<MixedClaimSnapshot|null>{
  if(!mixedIsolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)||!hex32.test(op)||!hex32.test(claimId)||previousReceiptDigest!==null&&!hex64.test(previousReceiptDigest)||!Number.isSafeInteger(deadline))return refuse();
  const node=scope.nodeUuid;
  return this.gate.claimAndRead(node,async tx=>{
   const before=await buildMixedProfileBody(tx,node);
   const raw=one(await tx.$queryRaw<{claim:unknown}[]>`SELECT public.rwx_mixed_recovery_claim(${node}::uuid,${op},${scope.scopeDigest},${claimId},${before.assetGeneration},${previousReceiptDigest}::text,${BigInt(deadline)}::bigint) AS claim`).claim;
   if(raw===null)return null;
   const claim=raw as MixedClaim;
   if(!claim||Object.keys(claim).sort().join(',')!=='assetGeneration,claimId,generation,previousReceiptDigest,route'||claim.claimId!==claimId||!gen.test(claim.generation)||claim.assetGeneration!==before.assetGeneration||claim.previousReceiptDigest!==previousReceiptDigest||!validMixedRoute(claim.route,scope))return refuse();
   const current=await buildMixedProfileBody(tx,node);
   if(current.assetGeneration!==before.assetGeneration||digest(current.body)!==digest(before.body)||current.tlsDigest!==before.tlsDigest)return refuse();
   const challenge=mixedChallengeFor(current.body,op,randomBytes(32).toString('hex'),claim.generation,node,current.assetGeneration);
   if(challenge.tlsDigest!==current.tlsDigest)return refuse();
   if(!one(await tx.$queryRaw<{ok:boolean}[]>`SELECT public.rwx_mixed_recovery_bind(${node}::uuid,${claimId},${BigInt(claim.generation)}::bigint,${claim.assetGeneration},${digest(challenge)}) AS ok`).ok)return refuse();
   return {claim,body:current.body,challenge};
  });
 }
 public acknowledge(snapshot:MixedClaimSnapshot,receipt:MixedRuntimeReceipt):Promise<boolean>{
  const {claim,challenge,body}=snapshot;
  if(claim.generation!==challenge.generation||claim.assetGeneration!==challenge.assetGeneration||!hex32.test(claim.claimId))return refuse();
  return commitMixedProfileIfCurrent(this.gate,challenge.nodeUuid,body,challenge,receipt,async tx=>{
   if(!one(await tx.$queryRaw<{ok:boolean}[]>`SELECT public.rwx_mixed_recovery_ack(${challenge.nodeUuid}::uuid,${claim.claimId},${BigInt(claim.generation)}::bigint,${claim.assetGeneration},${digest(challenge)},${digest(receipt)},${receipt.nodeIncarnation}) AS ok`).ok)return refuse();
   return true;
  });
 }
 public activate(scope:MixedIsolatedScope,snapshot:MixedClaimSnapshot,receipt:MixedRuntimeReceipt,plan:{brokerDigest:string;mode:'direct'|'reverse';marker:string|null;deadline:number}):Promise<boolean>{
  const {challenge,body,claim}=snapshot;
  if(!mixedIsolatedScopeValid(scope,challenge.nodeUuid,scope.address,2222)||!validMixedRoute(claim.route,scope)||claim.route.mode!=='initial'||!hex64.test(plan.brokerDigest)||!Number.isSafeInteger(plan.deadline)||plan.deadline<=Date.now()||plan.deadline>Date.now()+30000||
  (plan.mode==='direct'?plan.marker!==null:plan.mode!=='reverse'||!isManagedMarker(plan.marker)||routeDigest(plan.marker!)!==plan.brokerDigest))return refuse();
  // The trusted reconciler is responsible for a fresh signed recheck/data
  // proof. This method has no public DI registration and never releases.
  return commitMixedProfileIfCurrent(this.gate,challenge.nodeUuid,body,challenge,receipt,async tx=>{
   if(!one(await tx.$queryRaw<{ok:boolean}[]>`SELECT public.rwx_mixed_recovery_activate(${challenge.nodeUuid}::uuid,${challenge.operationId},${scope.scopeDigest},${BigInt(challenge.generation)}::bigint,${challenge.assetGeneration},${digest(receipt)},${scope.serverPin},${plan.brokerDigest},${plan.marker}::text,${plan.mode},${BigInt(plan.deadline)}::bigint) AS ok`).ok)return refuse();
   return true;
  });
 }

}
