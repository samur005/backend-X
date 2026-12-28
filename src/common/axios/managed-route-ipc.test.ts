import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import { mkdtempSync, lstatSync, chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { Snapshot, SelectedRoute, HealthState } from './managed-route-core';
import { MANAGED_ROUTE_GUARD_VERSION } from './managed-fleet-preflight';
import { ManagedRouteIpcServer, ManagedIpcBackend, signRequest, signResponse,
    IPC_REQUEST_PATH,readIpcKey,openVerifiedManagedIpc,ManagedRouteProtocolEndpoint } from './managed-route-ipc';

const UUID='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de';
const PIN='a'.repeat(64);
const AUTHKEY=Buffer.from('1'.repeat(64),'hex');
const START=1_800_000_000_000;
const NONCE='2'.repeat(32);
const initial:Snapshot=Object.freeze({nodeUuid:UUID,address:'node.example.net',port:2222,
    enabled:true,pin:PIN,generation:'7',mode:'direct'});
class Fake implements ManagedIpcBackend{
    snapshot:Snapshot|null=initial;
    snapshots=0;probes=0;writes=0;
    health:HealthState='verified';throwCas=false;
    proofs=new WeakSet<object>();
    managedGuardVersion(){return MANAGED_ROUTE_GUARD_VERSION;}
    async managedSnapshot(uuid:string){assert.equal(uuid,UUID);this.snapshots++;return this.snapshot;}
    async managedProbe(snapshot:Snapshot,route:SelectedRoute){
        assert.equal(snapshot.nodeUuid,UUID);assert.ok(route==='direct'||route==='reverse');this.probes++;
        if(this.health!=='verified')return {health:this.health};
        const proof=Object.freeze({real:randomBytes(8).toString('hex')});
        this.proofs.add(proof);return {health:this.health,proof};
    }
    async managedCompareAndSet(snapshot:Snapshot,target:SelectedRoute,proof:object){
        assert.ok(this.proofs.has(proof));this.proofs.delete(proof);
        if(this.throwCas){this.writes++;throw new Error('do not leak socks5h://private:secret@host');}
        if(this.snapshot?.generation!==snapshot.generation)return false;
        this.writes++;
        this.snapshot=Object.freeze({...snapshot,mode:target,generation:String(Number(snapshot.generation)+1)});
        return true;
    }
}
type WireResult={status:number;raw:Buffer;headers:http.IncomingHttpHeaders;response:any};
function call(path:string,body:Buffer,options:{nonce?:string;time?:number;key?:Buffer;signature?:string;method?:string;
    reqPath?:string;headers?:Record<string,string|string[]>;verify?:boolean}={}):Promise<WireResult>{
    const time=String(Math.floor((options.time??START)/1000));
    const nonce=options.nonce??randomBytes(16).toString('hex');
    const key=options.key??AUTHKEY;
    const signature=options.signature??signRequest(key,time,nonce,body);
    return new Promise((resolve,reject)=>{
        const transport=path.startsWith('fixture:')?{host:'127.0.0.1',port:Number(path.slice(8))}:{socketPath:path};
        const req=http.request({...transport,method:options.method??'POST',path:options.reqPath??IPC_REQUEST_PATH,
            headers:{'Content-Type':'application/json','Content-Length':String(body.length),'Connection':'close',
                'X-Rwx-Timestamp':time,'X-Rwx-Nonce':nonce,'X-Rwx-Signature':signature,...(options.headers??{})}},res=>{
            const chunks:Buffer[]=[];res.on('data',d=>chunks.push(d));
            res.on('end',()=>{
                try{
                    const raw=Buffer.concat(chunks),status=res.statusCode!;
                    assert.equal(res.headers['content-type'],'application/json');
                    assert.equal(res.headers['content-length'],String(raw.length));
                    assert.equal(res.headers.connection,'close');
                    assert.equal(res.headers['transfer-encoding'],undefined);
                    if(options.verify!==false){
                        assert.equal(res.headers['x-rwx-nonce'],nonce);
                        assert.equal(res.headers['x-rwx-signature'],signResponse(key,time,nonce,status,raw));
                    }
                    const rawNames=res.rawHeaders.filter((_v,i)=>i%2===0).map(k=>k.toLowerCase());
                    assert.equal(rawNames.length,new Set(rawNames).size);
                    resolve({status,raw,headers:res.headers,response:JSON.parse(raw.toString())});
                }catch(e){reject(e);}
            });
            res.once('error',reject);
        });
        req.setTimeout(4000,()=>req.destroy(new Error('fixture timeout')));
        req.once('error',reject);req.end(body);
    });
}
const json=(value:unknown)=>Buffer.from(JSON.stringify(value),'utf8');

/** Local-only fixture verifies exact HTTP framing with the same handler.
 * Production ManagedRouteIpcServer never exposes TCP. */
class LoopbackFixture {
    readonly endpoint:ManagedRouteProtocolEndpoint;
    readonly server:http.Server;
    path='';
    constructor(backend:Fake,dir:string,clock=()=>START,monotonic=()=>1000){
        this.endpoint=new ManagedRouteProtocolEndpoint(backend,join(dir,'nonce-state.json'),AUTHKEY,clock,monotonic);
        this.server=http.createServer((req,res)=>this.endpoint.handle(req,res));
        this.server.maxRequestsPerSocket=1;
    }
    async start(){
        await new Promise<void>((resolve,reject)=>{
            this.server.once('error',reject);this.server.listen(0,'127.0.0.1',()=>resolve());
        });
        this.path='fixture:'+String((this.server.address() as net.AddressInfo).port);
    }
    async close(){this.server.closeAllConnections();if(this.server.listening)await new Promise<void>(resolve=>this.server.close(()=>resolve()));await this.endpoint.close();}
}
async function fixture(fn:(f:{path:string;dir:string;backend:Fake;server:LoopbackFixture;advance:(ms:number)=>void;time:()=>number})=>Promise<void>){
    const dir=mkdtempSync(join(tmpdir(),'rwx-ipc-test-'));chmodSync(dir,0o700);
    const backend=new Fake();let clock=START,monotonic=1000;
    const server=new LoopbackFixture(backend,dir,()=>clock,()=>monotonic);
    try{
        await server.start();
        await fn({path:server.path,dir,backend,server,advance:ms=>{clock+=ms;monotonic+=ms;},time:()=>clock});
    }finally{
        await server.close();
        rmSync(dir,{recursive:true,force:true});
    }
}
const probePayload=(expected:Snapshot=initial,route:SelectedRoute='reverse')=>({action:'probe',nodeUuid:UUID,expected,route});

test('framing matches independent HMAC expression, no terminal newline',()=>{
    const body=json({action:'snapshot',nodeUuid:UUID});
    const timestamp=String(START/1000);
    const sha=createHash('sha256').update(body).digest('hex');
    // Known vector also computed by host-side language in interoperability check.
    assert.equal(signRequest(AUTHKEY,timestamp,NONCE,body),
        '29e2d1396072833ae8dd60d631e017d1cc07b7917151d6508e5c8c19ae5ac051');
    assert.equal(sha.length,64);
});

test('synthetic loopback HTTP framing mutually authenticated snapshot, probe and CAS, proof consumed once',async()=>{
    await fixture(async({path,backend,dir})=>{
        const s=await call(path,json({action:'snapshot',nodeUuid:UUID}));
        assert.deepEqual(s.response,{ok:true,result:initial});
        const p=await call(path,json(probePayload()));
        assert.match(p.response.result.proofId,/^[0-9a-f]{32}$/);
        assert.equal(p.response.result.health,'verified');
        const c=await call(path,json({action:'cas',nodeUuid:UUID,target:'reverse',proofId:p.response.result.proofId}));
        assert.deepEqual(c.response,{ok:true,result:{committed:true}});
        assert.equal(backend.writes,1);
        assert.equal((await call(path,json({action:'snapshot',nodeUuid:UUID}))).response.result.mode,'reverse');
        const duplicate=await call(path,json({action:'cas',nodeUuid:UUID,target:'reverse',proofId:p.response.result.proofId}));
        assert.equal(duplicate.status,409);assert.equal(duplicate.response.error,'proof_invalid');
        assert.equal(backend.writes,1);
        const nonceFile=join(dir,'nonce-state.json');
        assert.equal(lstatSync(nonceFile).mode&0o777,0o600);
        assert.ok(!readFileSync(nonceFile,'utf8').includes(AUTHKEY.toString('hex')));
    });
});
test('replay cache persistent across process-instance restart, same nonce never redispatches',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'rwx-ipc-restart-'));chmodSync(dir,0o700);
    const backend=new Fake();
    const first=new LoopbackFixture(backend,dir,()=>START);
    const request=json({action:'snapshot',nodeUuid:UUID});
    try{
        await first.start();
        assert.equal((await call(first.path,request,{nonce:NONCE})).status,200);
        assert.equal((await call(first.path,request,{nonce:NONCE})).response.error,'replay');
        await first.close();
        const second=new LoopbackFixture(backend,dir,()=>START+1000);
        try{
            await second.start();
            const r=await call(second.path,request,{nonce:NONCE,time:START+1000});
            assert.equal(r.status,409);assert.equal(r.response.error,'replay');
            assert.equal(backend.snapshots,1);
        }finally{await second.close();}
    }finally{await first.close();rmSync(dir,{recursive:true,force:true});}
});
test('wrong HMAC/stale timestamp/duplicate framing never reaches service',async()=>{
    await fixture(async({path,backend})=>{
        const cases:NonNullable<Parameters<typeof call>[2]>[]=[
            {key:Buffer.from('9'.repeat(64),'hex')},
            {time:START-31000},
            {time:START+31000},
            {signature:'0'.repeat(64)},
            {reqPath:'/v1/management?admin=true'},
            {method:'GET'},
            {headers:{'X-Rwx-Nonce':[NONCE,NONCE]}},
            {headers:{'Content-Type':'application/json; charset=utf-8'}},
            {headers:{'Connection':'keep-alive'}},
        ];
        for(const options of cases){
            const r=await call(path,json({action:'snapshot',nodeUuid:UUID}),{...options,verify:false});
            assert.equal(r.status,401);
            assert.equal(r.headers['x-rwx-signature'],undefined);
        }
        assert.equal(backend.snapshots,0);assert.equal(backend.writes,0);
    });
});
test('authenticated invalid body/extra fields/no caller URL or arbitrary action; nonce consumed',async()=>{
    await fixture(async({path,backend})=>{
        const invalids=[
            Buffer.from('{'),Buffer.from([0xff,0xff]),
            json({action:'snapshot',nodeUuid:UUID,proxyUrl:'socks5://evil'}),
            json({action:'probe',nodeUuid:UUID,expected:initial,route:'direct',url:'evil'}),
            json({action:'cas',nodeUuid:UUID,target:'reverse',proofId:'3'.repeat(32),expected:initial}),
            json({action:'exec',nodeUuid:UUID,cmd:'unsafe'}),
        ];
        for(const bad of invalids){assert.equal((await call(path,bad)).status,400);}
        const malformed=Buffer.from('{');
        const first=await call(path,malformed,{nonce:NONCE});assert.equal(first.status,400);
        const replay=await call(path,malformed,{nonce:NONCE});assert.equal(replay.status,409);
        assert.equal(backend.snapshots,0);assert.equal(backend.writes,0);assert.equal(backend.probes,0);
    });
});
test('probe mismatch/stale route and unknown health issue no proof; CAS requires exact target, expiration',async()=>{
    await fixture(async({path,backend,advance,time})=>{
        const stale={...initial,generation:'6'};
        assert.deepEqual((await call(path,json(probePayload(stale)))).response.result,{health:'unknown'});
        assert.equal(backend.probes,0);
        backend.health='identity_error';
        assert.deepEqual((await call(path,json(probePayload()))).response.result,{health:'identity_error'});
        backend.health='verified';
        let p=(await call(path,json(probePayload()))).response.result.proofId;
        let r=await call(path,json({action:'cas',nodeUuid:UUID,target:'direct',proofId:p}));
        assert.equal(r.response.error,'proof_invalid');
        r=await call(path,json({action:'cas',nodeUuid:UUID,target:'reverse',proofId:p}));
        assert.equal(r.response.error,'proof_invalid');
        p=(await call(path,json(probePayload()))).response.result.proofId;
        advance(30001);
        r=await call(path,json({action:'cas',nodeUuid:UUID,target:'reverse',proofId:p}),{time:time()});
        assert.equal(r.response.error,'proof_invalid');
        assert.equal(backend.writes,0);
    });
});
test('concurrent duplicate proof CAS at most once and ambiguous errors never expose raw exception',async()=>{
    await fixture(async({path,backend})=>{
        backend.throwCas=true;
        const p=(await call(path,json(probePayload()))).response.result.proofId;
        const cas=json({action:'cas',nodeUuid:UUID,target:'reverse',proofId:p});
        const results=await Promise.all([call(path,cas),call(path,cas)]);
        assert.deepEqual(results.map(r=>r.status).sort(),[409,503]);
        assert.equal(results.find(r=>r.status===503)?.response.error,'outcome_unknown');
        assert.ok(results.every(r=>!r.raw.toString().includes('private:secret')));
        assert.equal(backend.writes,1);
    });
});
test('wall clock rollback fails closed, no nonce execution',async()=>{
    await fixture(async({path,backend,advance,time})=>{
        assert.equal((await call(path,json({action:'snapshot',nodeUuid:UUID}))).status,200);
        advance(-1000);
        assert.equal((await call(path,json({action:'snapshot',nodeUuid:UUID}),{time:time()})).response.error,'busy');
        assert.equal(backend.snapshots,1);
    });
});
test('existing singleton lock is refused without removing it',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'rwx-ipc-lock-'));chmodSync(dir,0o700);
    const backend=new Fake(),path=join(dir,'management.sock'),lock=join(dir,'listener.lock');
    writeFileSync(lock,'fixture-existing',{mode:0o600});
    const server=new ManagedRouteIpcServer(backend,path,AUTHKEY,()=>START);
    try{await assert.rejects(server.start());assert.equal(readFileSync(lock,'utf8'),'fixture-existing');}
    finally{await server.close();rmSync(dir,{recursive:true,force:true});}
});
test('actual Unix socket mode, HMAC and singleton (skip only if environment denies Unix bind)',async context=>{
    const dir=mkdtempSync(join(tmpdir(),'rwx-ipc-uds-'));chmodSync(dir,0o700);
    const preliminary=net.createServer();
    try{
        try{
            await new Promise<void>((resolve,reject)=>{
                preliminary.once('error',reject);preliminary.listen(join(dir,'probe.sock'),()=>resolve());
            });
        }catch(error){
            if(['EPERM','EACCES'].includes((error as NodeJS.ErrnoException).code??'')){
                context.skip('environment denies Unix socket bind');return;
            }
            throw error;
        }
        await new Promise<void>(resolve=>preliminary.close(()=>resolve()));
        const backend=new Fake(),path=join(dir,'management.sock');
        const server=new ManagedRouteIpcServer(backend,path,AUTHKEY,()=>START);
        const duplicate=new ManagedRouteIpcServer(backend,path,AUTHKEY,()=>START);
        try{
            await server.start();assert.equal(lstatSync(path).mode&0o777,0o600);
            await assert.rejects(duplicate.start());
            assert.deepEqual((await call(path,json({action:'snapshot',nodeUuid:UUID}))).response,{ok:true,result:initial});
        }finally{await duplicate.close();await server.close();}
    }finally{
        if(preliminary.listening)await new Promise<void>(resolve=>preliminary.close(()=>resolve()));
        rmSync(dir,{recursive:true,force:true});
    }
});
test('private key file and stale private state guard; no auto-enable gate',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'rwx-ipc-key-'));chmodSync(dir,0o700);
    try{
        const path=join(dir,'hmac.key');
        writeFileSync(path,AUTHKEY.toString('hex')+'\n',{mode:0o600});
        assert.deepEqual(readIpcKey(path),AUTHKEY);
        chmodSync(path,0o644);assert.throws(()=>readIpcKey(path));
        chmodSync(path,0o600);
        writeFileSync(join(dir,'nonce-state.json'),'bad state',{mode:0o600});
        const server=new ManagedRouteIpcServer(new Fake(),join(dir,'management.sock'),AUTHKEY,()=>START);
        await assert.rejects(server.start());
        await server.close();
        await assert.rejects(openVerifiedManagedIpc(new Fake(),{} as never));
        assert.equal(fs.existsSync(join(dir,'management.sock')),false);
    }finally{rmSync(dir,{recursive:true,force:true});}
});

test('diagnostic endpoint cannot dispatch CAS/probe/enroll, only one-node read actions',async()=>{
    const {DiagnosticManager}=await import('./managed-diagnostics');
    const dir=mkdtempSync(join(tmpdir(),'rwx-diag-'));chmodSync(dir,0o700);
    const backend=new DiagnosticManager({readLifecycle:async()=>null,withLifecycleLocked:async()=>{throw Error('must not probe')}},
        {read:async()=>{throw Error('no attestation')}},{get:async()=>{throw Error('no broker')}},{probe:async()=>{throw Error('must not probe')}},UUID,START+100000,()=>START);
    const endpoint=new ManagedRouteProtocolEndpoint(backend,join(dir,'nonce-state.json'),AUTHKEY,()=>START);
    const server=http.createServer((req,res)=>endpoint.handle(req,res));
    try{
        await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());});
        const path='fixture:'+String((server.address() as net.AddressInfo).port);
        assert.deepEqual((await call(path,json({action:'diagnostic.snapshot',nodeUuid:UUID}))).response,{ok:true,result:null});
        for(const action of ['snapshot','probe','cas','lifecycle.snapshot','lifecycle.enroll','lifecycle.bootstrap','lifecycle.detach']){
            const r=await call(path,json({action,nodeUuid:UUID}));assert.equal(r.status,400);
        }
        assert.equal((await call(path,json({action:'diagnostic.inspect',nodeUuid:UUID,attestationId:'3'.repeat(32)}))).response.result.status,'refused');
    }finally{server.closeAllConnections();if(server.listening)await new Promise<void>(r=>server.close(()=>r()));await endpoint.close();rmSync(dir,{recursive:true,force:true});}
});
