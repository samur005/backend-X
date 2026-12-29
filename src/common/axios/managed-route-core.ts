import {IsolatedScope,isolatedScopeValid} from './isolated-scope';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { RouteDispatchGate } from './route-dispatch-gate';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const HEX64 = /^[0-9a-f]{64}$/;
export function isUuid(value: unknown): value is string {
    return typeof value === 'string' && value.length === 36 && UUID.test(value);
}
export function isPin(value: unknown): value is string {
    return typeof value === 'string' && value.length === 64 && HEX64.test(value);
}
export function digest(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}
export function safeGeneration(value: unknown): value is string {
    return typeof value === 'string' && /^(?:0|[1-9][0-9]{0,18})$/.test(value) &&
        value===BigInt(value).toString() && BigInt(value) <= 9223372036854775807n;
}

function canonicalIp(value: string): boolean {
    return isIP(value) === 4 && value.split('.').map(Number).join('.') === value;
}
function privateIpv4(value: string): boolean {
    if (!canonicalIp(value)) return false;
    const [a,b] = value.split('.').map(Number);
    return a===10 || a===172 && b>=16 && b<=31 || a===192 && b===168;
}
export function validManagedAddress(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 253 || value !== value.toLowerCase()) return false;
    if (canonicalIp(value)) {
        const [a,b,c] = value.split('.').map(Number);
        return (a>0 && a<224 && a!==127 && !privateIpv4(value) &&
            !(a===100 && b>=64 && b<=127) && !(a===169 && b===254) &&
            !(a===192 && b===0 && (c===0 || c===2)) && !(a===192 && b===88 && c===99) &&
            !(a===198 && (b===18 || b===19 || b===51 && c===100)) &&
            !(a===203 && b===0 && c===113));
    }
    const parts = value.split('.');
    return parts.length >= 2 && /[a-z]/.test(parts.at(-1)!) &&
        !/\.(?:localhost|local|internal|invalid|test|example|onion)$/.test(value) &&
        parts.every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p));
}

/** Credential-bearing URI never stored in nodes.proxy_url or in a job.
 * The SQL digest binds a public marker (username only). Broker password is
 * provided from a protected, backend-only configuration store. */
export class ManagedBroker {
    readonly marker: string;
    #privateUrl: string;
    constructor(
        readonly nodeUuid: string, readonly pin: string,
        readonly host: string, readonly port: number, password: string,
    ) {
        if (!isUuid(nodeUuid) || !isPin(pin) || !privateIpv4(host) ||
            !Number.isInteger(port) || port < 35000 || port >= 40000 ||
            !isPin(password)) throw new Error('Invalid managed broker credential');
        const user = nodeUuid.replaceAll('-', '');
        this.marker = `socks5h://${user}@${host}:${port}`;
        this.#privateUrl = `socks5h://${user}:${password}@${host}:${port}`;
    }
    privateUrl(): string { return this.#privateUrl; }
}
export function isManagedMarker(value: string | null): boolean {
    // Syntactic namespace is reserved, irrespective of matching enrolled UUID.
    if (!value) return false;
    const match = /^socks5h:\/\/([0-9a-f]{32})@([0-9.]+):([0-9]+)$/.exec(value);
    return !!match && match[0]===value && privateIpv4(match[2]) &&
        Number(match[3])>=35000 && Number(match[3])<40000;
}
/** Reserved machine-only URL containing a secret; must never occur in
 * nodes.proxy_url or ordinary API/queue payloads. Treat as invalid even
 * if metadata missing. This also catches partial older prototypes. */
export function managedSecretMarker(value:unknown):string|null {
    if(typeof value!=='string')return null;
    const match=/^socks5h:\/\/([0-9a-f]{32}):[0-9a-f]{64}@([0-9.]+):([0-9]+)$/.exec(value);
    if(!match||match[0]!==value||!privateIpv4(match[2])||Number(match[3])<35000||Number(match[3])>=40000)return null;
    return 'socks5h://'+match[1]+'@'+match[2]+':'+match[3];
}
export function publicProxyUrl(value:string|null):string|null {
    return managedSecretMarker(value)??value;
}
export interface BrokerProvider {
    get(nodeUuid: string): Promise<ManagedBroker>;
}
export type HealthState = 'verified'|'unreachable'|'identity_error'|'auth_error'|'unknown';
export type SelectedRoute = 'direct'|'reverse';
export interface NodeRow {
    nodeUuid: string; address: string; port: number | null; disabled: boolean;
    proxy: string | null;
    pin: string | null; brokerDigest: string | null; generation: bigint | null; valid: boolean | null;
    isolatedScope?:IsolatedScope|null;
    lifecycleRevision?:bigint|null;
    legacyTransition?:'prepared'|'scoped'|'rollback_pending'|'rolled_back'|null;
}
export type RouteMode = 'unmanaged'|'invalid'|'manual'|'direct'|'reverse';
export type Snapshot = Readonly<{
    nodeUuid: string; address: string; port: number|null; enabled: boolean;
    pin: string|null; generation:string|null; mode:RouteMode;
}>;
export type ProbeTarget = Readonly<{
    address:string; port:number; pin:string; proxy:string|null; isolatedScope?:IsolatedScope|null;
}>;
export interface RoutedRequest {
    address: string; port: number|null; proxy: string|null;
    /** Null only for genuinely unenrolled legacy node. */
    pin: string|null;
    isolatedScope?:IsolatedScope|null;
}
/** Private prepared route only. No ordinary route is resolved while the
 * isolated scope is in the reservation/prepared state. */
export type PlainInitialRoute=Readonly<{scope:IsolatedScope;operationId:string;kind:'legacy'|'new';expectedRevision:string;brokerDigest:string;marker:string|null;mode:'direct'|'reverse'}>;
export type RouteAdmissionKind='read'|'desire'|'unsupported'|'off';
export type RouteAdmission='passthrough'|'queued'|'blocked';
export type LockedAdmission=(kind:RouteAdmissionKind)=>Promise<RouteAdmission>;
export interface RouteStore {
    read(nodeUuid: string): Promise<NodeRow|null>;
    withLocked<T>(nodeUuid: string, maxMs: number, run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>):Promise<T>;
    /** Ordinary direct-unmanaged path may use a narrower serialization
     * boundary; managed/private paths keep the original lock. */
    withOrdinaryLocked?<T>(nodeUuid:string,maxMs:number,run:(row:NodeRow|null,admit?:LockedAdmission)=>Promise<T>):Promise<T>;
    withPlainInitialLocked?<T>(plan:PlainInitialRoute,maxMs:number,run:(ready:boolean)=>Promise<T>):Promise<T>;
    withPlainClaimLocked?<T>(nodeUuid:string,maxMs:number,run:(row:NodeRow|null)=>Promise<T>):Promise<T>;
    // Deadline must be enforced by the database after acquiring its row locks.
    cas(expected: Snapshot, oldMarker:string|null, nextMarker:string|null, expiresMs:number):Promise<bigint|null>;
}
export interface HealthTransport {
    probe(target: ProbeTarget): Promise<HealthState>;
}
export const mode = (row: NodeRow): RouteMode => {
    if(managedSecretMarker(row.proxy))return 'invalid';
    if(row.legacyTransition!==undefined&&row.legacyTransition!==null){
        if(!['prepared','scoped','rollback_pending','rolled_back'].includes(row.legacyTransition)||row.legacyTransition==='prepared'||row.legacyTransition==='rollback_pending')return 'invalid';
        if(row.legacyTransition==='scoped'&&(!row.isolatedScope||row.generation===null||row.pin===null))return 'invalid';
        if(row.legacyTransition==='rolled_back'&&row.isolatedScope)return 'invalid';
    }
    if(row.isolatedScope!==undefined&&row.isolatedScope!==null&&(!isolatedScopeValid(row.isolatedScope,row.nodeUuid,row.address,row.port)||!validManagedAddress(row.address)||row.pin!==null&&row.pin!==row.isolatedScope.serverPin))return 'invalid';
    if (row.generation === null && row.pin === null && row.brokerDigest === null && row.valid === null) {
        return isManagedMarker(row.proxy) ? 'invalid' : 'unmanaged';
    }
    if (!row.valid || row.disabled || typeof row.generation !== 'bigint' || row.generation<0n ||
        !isPin(row.pin) || !isPin(row.brokerDigest) || row.port!==2222 ||
        !validManagedAddress(row.address)) return 'invalid';
    if (row.proxy===null) return 'direct';
    if (digest(row.proxy)===row.brokerDigest && isManagedMarker(row.proxy)) return 'reverse';
    if (isManagedMarker(row.proxy)) return 'invalid';
    // Do not change or bypass a manually selected proxy. Still require the
    // enrolled peer identity on ordinary management commands.
    return 'manual';
};
export function toSnapshot(row:NodeRow): Snapshot {
    return Object.freeze({
        nodeUuid:row.nodeUuid,address:row.address,port:row.port,enabled:!row.disabled,
        pin:row.pin,generation:row.generation===null ? null : row.generation.toString(),mode:mode(row),
    });
}
function sameSnapshot(a:Snapshot,b:Snapshot):boolean {
    return a.nodeUuid===b.nodeUuid && a.address===b.address && a.port===b.port &&
        a.enabled===b.enabled && a.pin===b.pin && a.generation===b.generation && a.mode===b.mode;
}
export class ManagedRouteError extends Error {
    constructor() {super('Managed route unavailable or changed');}
}
function requireId(value:unknown): asserts value is string {
    if(!isUuid(value))throw new ManagedRouteError();
}

/** In-process interface only: no controller, no public API, no host DB writes.
 * A probe proof is object identity registered in this service and is one-use.
 * Future host/processor IPC must not accept caller-supplied proofs or URLs. */
export class ManagedRouteManager {
    readonly #proofs = new WeakMap<object,{snapshot:Snapshot;route:SelectedRoute;at:number}>();
    constructor(
        private readonly store:RouteStore,private readonly brokers:BrokerProvider,
        private readonly health:HealthTransport,private readonly clock=Date.now,
        private readonly ordinaryDispatch=new RouteDispatchGate(),
    ) {}
    async snapshot(nodeUuid:string):Promise<Snapshot|null> {
        requireId(nodeUuid);
        const row=await this.store.read(nodeUuid);
        if(row&&row.nodeUuid!==nodeUuid)throw new ManagedRouteError();
        return row ? toSnapshot(row) : null;
    }
    async #broker(row:NodeRow):Promise<ManagedBroker> {
        const broker=await this.brokers.get(row.nodeUuid);
        if(broker.nodeUuid!==row.nodeUuid || broker.pin!==row.pin ||
           digest(broker.marker)!==row.brokerDigest) throw new ManagedRouteError();
        return broker;
    }
    async #resolve(row:NodeRow|null):Promise<RoutedRequest> {
        if(!row)throw new ManagedRouteError();
        const current=mode(row);
        if(current==='invalid')throw new ManagedRouteError();
        const scope=row.isolatedScope;
        if(scope!==undefined&&scope!==null){
            if(!isolatedScopeValid(scope,row.nodeUuid,row.address,row.port)||row.disabled||
               row.pin!==null&&row.pin!==scope.serverPin||current==='manual'||current==='unmanaged'&&row.proxy!==null)
                throw new ManagedRouteError();
            if(current==='unmanaged'||current==='direct')return {address:row.address,port:row.port,proxy:null,pin:scope.serverPin,isolatedScope:scope};
            if(current==='reverse'){
                const broker=await this.#broker(row);
                if(row.proxy!==broker.marker)throw new ManagedRouteError();
                return {address:row.address,port:row.port,proxy:broker.privateUrl(),pin:scope.serverPin,isolatedScope:scope};
            }
            throw new ManagedRouteError();
        }
        if(current==='unmanaged')return {address:row.address,port:row.port,proxy:row.proxy,pin:null};
        if(current==='reverse') {
            const broker=await this.#broker(row);
            if(row.proxy!==broker.marker)throw new ManagedRouteError();
            return {address:row.address,port:row.port,proxy:broker.privateUrl(),pin:row.pin};
        }
        // Direct or manual route, not a bypass. Even manual proxy after
        // enrollment is subject to the same pinned certificate validation.
        return {address:row.address,port:row.port,proxy:row.proxy,pin:row.pin};
    }

    /** Serialize managed management request dispatch with CAS/public route
     * updates by holding a row-share lock through response. The transaction
     * bound includes network timeout. Before enable, drain old queue jobs
     * which lack a node UUID. No caller-supplied host/proxy is used. */
    async routeRequest<T>(nodeUuid:string,maxMs:number,run:(request:RoutedRequest)=>Promise<T>):Promise<T> {
        requireId(nodeUuid);
        if(!Number.isInteger(maxMs)||maxMs<1||maxMs>120000)throw new ManagedRouteError();
        return this.store.withLocked(nodeUuid,maxMs,async row=>{
            if(!row||row.nodeUuid!==nodeUuid)throw new ManagedRouteError();
            return run(await this.#resolve(row));
        });
    }

    /** Ordinary worker admission uses the SAME database connection and
     * transaction as the route share lock. A second pool acquisition while
     * holding that lock can starve concurrent start/health jobs. The bound
     * admission function may be called only after exact route validation;
     * missing capability or unknown admission remains fail-closed. */
    async routeRequestWithAdmission<T>(nodeUuid:string,maxMs:number,kind:RouteAdmissionKind,
        run:(request:RoutedRequest)=>Promise<T>,denied:(admission:'queued'|'blocked')=>T):Promise<T>{
        requireId(nodeUuid);
        if(!Number.isInteger(maxMs)||maxMs<1||maxMs>120000||
           !['read','desire','unsupported','off'].includes(kind)||!this.store.withOrdinaryLocked)throw new ManagedRouteError();
        // Acquire before beginning the DB transaction. A queued call owns
        // neither a Prisma connection nor a stale route snapshot.
        return this.ordinaryDispatch.run(()=>this.store.withOrdinaryLocked!(nodeUuid,maxMs,async(row,admit)=>{
            if(!row||row.nodeUuid!==nodeUuid||typeof admit!=='function')throw new ManagedRouteError();
            const route=await this.#resolve(row);
            const admission=await admit(kind);
            if(admission==='queued'||admission==='blocked')return denied(admission);
            if(admission!=='passthrough')throw new ManagedRouteError();
            return run(route);
        }));
    }

    /** Initial reserved scope. The caller must independently verify a
     * root-owned commissioning attestation before invoking this private seam.
     * Derive a credential-bearing broker URL only from the same broker store. */
    async routeRequestForPlainInitial<T>(p:PlainInitialRoute,maxMs:number,run:(request:RoutedRequest)=>Promise<T>):Promise<T>{
        const s=p.scope;
        if(!isolatedScopeValid(s,s.nodeUuid,s.address,2222)||!validManagedAddress(s.address)||!/^[a-f0-9]{32}$/.test(p.operationId)||
           !['new','legacy'].includes(p.kind)||!safeGeneration(p.expectedRevision)||p.expectedRevision==='0'||!isPin(p.brokerDigest)||
           !Number.isInteger(maxMs)||maxMs<1||maxMs>120000||!this.store.withPlainInitialLocked||
           (p.mode==='direct'?p.marker!==null:p.mode!=='reverse'||!isManagedMarker(p.marker)||digest(p.marker!)!==p.brokerDigest))
            throw new ManagedRouteError();
        return this.store.withPlainInitialLocked(p,maxMs,async ready=>{
            if(!ready)throw new ManagedRouteError();
            const b=await this.brokers.get(s.nodeUuid);
            if(b.nodeUuid!==s.nodeUuid||b.pin!==s.serverPin||digest(b.marker)!==p.brokerDigest||(p.mode==='reverse'&&b.marker!==p.marker))throw new ManagedRouteError();
            return run({address:s.address,port:2222,pin:s.serverPin,isolatedScope:s,proxy:p.mode==='reverse'?b.privateUrl():null});
        });
    }

    /** Private recurring management only; same node/share lock as existing
     * request. Exact observed route and lifecycle revision must still match.
     * No public registration, no caller address/proxy substitution. */
    async routeRequestForPlainClaim<T>(claim:{nodeUuid:string;address:string;serverPin:string;scopeDigest:string;brokerDigest:string;routeGeneration:string;revision:string;mode:'direct'|'reverse'},maxMs:number,run:(request:RoutedRequest)=>Promise<T>):Promise<T>{
        requireId(claim.nodeUuid);
        if(!Number.isInteger(maxMs)||maxMs<1||maxMs>120000||!safeGeneration(claim.routeGeneration)||!safeGeneration(claim.revision)||!isPin(claim.serverPin)||!isPin(claim.scopeDigest)||!isPin(claim.brokerDigest))throw new ManagedRouteError();
        if(!this.store.withPlainClaimLocked)throw new ManagedRouteError();
        return this.store.withPlainClaimLocked(claim.nodeUuid,maxMs,async row=>{
            if(!row||row.nodeUuid!==claim.nodeUuid||row.address!==claim.address||row.port!==2222||row.disabled||row.valid!==true||
                row.pin!==claim.serverPin||row.brokerDigest!==claim.brokerDigest||row.generation?.toString()!==claim.routeGeneration||
                row.lifecycleRevision?.toString()!==claim.revision||row.isolatedScope?.scopeDigest!==claim.scopeDigest||mode(row)!==claim.mode)throw new ManagedRouteError();
            return run(await this.#resolve(row));
        });
    }

    /** Explicitly choose path only for enrolled, unchanged direct/managed
     * route. No bypass of manually configured proxy, no unverified target. */
    async probe(snapshot:Snapshot,route:SelectedRoute):Promise<{health:HealthState;proof?:object}> {
        if(route!=='direct'&&route!=='reverse')return {health:'unknown'};
        if(!isUuid(snapshot.nodeUuid)||!safeGeneration(snapshot.generation)||!isPin(snapshot.pin)||
           !snapshot.enabled||snapshot.port!==2222||
           (snapshot.mode!=='direct'&&snapshot.mode!=='reverse'))return {health:'unknown'};
        try {
            const result=await this.store.withLocked(snapshot.nodeUuid,20000,async row=>{
                if(!row||!sameSnapshot(snapshot,toSnapshot(row)))return 'unknown' as const;
                const current=mode(row);
                if(current!=='direct'&&current!=='reverse')return 'unknown' as const;
                // Always verify credential marker and digest, even for direct.
                const broker=await this.#broker(row);
                if(current==='reverse'&&row.proxy!==broker.marker)return 'unknown' as const;
                return this.health.probe({address:row.address,port:2222,pin:row.pin!,
                    proxy:route==='reverse'?broker.privateUrl():null,isolatedScope:row.isolatedScope});
            });
            if(result!=='verified')return {health:result};
            const proof=Object.freeze({});
            this.#proofs.set(proof,{snapshot:Object.freeze({...snapshot}),route,at:this.clock()});
            return {health:'verified',proof};
        }catch{return {health:'unknown'};}
    }
    async compareAndSet(snapshot:Snapshot,target:SelectedRoute,proof:object):Promise<boolean> {
        const verified=this.#proofs.get(proof);
        this.#proofs.delete(proof);
        if(!verified || verified.route!==target || !sameSnapshot(verified.snapshot,snapshot) ||
           this.clock()<verified.at || this.clock()-verified.at>=30000 ||
           snapshot.mode===target || !['direct','reverse'].includes(snapshot.mode) ||
           !isUuid(snapshot.nodeUuid) || !isPin(snapshot.pin)||!safeGeneration(snapshot.generation))return false;
        // Re-read fresh config and derive exact markers from private store.
        const row=await this.store.read(snapshot.nodeUuid);
        if(!row||!sameSnapshot(snapshot,toSnapshot(row)))return false;
        const broker=await this.#broker(row);
        const oldMarker=snapshot.mode==='direct'?null:broker.marker;
        if(row.proxy!==oldMarker)return false;
        const nextMarker=target==='direct'?null:broker.marker;
        // The proof may expire while the SQL CAS is waiting behind a writer.
        // Carry the original absolute deadline to the DB; re-reading the row
        // or broker must never mint a fresh health proof or extend this time.
        const expiresMs=verified.at+30000;
        const now=this.clock();
        if(!Number.isSafeInteger(expiresMs)||now<verified.at||now>=expiresMs)return false;
        const changed=await this.store.cas(snapshot,oldMarker,nextMarker,expiresMs);
        if(changed===null)return false; // SQL guarantees no write for NULL only.
        if(changed!==BigInt(snapshot.generation!)+1n)throw new ManagedRouteError();
        // Confirm resulting state; subsequent manual edit makes outcome
        // unknown, not false. Durable host intent must reconcile on retry.
        const after=await this.store.read(snapshot.nodeUuid);
        if(!after||after.proxy!==nextMarker||after.generation!==changed||
           after.pin!==snapshot.pin||mode(after)!==target)throw new ManagedRouteError();
        return true;
    }
}
