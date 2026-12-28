import type {PrismaService} from '@common/database/prisma.service';
import type {MixedIsolatedScope} from './mixed-isolated-scope';
import {mixedIsolatedScopeValid} from './mixed-isolated-scope';
import type {ScopedCredentials} from './mixed-isolated-credentials';
import {digest as markerDigest, type BrokerProvider} from './managed-route-core';
import {digest} from '../management/plain-vless-recovery';
import {readMixedPrivateAuthority} from '../management/mixed-private-authority';
import type {MixedPrivateTransportAuthority} from '../management/mixed-private-client';
import {validMixedRoute,type MixedClaimSnapshot} from '../management/mixed-recovery-ledger';
function refuse():never{throw Error('MIXED_PRIVATE_ROUTE_REFUSED');}
export type MixedRoutePlan={mode:'direct'|'reverse';brokerDigest:string;marker:string|null};
// Holds DB node/ledger row-share lock through private request/recheck; not a
// generation or fleet writer lock. Identity cannot be overridden by caller.
export class MixedPrivateRouteRunner {
 constructor(private readonly db:Pick<PrismaService,'$transaction'>,private readonly brokers:BrokerProvider,
 private readonly credentials:(scope:MixedIsolatedScope)=>Promise<ScopedCredentials&{sni:string|undefined}>){ }
 async withClaim<T>(scope:MixedIsolatedScope,snapshot:MixedClaimSnapshot,initial:MixedRoutePlan|null,deadline:number,run:(a:MixedPrivateTransportAuthority)=>Promise<T>):Promise<T>{
  const {claim,challenge}=snapshot,remaining=deadline-Date.now();
  if(!mixedIsolatedScopeValid(scope,challenge.nodeUuid,scope.address,2222)||!validMixedRoute(claim.route,scope)||!Number.isSafeInteger(remaining)||remaining<1||remaining>120000||claim.generation!==challenge.generation)return refuse();
  return this.db.$transaction(async tx=>{
   const rows=await tx.$queryRaw<{route:unknown}[]>`SELECT public.rwx_mixed_recovery_locked(${scope.nodeUuid}::uuid,${challenge.operationId},${scope.scopeDigest},${claim.claimId},${BigInt(claim.generation)}::bigint,${digest(challenge)}) AS route`;
   if(rows.length!==1||!validMixedRoute(rows[0].route,scope)||digest(rows[0].route)!==digest(claim.route))return refuse();
   const route=rows[0].route,broker=await this.brokers.get(scope.nodeUuid),bd=markerDigest(broker.marker);
   if(broker.nodeUuid!==scope.nodeUuid||broker.pin!==scope.serverPin)return refuse();
   let mode:'direct'|'reverse';
   if(route.mode==='initial'){
     if(!initial||initial.brokerDigest!==bd||(initial.mode==='direct'?initial.marker!==null:initial.mode!=='reverse'||initial.marker!==broker.marker))return refuse();mode=initial.mode;
   }else{if(initial!==null||route.brokerDigest!==bd)return refuse();mode=route.mode;}
   const identity={nodeUuid:scope.nodeUuid,operationId:challenge.operationId,scopeDigest:scope.scopeDigest};
   const secret=await readMixedPrivateAuthority(identity),creds=await this.credentials(scope),expiresMs=Math.min(deadline,secret.expiresMs);
   if(expiresMs<=Date.now())return refuse();
   return run({scope,identity,...secret,expiresMs,proxy:mode==='reverse'?broker.privateUrl():null,authorization:creds.authorization,mtls:creds.mtls,sni:creds.sni});
  },{maxWait:5000,timeout:remaining+10000,isolationLevel:'ReadCommitted'});
 }
}
