/** Internal-only legacy rotation transactions. No public controller or
 * default caller. Root target proof/ownership coordinator must gate them.
 */
import type {PrismaService} from '../database/prisma.service';
import {IsolatedScope,isolatedScopeValid} from './isolated-scope';
import {isPin,isUuid,safeGeneration,validManagedAddress} from './managed-route-core';
export type LegacyState='prepared'|'scoped'|'rollback_pending'|'rolled_back';
export type OldTrust=Readonly<{serverPin:string;caPin:string;jwtPin:string}>;
export type RotationSnapshot=Readonly<{
 nodeUuid:string;address:string;enabled:boolean;proxy:string|null;revision:string;
 state:LegacyState|null;operationId:string|null;phaseRevision:string|null;
 scope:IsolatedScope|null;oldTrust:OldTrust|null;generation:string|null;routePin:string|null;
}>;
const OP=/^[a-f0-9]{32}$/;
function safe(v:unknown):asserts v{if(!v)throw Error('Legacy rotation unavailable or changed')}
function knownRev(rows:Array<{revision:bigint|null}>):string|null{
 safe(rows.length===1&&(rows[0].revision===null||typeof rows[0].revision==='bigint'));
 return rows[0].revision===null?null:rows[0].revision.toString();
}
export class LegacyRotationRepository{
 constructor(private readonly db:PrismaService){}
 async inspect(uuid:string):Promise<RotationSnapshot|null>{
  safe(isUuid(uuid));
  const rows=await this.db.$queryRaw<Array<Omit<RotationSnapshot,'revision'|'phaseRevision'|'generation'>&{revision:bigint;phaseRevision:bigint|null;generation:bigint|null;port:number|null;newScoped:boolean}>>`
   SELECT n.uuid::text AS "nodeUuid",n.address,n.port,EXISTS(SELECT 1 FROM public.rwx_management_isolated_node i WHERE i.node_uuid=n.uuid) AS "newScoped",NOT n.is_disabled AS enabled,n.proxy_url AS proxy,l.revision,t.state,t.operation_id AS "operationId",t.phase_revision AS "phaseRevision",
   CASE WHEN t.node_uuid IS NULL THEN NULL ELSE json_build_object('nodeUuid',t.node_uuid::text,'address',t.address,'serverPin',t.server_pin,'caPin',t.ca_pin,'clientPin',t.client_pin,'jwtPin',t.jwt_pin,'scopeDigest',t.scope_digest) END AS scope,
   CASE WHEN t.node_uuid IS NULL THEN NULL ELSE json_build_object('serverPin',t.old_server_pin,'caPin',t.old_ca_pin,'jwtPin',t.old_jwt_pin) END AS "oldTrust",
   r.generation,r.identity_pin AS "routePin"
   FROM public.nodes n JOIN public.rwx_management_lifecycle_revision l ON l.node_uuid=n.uuid
   LEFT JOIN public.rwx_management_legacy_rotation t ON t.node_uuid=n.uuid
   LEFT JOIN public.rwx_management_route r ON r.node_uuid=n.uuid WHERE n.uuid=${uuid}::uuid
  `;
  safe(rows.length<=1);if(!rows.length)return null;
  const r=rows[0];safe(r.nodeUuid===uuid&&r.port===2222&&r.newScoped===false&&validManagedAddress(r.address)&&typeof r.revision==='bigint'&&(r.phaseRevision===null||typeof r.phaseRevision==='bigint')&&(r.generation===null||typeof r.generation==='bigint'));
  const {port:_,newScoped:__,...clean}=r;
  return {...clean,revision:r.revision.toString(),phaseRevision:r.phaseRevision?.toString()??null,generation:r.generation?.toString()??null};
 }
 async begin(scope:IsolatedScope,old:OldTrust,rev:string,op:string,expires:number):Promise<string|null>{
  safe(isolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)&&validManagedAddress(scope.address)&&safeGeneration(rev)&&OP.test(op)&&Number.isSafeInteger(expires)&&isPin(old.serverPin)&&isPin(old.caPin)&&isPin(old.jwtPin)&&old.serverPin!==scope.serverPin&&old.caPin!==scope.caPin&&old.jwtPin!==scope.jwtPin);
  return knownRev(await this.db.$queryRaw<Array<{revision:bigint|null}>>`
   SELECT public.rwx_management_legacy_begin(${scope.nodeUuid}::uuid,${scope.address}::text,${BigInt(rev)}::bigint,${op}::text,${old.serverPin}::text,${old.caPin}::text,${old.jwtPin}::text,${scope.serverPin}::text,${scope.caPin}::text,${scope.clientPin}::text,${scope.jwtPin}::text,${scope.scopeDigest}::text,${BigInt(expires)}::bigint) AS revision
  `);
 }
 async commit(scope:IsolatedScope,op:string,rev:string,brokerDigest:string,marker:string|null,mode:'direct'|'reverse',expires:number):Promise<string|null>{
  safe(isolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)&&safeGeneration(rev)&&OP.test(op)&&isPin(brokerDigest)&&Number.isSafeInteger(expires)&&(mode==='direct'?marker===null:mode==='reverse'&&typeof marker==='string'));
  return knownRev(await this.db.$queryRaw<Array<{revision:bigint|null}>>`
   SELECT public.rwx_management_legacy_commit(${scope.nodeUuid}::uuid,${op}::text,${BigInt(rev)}::bigint,${scope.scopeDigest}::text,${brokerDigest}::text,${marker}::text,${mode}::text,${BigInt(expires)}::bigint) AS revision
  `);
 }
 async cancel(uuid:string,op:string,rev:string,expires:number):Promise<string|null>{
  safe(isUuid(uuid)&&OP.test(op)&&safeGeneration(rev)&&Number.isSafeInteger(expires));
  return knownRev(await this.db.$queryRaw<Array<{revision:bigint|null}>>`SELECT public.rwx_management_legacy_cancel(${uuid}::uuid,${op}::text,${BigInt(rev)}::bigint,${BigInt(expires)}::bigint) AS revision`);
 }
 async beginRollback(uuid:string,op:string,rev:string,generation:string,proxy:string|null,expires:number):Promise<string|null>{
  safe(isUuid(uuid)&&OP.test(op)&&safeGeneration(rev)&&safeGeneration(generation)&&Number.isSafeInteger(expires));
  return knownRev(await this.db.$queryRaw<Array<{revision:bigint|null}>>`SELECT public.rwx_management_legacy_begin_rollback(${uuid}::uuid,${op}::text,${BigInt(rev)}::bigint,${BigInt(generation)}::bigint,${proxy}::text,${BigInt(expires)}::bigint) AS revision`);
 }
 async finishRollback(uuid:string,op:string,rev:string,generation:string,proxy:string|null,expires:number):Promise<string|null>{
  safe(isUuid(uuid)&&OP.test(op)&&safeGeneration(rev)&&safeGeneration(generation)&&Number.isSafeInteger(expires));
  return knownRev(await this.db.$queryRaw<Array<{revision:bigint|null}>>`SELECT public.rwx_management_legacy_finish_rollback(${uuid}::uuid,${op}::text,${BigInt(rev)}::bigint,${BigInt(generation)}::bigint,${proxy}::text,${BigInt(expires)}::bigint) AS revision`);
 }
}
