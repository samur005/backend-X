import type {ManagedRouteManager} from './managed-route-core';
import type {IsolatedScope} from './isolated-scope';
import type {ScopedCredentials} from './isolated-credentials';
import type {PlainClaim,PlainRouteCommit} from '../management/plain-recovery-ledger';
import type {PrivateRouteRunner} from '../management/plain-private-reconciler';
import type {PrivateTransportAuthority} from '../management/plain-private-client';
import {callPlainPrivate} from '../management/plain-private-client';
import {digest,type PlainAppliedReceipt} from '../management/plain-vless-recovery';
import {readPlainPrivateAuthority} from '../management/plain-private-authority';
import {PlainInitialCommissionSession} from './plain-initial-commission';
// Concrete recurring adapter. Initial target commissioning is a distinct
// trusted pre-route operation and cannot be inferred from existing DB state.
export class PlainPrivateClaimRouteRunner implements PrivateRouteRunner{
 constructor(private readonly manager:Pick<ManagedRouteManager,'routeRequestForPlainInitial'|'routeRequestForPlainClaim'|'routeRequest'>,
 private readonly credentials:(scope:IsolatedScope)=>Promise<ScopedCredentials & {sni:string|undefined}>,
 private readonly initialSession?:PlainInitialCommissionSession){}
 async assertClaimReady(identity:{nodeUuid:string;operationId:string;scopeDigest:string},previous:PlainAppliedReceipt):Promise<void>{
  const marker=await readPlainPrivateAuthority(identity),deadline=Math.min(marker.expiresMs,Date.now()+15000);if(deadline<=Date.now())throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
  await this.manager.routeRequest(identity.nodeUuid,15000,async route=>{
   if(!route.isolatedScope||route.port!==2222||route.isolatedScope.scopeDigest!==identity.scopeDigest||route.pin!==route.isolatedScope.serverPin)throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   const c=await this.credentials(route.isolatedScope);
   const authority={scope:route.isolatedScope,identity,secret:marker.secret,authorityEpoch:marker.authorityEpoch,expiresMs:deadline,proxy:route.proxy,authorization:c.authorization,mtls:c.mtls,sni:c.sni};
   // Fresh status first authenticates strict epoch successor, and requires
   // exact held receipt. Restart/partial or mismatched renewal cannot claim.
   const status=await callPlainPrivate(authority,'status',{});
   if(status.status!=='applied'||!status.payload||digest((status.payload as {receipt:unknown}).receipt)!==digest(previous))throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
  });
 }
 async assertInitialReady(plan:PlainRouteCommit):Promise<void>{
  if(!this.initialSession)throw Error('PLAIN_INITIAL_COMMISSIONING_AUTHORITY_NOT_INSTALLED');
  await this.initialSession.prepare(plan);
 }
 async withClaim<T>(claim:PlainClaim,deadline:number,run:(authority:PrivateTransportAuthority)=>Promise<T>):Promise<T>{
  const remaining=deadline-Date.now();if(!Number.isSafeInteger(remaining)||remaining<1||remaining>120000)throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
  return this.manager.routeRequestForPlainClaim(claim,remaining,async route=>{
   if(!route.isolatedScope||route.port!==2222||route.pin!==claim.serverPin||route.address!==claim.address||route.isolatedScope.scopeDigest!==claim.scopeDigest)throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   const identity={operationId:claim.operationId,nodeUuid:claim.nodeUuid,scopeDigest:claim.scopeDigest};
   const secret=await readPlainPrivateAuthority(identity),c=await this.credentials(route.isolatedScope);
   const expiresMs=Math.min(secret.expiresMs,deadline);if(expiresMs<=Date.now())throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   const authority={scope:route.isolatedScope,identity,secret:secret.secret,authorityEpoch:secret.authorityEpoch,expiresMs,proxy:route.proxy,authorization:c.authorization,mtls:c.mtls,sni:c.sni};
   const status=await callPlainPrivate({...authority,expiresMs:Math.min(expiresMs,Date.now()+15000)},'status',{});
   if(status.status!=='applied'||!status.payload||digest((status.payload as {receipt:unknown}).receipt)!==claim.previousReceiptDigest)throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   return run(authority);
  });
 }
 async withInitial<T>(p:PlainRouteCommit,deadline:number,run:(authority:PrivateTransportAuthority)=>Promise<T>):Promise<T>{
  const remaining=deadline-Date.now();if(!this.initialSession||!Number.isSafeInteger(remaining)||remaining<1||remaining>120000)throw Error('PLAIN_INITIAL_COMMISSIONING_AUTHORITY_NOT_INSTALLED');
  return this.manager.routeRequestForPlainInitial(p,remaining,async route=>{
   await this.initialSession!.enter(p);
   if(!route.isolatedScope||route.port!==2222||route.pin!==p.scope.serverPin||route.address!==p.scope.address||route.isolatedScope.scopeDigest!==p.scope.scopeDigest)throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   const identity={operationId:p.operationId,nodeUuid:p.scope.nodeUuid,scopeDigest:p.scope.scopeDigest};
   const secret=await readPlainPrivateAuthority(identity),c=await this.credentials(route.isolatedScope);
   const expiresMs=Math.min(secret.expiresMs,deadline);if(secret.authorityEpoch!=='1'||expiresMs<=Date.now())throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   const auth={scope:route.isolatedScope,identity,secret:secret.secret,authorityEpoch:secret.authorityEpoch,expiresMs,proxy:route.proxy,authorization:c.authorization,mtls:c.mtls,sni:c.sni};
   const status=await callPlainPrivate({...auth,expiresMs:Math.min(expiresMs,Date.now()+15000)},'status',{});
   if(status.status!=='not_started')throw Error('PLAIN_PRIVATE_ROUTE_REFUSED');
   return run(auth);
  });
 }
 async assertInitialApplied(p:PlainRouteCommit,r:PlainAppliedReceipt,deadline:number):Promise<number>{
  if(!this.initialSession)throw Error('PLAIN_INITIAL_COMMISSIONING_AUTHORITY_NOT_INSTALLED');
  return this.initialSession.finish(p,r,deadline);
 }
}
