/** Root-private explicitly commissioned API-only IPC. No public controller,
 * no default auto activation. Host creates marker before startup, and only
 * after actual fleet verification writes a one-use approval and sends SIGUSR2. */
import { Injectable,BeforeApplicationShutdown,Logger } from '@nestjs/common';
import { constants,closeSync,fsyncSync,fstatSync,linkSync,lstatSync,openSync,readFileSync,readSync,unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { AxiosService } from './axios.service';
import { assertRuntimeWriterFenceQualified } from '../management/local-admission';
import { Approval, approvalValid,parseStartTicks } from './managed-commissioning-proof';
import { IPC_DIRECTORY,openVerifiedManagedIpc,ManagedRouteIpcServer } from './managed-route-ipc';

const ROOT='/run/remnawave-management', MARKER=join(IPC_DIRECTORY,'commissioning-enabled');
const APPROVAL=join(IPC_DIRECTORY,'commissioning.json');
const ENTRYPOINT='/opt/app/dist/app.js';
function requireSafe(v:unknown):asserts v {if(!v)throw Error('Management commissioning refused');}
function privateDir(path:string){const s=lstatSync(path);requireSafe(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o777)===0o700);}
function readPrivate(path:string,maximum:number){
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
        const s=fstatSync(fd);requireSafe(s.isFile()&&s.uid===0&&s.nlink===1&&(s.mode&0o777)===0o600&&s.size>0&&s.size<=maximum);
        const buf=Buffer.alloc(maximum+1);let n=0;
        while(n<buf.length){const got=readSync(fd,buf,n,buf.length-n,null);if(!got)break;n+=got;}
        requireSafe(n<=maximum);
        return {raw:buf.subarray(0,n),dev:s.dev,ino:s.ino};
    }finally{closeSync(fd);}
}
async function entrypointDigest():Promise<string>{
    const s=lstatSync(ENTRYPOINT);requireSafe(s.isFile()&&s.uid===0&&(s.mode&0o022)===0&&s.size>0&&s.size<=256*1024*1024);
    const fd=openSync(ENTRYPOINT,constants.O_RDONLY|constants.O_NOFOLLOW);
    const current=fstatSync(fd);
    if(current.ino!==s.ino||current.dev!==s.dev||current.size!==s.size){closeSync(fd);throw Error('Management commissioning refused');}
    const hash=createHash('sha256');for await(const data of createReadStream(ENTRYPOINT,{fd,autoClose:true}))hash.update(data);
    const after=lstatSync(ENTRYPOINT);requireSafe(after.ino===s.ino&&after.dev===s.dev&&after.size===s.size&&after.mtimeMs===s.mtimeMs);
    return 'sha256:'+hash.digest('hex');
}
function consume(a:Approval,stat:{dev:number;ino:number}){
    // No overwrite, one durable approval per process incarnation. Root writes
    // approval atomically, never modifies it while the signal is in flight.
    const consumed=join(IPC_DIRECTORY,'commissioning-consumed-'+a.approvalId+'.json');
    const before=lstatSync(APPROVAL);requireSafe(before.dev===stat.dev&&before.ino===stat.ino&&before.nlink===1);
    linkSync(APPROVAL,consumed);
    const linked=lstatSync(consumed),still=lstatSync(APPROVAL);
    requireSafe(linked.dev===stat.dev&&linked.ino===stat.ino&&linked.nlink===2&&still.dev===stat.dev&&still.ino===stat.ino);
    unlinkSync(APPROVAL);
    const fd=openSync(IPC_DIRECTORY,constants.O_RDONLY|constants.O_DIRECTORY);
    try{fsyncSync(fd);}finally{closeSync(fd);}
}
@Injectable()
export class ManagedIpcCommissioning implements BeforeApplicationShutdown{
    readonly #logger=new Logger(ManagedIpcCommissioning.name);
    #armed=false;#closed=false;#listener:ManagedRouteIpcServer|null=null;#inFlight:Promise<void>|null=null;
    readonly #signal=()=>{
        if(this.#closed||this.#listener||this.#inFlight)return;
        this.#inFlight=this.#start().catch(()=>this.#logger.warn('Private management commissioning refused')).finally(()=>{this.#inFlight=null;});
    };
    constructor(private readonly axios:AxiosService){}
    arm():void{
        if(this.#armed||this.#closed||process.getuid?.()!==0||process.env.INSTANCE_TYPE!=='api'||process.env.INSTANCE_ID!=='0'||process.env.NODE_ENV!=='production')return;
        try{
            assertRuntimeWriterFenceQualified();
            privateDir(ROOT);privateDir(IPC_DIRECTORY);
            requireSafe(readPrivate(MARKER,64).raw.equals(Buffer.from('rwx-management-commissioning-trigger-v1\n')));
            // No marker -> no signal handler and no socket. Marker itself
            // merely arms, never enables; independent actual approval needed.
            process.on('SIGUSR2',this.#signal);this.#armed=true;
        }catch{/* default intentionally silent and disabled */}
    }
    async #start(){
        requireSafe(this.#armed&&!this.#closed&&process.getuid?.()===0);
        privateDir(ROOT);privateDir(IPC_DIRECTORY);
        requireSafe(readPrivate(MARKER,64).raw.equals(Buffer.from('rwx-management-commissioning-trigger-v1\n')));
        const file=readPrivate(APPROVAL,512*1024),a:unknown=JSON.parse(file.raw.toString('utf8'));
        const ticks=parseStartTicks(readFileSync('/proc/self/stat','utf8'));
        requireSafe(approvalValid(a,process.pid,ticks));
        requireSafe(await entrypointDigest()===a.fleet.expectedEntrypoints.api);
        requireSafe(approvalValid(a,process.pid,ticks)&&!this.#closed);
        // A fresh signed/approved fleet report is not a live admission fence.
        assertRuntimeWriterFenceQualified();
        const lifecycle=this.axios.createVerifiedLifecycle(a.offlineBootstrapEnabled);
        consume(a,file);
        // Existing IPC singleton lock protects against any concurrent API.
        this.#listener=await openVerifiedManagedIpc(this.axios,a.fleet,lifecycle);
        if(this.#closed){await this.#listener.close();this.#listener=null;}
        else this.#logger.log('Private management IPC commissioned');
    }
    async beforeApplicationShutdown(){
        this.#closed=true;if(this.#armed)process.off('SIGUSR2',this.#signal);
        await this.#inFlight;await this.#listener?.close();this.#listener=null;
    }
}
