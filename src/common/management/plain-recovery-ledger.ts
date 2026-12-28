import type { PrismaService } from '@common/database/prisma.service';
import { IsolatedScope, isolatedScopeValid } from '@common/axios/isolated-scope';
import { isUuid,isPin,safeGeneration,validManagedAddress,isManagedMarker,digest as routeDigest } from '@common/axios/managed-route-core';
import { checkReceipt,PlainRecoveryChallenge,PlainAppliedReceipt,digest } from './plain-vless-recovery';
const HEX32=/^[0-9a-f]{32}$/;
const refuse=():never=>{throw new Error('PLAIN_RECOVERY_LEDGER_REFUSED');};
function obj(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))return refuse();return value as Record<string,unknown>;}
function keys(v:Record<string,unknown>,expected:string[]):void{if(Object.keys(v).sort().join(',')!==expected.slice().sort().join(','))refuse();}
export type PlainAdmissionKind='read'|'desire'|'unsupported'|'off';
export type PlainAdmission='passthrough'|'queued'|'blocked';
export type PlainScopeKind='new'|'legacy';
export type PlainRouteCommit={scope:IsolatedScope;operationId:string;kind:PlainScopeKind;expectedRevision:string;brokerDigest:string;marker:string|null;mode:'direct'|'reverse';expiresMs:number};
export interface PlainClaim{nodeUuid:string;operationId:string;scopeDigest:string;serverPin:string;address:string;brokerDigest:string;nodeIncarnation:string;previousReceiptDigest:string;appliedGeneration:string;claimId:string;claimGeneration:string;routeGeneration:string;revision:string;mode:'direct'|'reverse'}
export class PlainRecoveryLedger {
 constructor(private readonly db:Pick<PrismaService,'$queryRaw'>){}
 /** Mandatory startup preflight on the exact runtime connection/role.
  * Absence/denial is a startup error, never a fallback to unmanaged routes.
  */
 async assertAdmissionReady():Promise<void>{
  try{
   const rows=await this.db.$queryRaw<{ready:boolean}[]>`SELECT coalesce((
     SELECT p.prosecdef AND p.prorettype='text'::regtype
       AND p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
       AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
       AND NOT EXISTS(SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
       AND pg_catalog.to_regclass('public.rwx_plain_recovery_ledger') IS NOT NULL
       AND pg_catalog.to_regclass('public.rwx_plain_recovery_reservation') IS NOT NULL
       AND pg_catalog.to_regclass('public.rwx_plain_recovery_claim_history') IS NOT NULL
      FROM pg_catalog.pg_proc p WHERE p.oid=pg_catalog.to_regprocedure('public.rwx_plain_recovery_admit(uuid,text)')
    ),false) AS ready`;
   if(rows.length!==1||rows[0].ready!==true)return refuse();
  }catch{return refuse();}
 }
 async admit(nodeUuid:string,kind:PlainAdmissionKind):Promise<PlainAdmission>{
  if(!isUuid(nodeUuid)||!['read','desire','unsupported','off'].includes(kind))return refuse();
  const rows=await this.db.$queryRaw<{admission:PlainAdmission}[]>`SELECT public.rwx_plain_recovery_admit(${nodeUuid}::uuid,${kind}::text) AS admission`;
  if(rows.length!==1||!['passthrough','queued','blocked'].includes(rows[0].admission))return refuse();return rows[0].admission;
 }
 async reserve(scope:IsolatedScope,operationId:string,kind:PlainScopeKind,revision:string):Promise<boolean>{
  if(!isolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)||!validManagedAddress(scope.address)||!HEX32.test(operationId)||!['legacy','new'].includes(kind)||!safeGeneration(revision)||revision==='0')return refuse();
  const r=await this.db.$queryRaw<{reserved:boolean}[]>`SELECT public.rwx_plain_recovery_reserve(${scope.nodeUuid}::uuid,${operationId}::text,${kind}::text,${scope.scopeDigest}::text,${BigInt(revision)}::bigint) AS reserved`;
  if(r.length!==1||typeof r[0].reserved!=='boolean')return refuse();return r[0].reserved;
 }
 /** Private trusted coordinator only, after independently verified fresh
  * target receipt, repeated scoped mTLS recheck, actual data proof and fleet
  * admission. This shape check alone does NOT authenticate a caller/receipt.
  * SQL final CAS and ledger insertion are atomically bound to DB generation.
  */
 async commitInitial(plan:PlainRouteCommit,body:unknown,challenge:PlainRecoveryChallenge,receipt:unknown,rechecked:unknown):Promise<{revision:string;routeGeneration:string;appliedGeneration:string}|null>{
  const p=plan,s=p.scope;
  if(!isolatedScopeValid(s,s.nodeUuid,s.address,2222)||!validManagedAddress(s.address)||!HEX32.test(p.operationId)||!['legacy','new'].includes(p.kind)||!safeGeneration(p.expectedRevision)||p.expectedRevision==='0'||!isPin(p.brokerDigest)||!Number.isSafeInteger(p.expiresMs)||p.expiresMs<Date.now()||p.expiresMs>Date.now()+30_000||p.operationId!==challenge.operationId||s.nodeUuid!==challenge.nodeUuid||!safeGeneration(challenge.generation)||challenge.generation==='0')return refuse();
  if(p.mode==='direct' ? p.marker!==null : p.mode!=='reverse'||typeof p.marker!=='string'||!isManagedMarker(p.marker)||routeDigest(p.marker)!==p.brokerDigest)return refuse();
  const actual=checkReceipt(body,challenge,receipt),again=checkReceipt(body,challenge,rechecked);if(digest(actual)!==digest(again))return refuse();
  const rows=await this.db.$queryRaw<{committed:unknown}[]>`SELECT public.rwx_plain_recovery_commit_initial(${s.nodeUuid}::uuid,${p.operationId}::text,${p.kind}::text,${s.address}::text,${s.scopeDigest}::text,${s.serverPin}::text,${p.brokerDigest}::text,${p.marker}::text,${p.mode}::text,${BigInt(p.expectedRevision)}::bigint,${BigInt(challenge.generation)}::bigint,${digest(actual)}::text,${actual.nodeIncarnation}::text,${BigInt(p.expiresMs)}::bigint) AS committed`;
  if(rows.length!==1)return refuse();if(rows[0].committed===null)return null;const c=obj(rows[0].committed);keys(c,['revision','routeGeneration','appliedGeneration']);if(!safeGeneration(c.revision)||!safeGeneration(c.routeGeneration)||c.appliedGeneration!==challenge.generation||BigInt(c.revision)<=BigInt(p.expectedRevision))return refuse();return c as unknown as {revision:string;routeGeneration:string;appliedGeneration:string};
 }
 async claim(nodeUuid:string,claimId:string,expiresMs:number):Promise<PlainClaim|null>{
  if(!isUuid(nodeUuid)||!HEX32.test(claimId)||!Number.isSafeInteger(expiresMs)||expiresMs<Date.now()||expiresMs>Date.now()+120000)return refuse();
  const rows=await this.db.$queryRaw<{claim:unknown}[]>`SELECT public.rwx_plain_recovery_claim(${nodeUuid}::uuid,${claimId}::text,${BigInt(expiresMs)}::bigint) AS claim`;
  if(rows.length!==1)return refuse();if(rows[0].claim===null)return null;const c=obj(rows[0].claim);keys(c,['nodeUuid','operationId','scopeDigest','serverPin','address','brokerDigest','nodeIncarnation','previousReceiptDigest','appliedGeneration','claimId','claimGeneration','routeGeneration','revision','mode']);
  if(c.nodeUuid!==nodeUuid||c.claimId!==claimId||typeof c.operationId!=='string'||!HEX32.test(c.operationId)||!validManagedAddress(c.address)||![c.serverPin,c.scopeDigest,c.brokerDigest,c.nodeIncarnation,c.previousReceiptDigest].every(isPin)||![c.appliedGeneration,c.claimGeneration,c.routeGeneration,c.revision].every(safeGeneration)||BigInt(c.claimGeneration as string)<BigInt(c.appliedGeneration as string)||!['direct','reverse'].includes(c.mode as string))return refuse();return c as unknown as PlainClaim;
 }
 async ack(claim:PlainClaim,body:unknown,challenge:PlainRecoveryChallenge,receipt:unknown,rechecked:unknown):Promise<boolean>{
  if(claim.operationId!==challenge.operationId||claim.nodeUuid!==challenge.nodeUuid||claim.claimGeneration!==challenge.generation)return refuse();
  const actual=checkReceipt(body,challenge,receipt),again=checkReceipt(body,challenge,rechecked);if(actual.nodeIncarnation!==claim.nodeIncarnation||digest(actual)!==digest(again))return refuse();
  const rows=await this.db.$queryRaw<{acked:boolean}[]>`SELECT public.rwx_plain_recovery_ack(${claim.nodeUuid}::uuid,${claim.claimId}::text,${BigInt(claim.claimGeneration)}::bigint,${digest(actual)}::text,${actual.nodeIncarnation}::text) AS acked`;
  if(rows.length!==1||typeof rows[0].acked!=='boolean')return refuse();return rows[0].acked;
 }
}
