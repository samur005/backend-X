/** Synthetic standalone fixture only. No DB, SSH, nodes, external TCP or
 * production entrypoint. Requires a private root directory + explicit sentinel. */
import fs from 'node:fs';
import { basename,isAbsolute,join } from 'node:path';
import type { Snapshot, SelectedRoute, HealthState } from './managed-route-core';
import { ManagedRouteIpcServer, ManagedIpcBackend, readIpcKey } from './managed-route-ipc';
import { MANAGED_ROUTE_GUARD_VERSION } from './managed-fleet-preflight';

const FIXTURE_UUID='ce0b5ad0-8059-4cdd-9370-e71b5e32c3de';
const PIN='a'.repeat(64);
const initial:Snapshot=Object.freeze({nodeUuid:FIXTURE_UUID,address:'node.example.net',port:2222,
    enabled:true,pin:PIN,generation:'7',mode:'direct'});
function same(a:Snapshot,b:Snapshot):boolean {
    return a.nodeUuid===b.nodeUuid&&a.address===b.address&&a.port===b.port&&a.enabled===b.enabled&&
        a.pin===b.pin&&a.generation===b.generation&&a.mode===b.mode;
}
class SyntheticBackend implements ManagedIpcBackend{
    #state=initial;
    #proofs=new WeakMap<object,{snapshot:Snapshot;route:SelectedRoute}>();
    managedGuardVersion(){return MANAGED_ROUTE_GUARD_VERSION;}
    async managedSnapshot(uuid:string){return uuid===FIXTURE_UUID?this.#state:null;}
    async managedProbe(snapshot:Snapshot,route:SelectedRoute):Promise<{health:HealthState;proof?:object}>{
        if(!same(snapshot,this.#state))return {health:'unknown'};
        const proof=Object.freeze({});
        this.#proofs.set(proof,{snapshot,route});
        return {health:'verified',proof};
    }
    async managedCompareAndSet(snapshot:Snapshot,target:SelectedRoute,proof:object){
        const p=this.#proofs.get(proof);this.#proofs.delete(proof);
        if(!p||p.route!==target||!same(p.snapshot,snapshot)||!same(snapshot,this.#state)||
           snapshot.mode===target)return false;
        this.#state=Object.freeze({...snapshot,mode:target,generation:(BigInt(snapshot.generation!)+1n).toString()});
        return true;
    }
}
async function main(){
    const directory=process.argv[3];
    if(process.getuid?.()!==0||process.argv.length!==4||process.argv[2]!=='--fixture-dir'||
       !directory||!isAbsolute(directory)||!/^rwx-management-ipc-fixture-[0-9a-f]{8,32}$/.test(basename(directory)))
        throw new Error('Fixture-only root private directory required');
    const ds=fs.lstatSync(directory);
    if(!ds.isDirectory()||ds.uid!==0||(ds.mode&0o777)!==0o700||ds.isSymbolicLink())
        throw new Error('Unsafe fixture directory');
    const sentinel=join(directory,'FIXTURE_ONLY');
    const ss=fs.lstatSync(sentinel);
    if(!ss.isFile()||ss.uid!==0||(ss.mode&0o077)!==0||ss.nlink!==1||
       ss.size!==30||fs.readFileSync(sentinel,'utf8')!=='rwx-management-ipc-fixture-v1\n')
        throw new Error('Missing fixture-only sentinel');
    const key=readIpcKey(join(directory,'hmac.key'));
    const listener=new ManagedRouteIpcServer(new SyntheticBackend(),join(directory,'management.sock'),key);
    key.fill(0);
    await listener.start();
    console.log('RWX_IPC_SYNTHETIC_FIXTURE_READY');
    let closing=false;
    const stop=async()=>{
        if(closing)return;closing=true;
        await listener.close();
        console.log('RWX_IPC_SYNTHETIC_FIXTURE_STOPPED');
    };
    process.on('SIGTERM',()=>{void stop();});
    process.on('SIGINT',()=>{void stop();});
}
void main().catch(()=>{console.error('Synthetic IPC fixture failed');process.exitCode=1;});
