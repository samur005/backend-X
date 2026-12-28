import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PlainRecoveryLedger } from '../management/plain-recovery-ledger';
import { PrismaService } from '../database/prisma.service';
import { NodeRow, RouteStore, Snapshot, PlainInitialRoute, LockedAdmission } from './managed-route-core';
import { ManagedRouteError,isUuid,isPin,safeGeneration } from './managed-route-core';

type Reader = Pick<Prisma.TransactionClient,'$queryRaw'>;
@Injectable()
export class ManagedRouteRepository implements RouteStore {
    constructor(private readonly db:PrismaService) {}

    private async readWith(client:Reader,nodeUuid:string):Promise<NodeRow|null> {
        if(!isUuid(nodeUuid))throw new ManagedRouteError();
        // Parameterized tagged query; metadata and node route are one snapshot.
        const rows=await client.$queryRaw<NodeRow[]>`
            SELECT n.uuid::text AS "nodeUuid", n.address, n.port, n.is_disabled AS disabled,
                   n.proxy_url AS proxy, r.identity_pin AS pin, r.broker_digest AS "brokerDigest",
                   r.generation,r.valid,
                   CASE WHEN i.node_uuid IS NOT NULL THEN json_build_object('nodeUuid',i.node_uuid::text,'address',i.address,'serverPin',i.server_pin,'caPin',i.ca_pin,'clientPin',i.client_pin,'jwtPin',i.jwt_pin,'scopeDigest',i.scope_digest)
 ELSE CASE WHEN t.state='scoped' THEN json_build_object('nodeUuid',t.node_uuid::text,'address',t.address,'serverPin',t.server_pin,'caPin',t.ca_pin,'clientPin',t.client_pin,'jwtPin',t.jwt_pin,'scopeDigest',t.scope_digest) ELSE NULL END END AS "isolatedScope",
 CASE WHEN i.node_uuid IS NOT NULL AND t.node_uuid IS NOT NULL THEN 'invalid' ELSE t.state END AS "legacyTransition"
            FROM public.nodes n
            LEFT JOIN public.rwx_management_route r ON r.node_uuid=n.uuid
            LEFT JOIN public.rwx_management_isolated_node i ON i.node_uuid=n.uuid
            LEFT JOIN public.rwx_management_legacy_rotation t ON t.node_uuid=n.uuid
            WHERE n.uuid=${nodeUuid}::uuid
        `;
        if(rows.length>1)throw new ManagedRouteError();
        return rows[0]??null;
    }
    read(nodeUuid:string):Promise<NodeRow|null>{return this.readWith(this.db,nodeUuid);}
    async withLocked<T>(nodeUuid:string,maxMs:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>):Promise<T>{
        if(!isUuid(nodeUuid)||!Number.isInteger(maxMs)||maxMs<1||maxMs>120000)throw new ManagedRouteError();
        // Row lock serializes with both regular UPDATE nodes and CAS. Two
        // queries under READ COMMITTED: metadata is read after lock acquired.
        // This is a conservative prototype; load/DB pool tests required.
        return this.db.$transaction(async tx=>{
            const locked=await tx.$queryRaw<Array<{uuid:string}>>`SELECT uuid FROM public.nodes WHERE uuid=${nodeUuid}::uuid FOR SHARE`;
            if(locked.length!==1)return run(null);
            const row=await this.readWith(tx,nodeUuid);
            const ledger=new PlainRecoveryLedger(tx);
            // Deliberately use tx, not this.db: admission and route share lock
            // consume one pool connection and share the same commit outcome.
            return run(row,kind=>ledger.admit(nodeUuid,kind));
        },{maxWait:5000,timeout:maxMs+10000,isolationLevel:'ReadCommitted'});
    }
    async withPlainInitialLocked<T>(p:PlainInitialRoute,maxMs:number,run:(ready:boolean)=>Promise<T>):Promise<T>{
        if(!isUuid(p.scope.nodeUuid)||!safeGeneration(p.expectedRevision)||p.expectedRevision==='0'||!Number.isInteger(maxMs)||maxMs<1||maxMs>120000)throw new ManagedRouteError();
        return this.db.$transaction(async tx=>{
            // SECURITY DEFINER checks exact reservation/scope and holds only
            // node+lifecycle share locks in this transaction. No broad
            // runtime SELECT grant on receipt or reservation tables.
            const rows=await tx.$queryRaw<{ready:boolean}[]>`SELECT public.rwx_plain_initial_locked(${p.scope.nodeUuid}::uuid,${p.operationId}::text,${p.kind}::text,${p.scope.address}::text,${p.scope.scopeDigest}::text,${p.scope.serverPin}::text,${BigInt(p.expectedRevision)}::bigint) AS ready`;
            if(rows.length!==1||typeof rows[0].ready!=='boolean')throw new ManagedRouteError();
            return run(rows[0].ready);
        },{maxWait:5000,timeout:maxMs+10000,isolationLevel:'ReadCommitted'});
    }
    async withPlainClaimLocked<T>(nodeUuid:string,maxMs:number,run:(row:NodeRow|null)=>Promise<T>):Promise<T>{
        if(!isUuid(nodeUuid)||!Number.isInteger(maxMs)||maxMs<1||maxMs>120000)throw new ManagedRouteError();
        return this.db.$transaction(async tx=>{
            const locked=await tx.$queryRaw<Array<{uuid:string}>>`SELECT uuid FROM public.nodes WHERE uuid=${nodeUuid}::uuid FOR SHARE`;
            if(locked.length!==1)return run(null);
            const row=await this.readWith(tx,nodeUuid);if(!row)return run(null);
            // Extra lifecycle read is private-only; ordinary route reader
            // keeps its previous schema/DB privilege dependencies.
            const rev=await tx.$queryRaw<{revision:bigint}[]>`SELECT revision FROM public.rwx_management_lifecycle_revision WHERE node_uuid=${nodeUuid}::uuid FOR SHARE`;
            if(rev.length!==1||typeof rev[0].revision!=='bigint')throw new ManagedRouteError();
            return run({...row,lifecycleRevision:rev[0].revision});
        },{maxWait:5000,timeout:maxMs+10000,isolationLevel:'ReadCommitted'});
    }
    async cas(expected:Snapshot,oldMarker:string|null,nextMarker:string|null):Promise<bigint|null>{
        if(!isUuid(expected.nodeUuid)||!isPin(expected.pin)||!safeGeneration(expected.generation)||
           expected.port!==2222||!expected.enabled) throw new ManagedRouteError();
        // Backend DB only, no unsafe raw SQL / host-side write.
        const rows=await this.db.$queryRaw<Array<{generation:bigint|null}>>`
            SELECT public.rwx_management_route_cas(
                ${expected.nodeUuid}::uuid,${expected.address}::text,${expected.pin}::text,
                ${BigInt(expected.generation!)}::bigint,${oldMarker}::text,${nextMarker}::text
            ) AS generation
        `;
        if(rows.length!==1||rows[0].generation!==null&&typeof rows[0].generation!=='bigint')
            throw new ManagedRouteError();
        return rows[0].generation;
    }
}
