import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PlainRecoveryLedger } from '../management/plain-recovery-ledger';
import { PrismaService } from '../database/prisma.service';
import { NodeRow, RouteStore, Snapshot, PlainInitialRoute, LockedAdmission } from './managed-route-core';
import { ManagedRouteError,isUuid,isPin,safeGeneration,mode } from './managed-route-core';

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
    /** Exact deployed migration body. In the narrow path, this guard is
     * checked inside the same transaction, after table lock, on every call.
     * A missing/disabled/replaced trigger or missing revision cannot
     * silently fall back to an unserialized network request. */
    private async assertDirectLifecycleGuard(tx:Prisma.TransactionClient):Promise<void>{
        // ROW EXCLUSIVE conflicts with ALTER TABLE ... DISABLE TRIGGER's
        // SHARE ROW EXCLUSIVE while remaining compatible with ordinary
        // INSERT/UPDATE/DELETE and other route transactions.
        await tx.$executeRaw`LOCK TABLE public.nodes IN ROW EXCLUSIVE MODE`;
        const checked=await tx.$queryRaw<{ready:boolean}[]>`
            SELECT coalesce((
                SELECT t.tgenabled IN ('O','A')
                    AND t.tgtype=21 AND t.tgqual IS NULL AND NOT t.tgisinternal
                    AND pg_catalog.current_setting('session_replication_role')='origin'
                    AND p.prorettype='trigger'::regtype AND NOT p.prosecdef
                    AND p.proconfig @> ARRAY['search_path=pg_catalog']::text[]
                    AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='9504bbefd6b083369f2ea60060ed52064c0ea7da875b17ba4bc699937b01f8c8'
                    AND (SELECT pg_catalog.array_agg(a.attname::text ORDER BY a.attname::text)
                        FROM pg_catalog.pg_attribute a WHERE a.attrelid=t.tgrelid
                        AND a.attnum=ANY(t.tgattr::smallint[]))=ARRAY['address','is_disabled','port','proxy_url']::text[]
                FROM pg_catalog.pg_trigger t
                JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
                WHERE t.tgrelid=pg_catalog.to_regclass('public.nodes')
                    AND t.tgname='rwx_management_lifecycle_change'
                    AND p.oid=pg_catalog.to_regprocedure('public.rwx_management_lifecycle_changed()')
            ),false) AS ready
        `;
        if(checked.length!==1||checked[0].ready!==true)throw new ManagedRouteError();
    }
    private directUnmanaged(row:NodeRow|null):row is NodeRow {
        return row!==null&&!row.disabled&&row.proxy===null&&row.isolatedScope==null
            &&row.legacyTransition==null&&mode(row)==='unmanaged';
    }
    /** The production ordinary direct/unmanaged path no longer holds a
     * broad FOR SHARE lock on nodes during network I/O. KEY SHARE prevents
     * deletion/key changes, and lifecycle FOR SHARE pins all non-key route
     * changes (address/port/proxy/disabled trigger changes this revision).
     * Trusted enrollment/reservation/rotation writers take nodes FOR UPDATE.
     * Existing managed/manual/private paths keep the original broad lock.
     * Never upgrade broad lock while holding lifecycle: exit and re-read. */
    async withOrdinaryLocked<T>(nodeUuid:string,maxMs:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>):Promise<T>{
        if(!isUuid(nodeUuid)||!Number.isInteger(maxMs)||maxMs<1||maxMs>120000)throw new ManagedRouteError();
        const result=await this.db.$transaction(async tx=>{
            // READ COMMITTED; no network dispatch before both locks and
            // fresh route+admission. Initial read is classification ONLY.
            const locked=await tx.$queryRaw<Array<{uuid:string}>>`SELECT uuid FROM public.nodes WHERE uuid=${nodeUuid}::uuid FOR KEY SHARE`;
            if(locked.length!==1)return {kind:'result' as const,value:await run(null)};
            if(!this.directUnmanaged(await this.readWith(tx,nodeUuid)))return {kind:'broad' as const};
            await this.assertDirectLifecycleGuard(tx);
            const rev=await tx.$queryRaw<Array<{revision:bigint}>>`SELECT revision FROM public.rwx_management_lifecycle_revision WHERE node_uuid=${nodeUuid}::uuid FOR SHARE`;
            if(rev.length!==1||typeof rev[0].revision!=='bigint'||rev[0].revision<1n)throw new ManagedRouteError();
            const row=await this.readWith(tx,nodeUuid);
            if(!this.directUnmanaged(row))return {kind:'broad' as const};
            const ledger=new PlainRecoveryLedger(tx);
            return {kind:'result' as const,value:await run(row,kind=>ledger.admit(nodeUuid,kind))};
        },{maxWait:5000,timeout:maxMs+10000,isolationLevel:'ReadCommitted'});
        if(result.kind==='broad')return this.withLocked(nodeUuid,maxMs,run);
        return result.value;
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
    async cas(expected:Snapshot,oldMarker:string|null,nextMarker:string|null,expiresMs:number):Promise<bigint|null>{
        if(!isUuid(expected.nodeUuid)||!isPin(expected.pin)||!safeGeneration(expected.generation)||
           expected.port!==2222||!expected.enabled||!Number.isSafeInteger(expiresMs)||expiresMs<1) throw new ManagedRouteError();
        // Backend DB only, no unsafe raw SQL / host-side write.
        const rows=await this.db.$queryRaw<Array<{generation:bigint|null}>>`
            SELECT public.rwx_management_route_cas(
                ${expected.nodeUuid}::uuid,${expected.address}::text,${expected.pin}::text,
                ${BigInt(expected.generation!)}::bigint,${oldMarker}::text,${nextMarker}::text,${BigInt(expiresMs)}::bigint
            ) AS generation
        `;
        if(rows.length!==1||rows[0].generation!==null&&typeof rows[0].generation!=='bigint')
            throw new ManagedRouteError();
        return rows[0].generation;
    }
}
