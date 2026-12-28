import {LegacyRotationManager,LEGACY_VERSION} from './legacy-rotation-manager';
import { DiagnosticManager,DIAGNOSTIC_VERSION } from './managed-diagnostics';
/** Root-private local IPC prototype. Deliberately not registered in Nest
 * modules, not a public HTTP controller and not started automatically. */
import http from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import {
    constants, closeSync, fsyncSync, fchmodSync, fstatSync, readSync,
    lstatSync, openSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { chmod, lstat } from 'node:fs/promises';
import { TextDecoder } from 'node:util';
import { performance } from 'node:perf_hooks';
import type { Snapshot, SelectedRoute, HealthState } from './managed-route-core';
import { isUuid, isPin, safeGeneration } from './managed-route-core';
import { fleetCanEnroll, FleetAttestation, MANAGED_ROUTE_GUARD_VERSION } from './managed-fleet-preflight';

import { dispatchLifecycle, LifecycleManager } from './managed-lifecycle';
import { assertRuntimeWriterFenceQualified } from '../management/local-admission';

export const IPC_DIRECTORY='/run/remnawave-management/ipc';
export const IPC_PATH=IPC_DIRECTORY+'/management.sock';
export const IPC_KEY_PATH=IPC_DIRECTORY+'/hmac.key';
export const IPC_REQUEST_PATH='/v1/management';
const VERSION='rwx-management-v1';
const MAX_BODY=16384;
const MAX_CONNECTIONS=32;
const MAX_NONCES=4096;
const MAX_PROOFS=256;
const NONCE_TTL_MS=90000;
const PROOF_TTL_MS=30000;
const HEX32=/^[0-9a-f]{32}$/;
const HEX64=/^[0-9a-f]{64}$/;
export function isNonce(v:unknown):v is string{
    return typeof v==='string'&&v.length===32&&HEX32.test(v);
}
function isSignature(v:unknown):v is string{
    return typeof v==='string'&&v.length===64&&HEX64.test(v);
}
function hash(body:Buffer):string{return createHash('sha256').update(body).digest('hex');}
export function signRequest(key:Buffer,timestamp:string,nonce:string,body:Buffer):string{
    return createHmac('sha256',key).update(
        [VERSION,'request',timestamp,nonce,'POST',IPC_REQUEST_PATH,hash(body)].join('\n'),'utf8').digest('hex');
}
export function signResponse(key:Buffer,timestamp:string,nonce:string,status:number,body:Buffer):string{
    return createHmac('sha256',key).update(
        [VERSION,'response',timestamp,nonce,String(status),hash(body)].join('\n'),'utf8').digest('hex');
}
function signatureMatches(a:string,b:string):boolean{
    return isSignature(a)&&isSignature(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
function checkedUid():number{
    const uid=process.getuid?.();
    if(uid===undefined)throw new Error('Unsupported private IPC platform');
    return uid;
}
function privateDir(path:string):void{
    const s=lstatSync(path);
    if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==checkedUid()||(s.mode&0o777)!==0o700)
        throw new Error('Unsafe management IPC directory');
}
function privateFile(path:string,maximum:number):Buffer{
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
        const s=fstatSync(fd);
        if(!s.isFile()||s.uid!==checkedUid()||s.nlink!==1||(s.mode&0o077)!==0||
           s.size>maximum||s.size<1)throw new Error('Unsafe management IPC state file');
        const raw=Buffer.alloc(maximum+1);
        let offset=0;
        while(offset<raw.length){
            const n=readSync(fd,raw,offset,raw.length-offset,null);
            if(!n)break;offset+=n;
        }
        if(offset>maximum)throw new Error('Oversized management IPC state');
        return raw.subarray(0,offset);
    }finally{closeSync(fd);}
}
function syncDirectory(path:string):void{
    const d=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY);
    try{fsyncSync(d);}finally{closeSync(d);}
}
export function readIpcKey(path:string):Buffer{
    privateDir(dirname(path));
    const raw=privateFile(path,65);
    const text=raw.toString('ascii');
    if(!/^[a-f0-9]{64}\n?$/.test(text)|| (raw.length!==64&&raw.length!==65)||
       !raw.equals(Buffer.from(text,'ascii')))throw new Error('Invalid management IPC key');
    return Buffer.from(text.slice(0,64),'hex');
}
function plain(v:unknown):v is Record<string,unknown>{
    return !!v&&typeof v==='object'&&!Array.isArray(v)&&
        (Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
}
function exact(v:Record<string,unknown>,keys:string[]):boolean{
    return Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
const SNAPSHOT_KEYS=['nodeUuid','address','port','enabled','pin','generation','mode'];
const MODES=new Set(['unmanaged','invalid','manual','direct','reverse']);
function safeSnapshot(v:unknown):v is Snapshot{
    return plain(v)&&exact(v,SNAPSHOT_KEYS)&&isUuid(v.nodeUuid)&&
        typeof v.address==='string'&&v.address.length<=253&&v.address.length>0&&
        !/[\x00-\x1f\x7f]/.test(v.address)&&
        (v.port===null||typeof v.port==='number'&&Number.isInteger(v.port)&&v.port>=1&&v.port<=65535)&&
        typeof v.enabled==='boolean'&&(v.pin===null||isPin(v.pin))&&
        (v.generation===null||safeGeneration(v.generation))&&typeof v.mode==='string'&&MODES.has(v.mode);
}
function sameSnapshot(a:Snapshot,b:Snapshot):boolean{
    return SNAPSHOT_KEYS.every(k=>a[k as keyof Snapshot]===b[k as keyof Snapshot]);
}
const HEALTH=new Set<HealthState>(['verified','unreachable','identity_error','auth_error','unknown']);
function validRoute(v:unknown):v is SelectedRoute{return v==='direct'||v==='reverse';}
export interface ManagedIpcBackend {
    managedGuardVersion():string;
    managedSnapshot(nodeUuid:string):Promise<Snapshot|null>;
    managedProbe(snapshot:Snapshot,route:SelectedRoute):Promise<{health:HealthState;proof?:object}>;
    managedCompareAndSet(snapshot:Snapshot,target:SelectedRoute,proof:object):Promise<boolean>;
}
type IpcBackend=ManagedIpcBackend|DiagnosticManager|LegacyRotationManager;
function legacyBackend(value:IpcBackend):value is LegacyRotationManager{return value instanceof LegacyRotationManager&&value.legacyVersion()===LEGACY_VERSION;}
function diagnosticBackend(value:IpcBackend):value is DiagnosticManager{
    return value instanceof DiagnosticManager&&value.diagnosticVersion()===DIAGNOSTIC_VERSION;
}
function supportedBackend(value:IpcBackend):boolean{
    return legacyBackend(value)||diagnosticBackend(value)||('managedGuardVersion' in value&&value.managedGuardVersion()===MANAGED_ROUTE_GUARD_VERSION);
}
type ErrorCode='invalid'|'replay'|'proof_invalid'|'busy'|'outcome_unknown';
interface Result {
    status:number;
    body:{ok:true;result:unknown}|{ok:false;error:ErrorCode};
}
const good=(result:unknown):Result=>({status:200,body:{ok:true,result}});
const bad=(status:number,error:ErrorCode):Result=>({status,body:{ok:false,error}});

/** Durable replay prevention. Consumes the nonce before ANY operation,
 * including malformed authenticated JSON. No live-entry eviction. Wall clock
 * rollback fails closed until clock catches up. Single designated process. */
class Nonces {
    #entries=new Map<string,number>();
    #lastObserved=0;
    constructor(private readonly file:string){
        privateDir(dirname(file));
        // lstat also catches a dangling symlink, unlike existsSync.
        try{lstatSync(file);}catch(error){
            if((error as NodeJS.ErrnoException).code==='ENOENT')return;
            throw error;
        }
        const obj:unknown=JSON.parse(privateFile(file,512*1024).toString('utf8'));
        if(!plain(obj)||!exact(obj,['version','lastObserved','entries'])||obj.version!==1||
           typeof obj.lastObserved!=='number'||!Number.isSafeInteger(obj.lastObserved)||obj.lastObserved<0||
           !Array.isArray(obj.entries)||obj.entries.length>MAX_NONCES)throw new Error('Invalid nonce state');
        this.#lastObserved=obj.lastObserved;
        for(const entry of obj.entries){
            if(!Array.isArray(entry)||entry.length!==2||!isNonce(entry[0])||
               typeof entry[1]!=='number'||!Number.isSafeInteger(entry[1])||entry[1]<0||
               this.#entries.has(entry[0]))throw new Error('Invalid nonce state');
            this.#entries.set(entry[0],entry[1]);
        }
    }
    consume(nonce:string,now:number):'accepted'|'replay'|'busy'{
        if(!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-NONCE_TTL_MS||now<this.#lastObserved)return 'busy';
        for(const [key,expiry] of this.#entries)if(expiry<now)this.#entries.delete(key);
        if(this.#entries.has(nonce))return 'replay';
        if(this.#entries.size>=MAX_NONCES)return 'busy';
        this.#entries.set(nonce,now+NONCE_TTL_MS);
        this.#lastObserved=now;
        const temp=join(dirname(this.file),'.nonce-'+randomBytes(16).toString('hex'));
        let fd:number|undefined;
        try{
            fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
            fchmodSync(fd,0o600);
            writeFileSync(fd,JSON.stringify({version:1,lastObserved:this.#lastObserved,entries:[...this.#entries]}));
            fsyncSync(fd);closeSync(fd);fd=undefined;
            renameSync(temp,this.file);syncDirectory(dirname(this.file));
            return 'accepted';
        }catch{
            if(fd!==undefined)closeSync(fd);
            try{unlinkSync(temp);}catch{/* preserve existing durable state */}
            // Keep in-memory nonce consumed. No dispatch on partial persist.
            return 'busy';
        }
    }
}
interface ProbeProof {snapshot:Snapshot;route:SelectedRoute;proof:object;expires:number;}
class Protocol {
    readonly #proofs=new Map<string,ProbeProof>();
    constructor(private readonly backend:IpcBackend,private readonly monotonic=()=>performance.now(),private readonly lifecycle?:LifecycleManager){}
    private purge():void{
        const now=this.monotonic();
        for(const [id,p] of this.#proofs)if(p.expires<now)this.#proofs.delete(id);
    }
    async dispatch(input:unknown):Promise<Result>{
        if(!plain(input)||!isUuid(input.nodeUuid))return bad(400,'invalid');
        const uuid=input.nodeUuid;
        if(legacyBackend(this.backend)){
            try{
                if(input.action==='legacy.snapshot'&&exact(input,['action','nodeUuid','operationId'])&&isNonce(input.operationId))
                    return good(await this.backend.snapshot(uuid,input.operationId));
                const action=typeof input.action==='string'?input.action.slice(7):'';
                if(typeof input.action==='string'&&input.action.startsWith('legacy.')&&['begin','commit','beginRollback','cancel','finishRollback'].includes(action)&&
                    exact(input,['action','nodeUuid','operationId','attestationId'])&&isNonce(input.operationId)&&isNonce(input.attestationId))
                    return good(await this.backend.mutate(uuid,input.operationId,action as 'begin'|'commit'|'beginRollback'|'cancel'|'finishRollback',input.attestationId));
                return bad(400,'invalid');
            }catch{return bad(503,'outcome_unknown');}
        }
        if(diagnosticBackend(this.backend)){
            // Separate narrow dispatch: never reach route/lifecycle/CAS branches.
            try{
                if(input.action==='diagnostic.snapshot'&&exact(input,['action','nodeUuid']))
                    return good(await this.backend.diagnosticSnapshot(uuid));
                if(input.action==='diagnostic.inspect'&&exact(input,['action','nodeUuid','attestationId'])&&isNonce(input.attestationId))
                    return good(await this.backend.diagnosticInspect(uuid,input.attestationId));
                return bad(400,'invalid');
            }catch{return bad(503,'outcome_unknown');}
        }
        if(typeof input.action==='string'&&input.action.startsWith('lifecycle.')){
            if(!this.lifecycle)return bad(400,'invalid');
            if(input.action==='lifecycle.snapshot'?!exact(input,['action','nodeUuid']):
              !['lifecycle.enroll','lifecycle.detach','lifecycle.bootstrap'].includes(input.action)||
              !exact(input,['action','nodeUuid','attestationId'])||!isNonce(input.attestationId))return bad(400,'invalid');
            try{return good(await dispatchLifecycle(this.lifecycle,input));}
            catch{return bad(503,'outcome_unknown');}
        }
        if(input.action==='snapshot'){
            if(!exact(input,['action','nodeUuid']))return bad(400,'invalid');
            try{
                const actual=await this.backend.managedSnapshot(uuid);
                if(actual!==null&&(!safeSnapshot(actual)||actual.nodeUuid!==uuid))return bad(503,'outcome_unknown');
                return good(actual);
            }catch{return bad(503,'outcome_unknown');}
        }
        if(input.action==='probe'){
            if(!exact(input,['action','nodeUuid','expected','route'])||!safeSnapshot(input.expected)||
               input.expected.nodeUuid!==uuid||!validRoute(input.route))return bad(400,'invalid');
            this.purge();
            if(this.#proofs.size>=MAX_PROOFS)return bad(503,'busy');
            try{
                const actual=await this.backend.managedSnapshot(uuid);
                if(actual===null)return good({health:'unknown'});
                if(!safeSnapshot(actual)||actual.nodeUuid!==uuid)return bad(503,'outcome_unknown');
                if(!sameSnapshot(actual,input.expected))return good({health:'unknown'});
                const result=await this.backend.managedProbe(actual,input.route);
                if(!result||!HEALTH.has(result.health))return bad(503,'outcome_unknown');
                if(result.health!=='verified')return good({health:result.health});
                if(!result.proof||typeof result.proof!=='object')return bad(503,'outcome_unknown');
                // Another concurrent probe may have filled the cache meanwhile.
                this.purge();
                if(this.#proofs.size>=MAX_PROOFS)return bad(503,'busy');
                let id:string;
                do{id=randomBytes(16).toString('hex');}while(this.#proofs.has(id));
                this.#proofs.set(id,{snapshot:Object.freeze({...actual}),route:input.route,
                    proof:result.proof,expires:this.monotonic()+PROOF_TTL_MS});
                return good({health:'verified',proofId:id});
            }catch{return bad(503,'outcome_unknown');}
        }
        if(input.action==='cas'){
            if(!exact(input,['action','nodeUuid','target','proofId'])||!validRoute(input.target)||
               !isNonce(input.proofId))return bad(400,'invalid');
            this.purge();
            const p=this.#proofs.get(input.proofId);
            this.#proofs.delete(input.proofId); // one-use, before any async call
            if(!p||p.snapshot.nodeUuid!==uuid||p.route!==input.target||p.expires<this.monotonic())
                return bad(409,'proof_invalid');
            try{
                const committed=await this.backend.managedCompareAndSet(p.snapshot,p.route,p.proof);
                if(typeof committed!=='boolean')return bad(503,'outcome_unknown');
                return good({committed});
            }catch{return bad(503,'outcome_unknown');}
        }
        return bad(400,'invalid');
    }
}
type SignedRequest={timestamp:string;nonce:string;body:Buffer};
function onlyHeader(req:http.IncomingMessage,name:string):string|undefined{
    const matches:string[]=[];
    for(let i=0;i<req.rawHeaders.length;i+=2){
        if(req.rawHeaders[i].toLowerCase()===name)matches.push(req.rawHeaders[i+1]);
    }
    return matches.length===1?matches[0]:undefined;
}
function anyHeader(req:http.IncomingMessage,name:string):boolean{
    return req.rawHeaders.some((v,i)=>i%2===0&&v.toLowerCase()===name);
}
async function authenticate(req:http.IncomingMessage,key:Buffer,clock:()=>number):Promise<SignedRequest|null>{
    if(req.method!=='POST'||req.url!==IPC_REQUEST_PATH||req.httpVersion!=='1.1'||
       onlyHeader(req,'content-type')!=='application/json'||onlyHeader(req,'connection')!=='close'||
       anyHeader(req,'transfer-encoding')||anyHeader(req,'expect')||anyHeader(req,'upgrade'))return null;
    const length=onlyHeader(req,'content-length'),timestamp=onlyHeader(req,'x-rwx-timestamp'),
        nonce=onlyHeader(req,'x-rwx-nonce'),signature=onlyHeader(req,'x-rwx-signature');
    if(!length||!/^(?:0|[1-9][0-9]{0,4})$/.test(length)||String(Number(length))!==length||
        Number(length)>MAX_BODY||!timestamp||!/^[0-9]{1,16}$/.test(timestamp)||
        String(Number(timestamp))!==timestamp||!Number.isSafeInteger(Number(timestamp))||
        Math.abs(Math.floor(clock()/1000)-Number(timestamp))>30||!isNonce(nonce)||!isSignature(signature))return null;
    const parts:Buffer[]=[];
    let size=0;
    try{
        for await(const part of req){
            const buf=Buffer.isBuffer(part)?part:Buffer.from(part);
            size+=buf.length;
            if(size>Number(length)||size>MAX_BODY)return null;
            parts.push(buf);
        }
    }catch{return null;}
    if(size!==Number(length)||Math.abs(Math.floor(clock()/1000)-Number(timestamp))>30)return null;
    const body=Buffer.concat(parts);
    return signatureMatches(signature,signRequest(key,timestamp,nonce,body))?{timestamp,nonce,body}:null;
}
function send(res:http.ServerResponse,result:Result,key?:Buffer,request?:SignedRequest){
    // Strict deterministic framing for bounded host parser. No raw proxy URI,
    // error details or credentials; only the explicit protocol result.
    let actual=result;
    let body=Buffer.from(JSON.stringify(actual.body),'utf8');
    if(body.length>MAX_BODY){actual=bad(503,'outcome_unknown');body=Buffer.from(JSON.stringify(actual.body),'utf8');}
    const headers:Record<string,string>={'Content-Length':String(body.length),
        'Content-Type':'application/json','Connection':'close'};
    if(key&&request){
        headers['X-Rwx-Nonce']=request.nonce;
        headers['X-Rwx-Signature']=signResponse(key,request.timestamp,request.nonce,actual.status,body);
    }
    res.shouldKeepAlive=false;
    res.writeHead(actual.status,headers);res.end(body);
}

/** Internal authenticated protocol, deliberately has no listen method.
 * A synthetic local HTTP fixture can exercise its exact framing without
 * substituting TCP for the production Unix-only listener. */
export class ManagedRouteProtocolEndpoint {
    readonly #key:Buffer;
    readonly #protocol:Protocol;
    readonly #nonces:Nonces;
    readonly #active=new Set<Promise<void>>();
    #closed=false;
    constructor(backend:IpcBackend,nonceFile:string,key:Buffer,
                private readonly clock=Date.now,monotonic=()=>performance.now(),lifecycle?:LifecycleManager){
        if(!Buffer.isBuffer(key)||key.length!==32||
           !supportedBackend(backend) || ((diagnosticBackend(backend)||legacyBackend(backend))&&lifecycle!==undefined))
            throw new Error('Unsupported management IPC backend');
        privateDir(dirname(nonceFile));
        this.#key=Buffer.from(key);
        this.#nonces=new Nonces(nonceFile);
        this.#protocol=new Protocol(backend,monotonic,lifecycle);
    }
    handle(req:http.IncomingMessage,res:http.ServerResponse):void{
        const pending=this.handleOne(req,res);
        this.#active.add(pending);
        void pending.finally(()=>this.#active.delete(pending)).catch(()=>{});
    }
    private async handleOne(req:http.IncomingMessage,res:http.ServerResponse){
        let signed:SignedRequest|null=null;
        try{
            signed=await authenticate(req,this.#key,this.clock);
            if(!signed){send(res,bad(401,'invalid'));return;}
            if(this.#closed){send(res,bad(503,'busy'),this.#key,signed);return;}
            const consumed=this.#nonces.consume(signed.nonce,this.clock());
            if(consumed!=='accepted'){
                send(res,bad(consumed==='replay'?409:503,consumed),this.#key,signed);
                return;
            }
            let input:unknown;
            try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(signed.body));}
            catch{send(res,bad(400,'invalid'),this.#key,signed);return;}
            send(res,await this.#protocol.dispatch(input),this.#key,signed);
        }catch{
            if(!res.headersSent&&!res.destroyed){
                send(res,bad(signed?503:401,signed?'outcome_unknown':'invalid'),signed?this.#key:undefined,signed??undefined);
            }else res.destroy();
        }
    }
    async close():Promise<void>{
        this.#closed=true;
        await Promise.allSettled([...this.#active]);
        this.#key.fill(0);
    }
}

/** Explicit-only Unix server. Fixture may pass its own root-private temp path.
 * Production factory below mandates root, exact path and verified fleet gate. */
export class ManagedRouteIpcServer {
    readonly #key:Buffer;
    readonly #server:http.Server;
    #endpoint:ManagedRouteProtocolEndpoint|null=null;
    #lock:{path:string;ino:number;dev:number}|null=null;
    #started=false;
    #closed=false;
    constructor(private readonly backend:IpcBackend,private readonly socketPath:string,
                key:Buffer,private readonly clock=Date.now,private readonly monotonic=()=>performance.now(),private readonly lifecycle?:LifecycleManager){
        if(!isAbsolute(socketPath)||!Buffer.isBuffer(key)||key.length!==32||
           !supportedBackend(backend) || ((diagnosticBackend(backend)||legacyBackend(backend))&&lifecycle!==undefined))
            throw new Error('Unsupported management IPC backend');
        privateDir(dirname(socketPath));
        this.#key=Buffer.from(key);
        this.#server=http.createServer({maxHeaderSize:4096,headersTimeout:3000,
            requestTimeout:5000,connectionsCheckingInterval:1000,keepAliveTimeout:1},(req,res)=>{
                if(!this.#endpoint){send(res,bad(503,'busy'));return;}
                this.#endpoint.handle(req,res);
            });
        this.#server.maxConnections=MAX_CONNECTIONS;
        this.#server.maxRequestsPerSocket=1;
        this.#server.timeout=35000;
        this.#server.on('clientError',(_error,socket)=>socket.destroy());
        this.#server.on('checkContinue',(_req,res)=>{send(res,bad(401,'invalid'));});
        this.#server.on('checkExpectation',(_req,res)=>{send(res,bad(401,'invalid'));});
        this.#server.on('upgrade',(_req,socket)=>socket.destroy());
        this.#server.on('connect',(_req,socket)=>socket.destroy());
    }

    private acquireLock():void{
        const path=join(dirname(this.socketPath),'listener.lock');
        const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
        try{
            fchmodSync(fd,0o600);
            const stat=fstatSync(fd);
            this.#lock={path,ino:stat.ino,dev:stat.dev};
            writeFileSync(fd,String(process.pid)+'\n');
            fsyncSync(fd);syncDirectory(dirname(path));
        }finally{closeSync(fd);}
    }
    private releaseLock():void{
        const lock=this.#lock;
        this.#lock=null;
        if(!lock)return;
        // Never unlink a path replaced by another process/provisioner.
        const stat=lstatSync(lock.path);
        if(!stat.isFile()||stat.uid!==checkedUid()||stat.ino!==lock.ino||stat.dev!==lock.dev)
            throw new Error('Management IPC lock changed');
        unlinkSync(lock.path);syncDirectory(dirname(lock.path));
    }

    async start():Promise<void>{
        if(this.#started||this.#closed)throw new Error('Management IPC already started or closed');
        privateDir(dirname(this.socketPath));
        // Lock before loading the durable nonce file, not during construction.
        // Another process may have advanced replay state before our start.
        this.acquireLock();
        try{
            this.#endpoint=new ManagedRouteProtocolEndpoint(this.backend,join(dirname(this.socketPath),'nonce-state.json'),this.#key,this.clock,this.monotonic,this.lifecycle);
            try{lstatSync(this.socketPath);throw new Error('Management IPC socket path already exists');}
            catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
            // No unlink of stale paths. Provisioner must verify old server stopped.
            await new Promise<void>((resolve,reject)=>{
                const fail=()=>reject(new Error('Management IPC bind failed'));
                this.#server.once('error',fail);
                this.#server.listen(this.socketPath,()=>{this.#server.off('error',fail);resolve();});
            });
            try{
                await chmod(this.socketPath,0o600);
                const stat=await lstat(this.socketPath);
                if(!stat.isSocket()||stat.uid!==checkedUid()||(stat.mode&0o777)!==0o600)
                    throw new Error('Unsafe management IPC socket');
                this.#started=true;
            }catch(error){await new Promise<void>(resolve=>this.#server.close(()=>resolve()));throw error;}
        }catch(error){await this.#endpoint?.close();this.#endpoint=null;this.releaseLock();throw error;}
    }

    async close():Promise<void>{
        this.#closed=true;
        if(this.#started){
            this.#server.closeAllConnections();
            await new Promise<void>(resolve=>this.#server.close(()=>resolve()));
        }
        // A CAS may still be finishing after client disconnected. Do not
        // release the singleton lock or wipe key until all handlers settled.
        await this.#endpoint?.close();this.#endpoint=null;
        this.#started=false;this.#key.fill(0);this.releaseLock();
    }

}

/** Production gate requires actual writer admission authority in addition to
 * the approved fleet attestation. The staged authority currently refuses. This
 * checks the exact role/hash/guard/queue/mount predicate but does not acquire
 * that attestation. Never call at module bootstrap; no TCP alternative. */
export async function openVerifiedManagedIpc(backend:ManagedIpcBackend,attestation:FleetAttestation,lifecycle?:LifecycleManager){
    assertRuntimeWriterFenceQualified();
    if(checkedUid()!==0||!fleetCanEnroll(attestation)||
       backend.managedGuardVersion()!==MANAGED_ROUTE_GUARD_VERSION)
        throw new Error('Management IPC fleet verification required');
    privateDir('/run/remnawave-management');
    privateDir(IPC_DIRECTORY);
    const key=readIpcKey(IPC_KEY_PATH);
    try{
        const listener=new ManagedRouteIpcServer(backend,IPC_PATH,key,Date.now,undefined,lifecycle);
        await listener.start();
        return listener;
    }finally{key.fill(0);}
}

/** Explicit private diagnostic-only listener. Different directory, key,
 * nonce and lock from management CAS. No lifecycle argument or route backend.
 * Caller must consume independent process-bound diagnostic approval first. */
export async function openReadOnlyDiagnosticIpc(backend:DiagnosticManager){
    if(checkedUid()!==0||!diagnosticBackend(backend))throw Error('Diagnostic commissioning refused');
    const directory='/run/remnawave-management/diagnostics';
    privateDir('/run/remnawave-management');privateDir(directory);
    const key=readIpcKey(join(directory,'hmac.key'));
    try{const listener=new ManagedRouteIpcServer(backend,join(directory,'management.sock'),key);await listener.start();return listener;}
    finally{key.fill(0);}
}

/** Exact private-only socket. No default caller; the approved legacy session
 * must be independently bound to worker admission/boot, target & backup. */
export async function openVerifiedLegacyIpc(backend:LegacyRotationManager,attestation:FleetAttestation):Promise<ManagedRouteIpcServer>{
    // The existing writer/boot gate currently refuses. Do not remove it or
    // use a diagnostic-only fleet witness to activate mutation.
    assertRuntimeWriterFenceQualified();
    if(checkedUid()!==0||!legacyBackend(backend)||!fleetCanEnroll(attestation))throw Error('Legacy commissioning refused');
    const directory='/run/remnawave-management/legacy-ipc';
    privateDir('/run/remnawave-management');privateDir(directory);
    const key=readIpcKey(join(directory,'hmac.key'));
    try{const listener=new ManagedRouteIpcServer(backend,join(directory,'management.sock'),key);await listener.start();return listener;}
    finally{key.fill(0);}
}
