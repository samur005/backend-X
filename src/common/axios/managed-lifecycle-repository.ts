import {IsolatedScope,isolatedScopeValid} from './isolated-scope';
import type {Prisma} from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { isUuid,safeGeneration,isPin,isManagedMarker,digest } from './managed-route-core';
import type { NodeRow } from './managed-route-core';
import type { LifecycleSnapshot,LifecycleStore,Operation } from './managed-lifecycle';
@Injectable()
export class ManagedLifecycleRepository implements LifecycleStore{
 constructor(private db:PrismaService){}
 readLifecycle(uuid:string):Promise<LifecycleSnapshot|null>{return this.readWith(this.db,uuid);}
 async withLifecycleLocked<T>(uuid:string,run:(s:LifecycleSnapshot|null)=>Promise<T>):Promise<T>{
   if(!isUuid(uuid))throw Error('Invalid lifecycle request');
   return this.db.$transaction(async tx=>{
    const locked=await tx.$queryRaw<{uuid:string}[]>`SELECT uuid FROM public.nodes WHERE uuid=${uuid}::uuid FOR SHARE`;
    return run(locked.length===1?await this.readWith(tx,uuid):null);
   },{maxWait:5000,timeout:35000,isolationLevel:'ReadCommitted'});
 }
 private async readWith(client:Pick<Prisma.TransactionClient,'$queryRaw'>,uuid:string):Promise<LifecycleSnapshot|null>{
   if(!isUuid(uuid))throw Error('Invalid lifecycle request');
   const rows=await client.$queryRaw<(NodeRow&{revision:bigint})[]>`
     SELECT n.uuid::text AS "nodeUuid", n.address,n.port,n.is_disabled AS disabled,n.proxy_url AS proxy,
     r.identity_pin AS pin,r.broker_digest AS "brokerDigest",r.generation,r.valid,l.revision,
     CASE WHEN i.node_uuid IS NOT NULL THEN json_build_object('nodeUuid',i.node_uuid::text,'address',i.address,'serverPin',i.server_pin,'caPin',i.ca_pin,'clientPin',i.client_pin,'jwtPin',i.jwt_pin,'scopeDigest',i.scope_digest)
 ELSE CASE WHEN t.state='scoped' THEN json_build_object('nodeUuid',t.node_uuid::text,'address',t.address,'serverPin',t.server_pin,'caPin',t.ca_pin,'clientPin',t.client_pin,'jwtPin',t.jwt_pin,'scopeDigest',t.scope_digest) ELSE NULL END END AS "isolatedScope",
 CASE WHEN i.node_uuid IS NOT NULL AND t.node_uuid IS NOT NULL THEN 'invalid' ELSE t.state END AS "legacyTransition"
     FROM public.nodes n JOIN public.rwx_management_lifecycle_revision l ON l.node_uuid=n.uuid
     LEFT JOIN public.rwx_management_route r ON r.node_uuid=n.uuid
            LEFT JOIN public.rwx_management_isolated_node i ON i.node_uuid=n.uuid
            LEFT JOIN public.rwx_management_legacy_rotation t ON t.node_uuid=n.uuid WHERE n.uuid=${uuid}::uuid
   `;
   if(rows.length>1)throw Error('Invalid lifecycle state');
   if(!rows.length)return null;
   const {revision,...row}=rows[0];
   if(typeof revision!=='bigint'||revision<1n)throw Error('Invalid lifecycle state');
   return {revision:revision.toString(),row};
 }
 async commitLifecycle(s:LifecycleSnapshot,op:Exclude<Operation,'bootstrap'>,pin:string,markerDigest:string,expires:number):Promise<boolean>{
   if(!isUuid(s.row.nodeUuid)||!safeGeneration(s.revision)||!isPin(pin)||!isPin(markerDigest)||!Number.isSafeInteger(expires))
     throw Error('Invalid lifecycle request');
   const rows=await this.db.$queryRaw<{committed:boolean}[]>`
     SELECT public.rwx_management_lifecycle_commit(${s.row.nodeUuid}::uuid,${s.row.address}::text,
     ${BigInt(s.revision)}::bigint,${s.row.generation}::bigint,${op}::text,${pin}::text,
     ${markerDigest}::text,${BigInt(expires)}::bigint) AS committed
   `;
   if(rows.length!==1||typeof rows[0].committed!=='boolean')throw Error('Unknown lifecycle outcome');
   return rows[0].committed;
 }
 async commitOfflineBootstrap(s:LifecycleSnapshot,pin:string,markerDigest:string,marker:string,expires:number):Promise<boolean>{
   if(!isUuid(s.row.nodeUuid)||!safeGeneration(s.revision)||!isPin(pin)||!isPin(markerDigest)||
     !Number.isSafeInteger(expires)||!isManagedMarker(marker)||digest(marker)!==markerDigest||
     !marker.startsWith('socks5h://'+s.row.nodeUuid.replaceAll('-','')+'@')||
     s.row.generation!==null||s.row.pin!==null||s.row.brokerDigest!==null||s.row.valid!==null||s.row.proxy!==null)
       throw Error('Invalid offline bootstrap request');
   const rows=await this.db.$queryRaw<{committed:boolean}[]>
     `SELECT public.rwx_management_lifecycle_bootstrap(${s.row.nodeUuid}::uuid,${s.row.address}::text,
     ${BigInt(s.revision)}::bigint,${pin}::text,${markerDigest}::text,${marker}::text,
     ${BigInt(expires)}::bigint) AS committed`;
   if(rows.length!==1||typeof rows[0].committed!=='boolean')throw Error('Unknown offline bootstrap outcome');
   return rows[0].committed;
 }
 async commitScopedActivation(s:LifecycleSnapshot,scope:IsolatedScope,mode:'direct'|'reverse',brokerDigest:string,marker:string|null,expires:number):Promise<boolean>{
   if(!isolatedScopeValid(scope,s.row.nodeUuid,s.row.address,s.row.port)||s.row.isolatedScope?.scopeDigest!==scope.scopeDigest||
      !safeGeneration(s.revision)||!isPin(brokerDigest)||!Number.isSafeInteger(expires)||
      s.row.disabled||s.row.proxy!==null||s.row.generation!==null||s.row.pin!==null||
      (mode==='direct'?marker!==null:mode!=='reverse'||!isManagedMarker(marker)||digest(marker!)!==brokerDigest))throw Error('Invalid scoped activation');
   const rows=await this.db.$queryRaw<{committed:boolean}[]>
     `SELECT public.rwx_management_activate_isolated_scope(${scope.nodeUuid}::uuid,${scope.address}::text,${BigInt(s.revision)}::bigint,${scope.scopeDigest}::text,${scope.serverPin}::text,${brokerDigest}::text,${marker}::text,${mode}::text,${BigInt(expires)}::bigint) AS committed`;
   if(rows.length!==1||typeof rows[0].committed!=='boolean')throw Error('Unknown scoped activation outcome');
   return rows[0].committed;
 }

}
