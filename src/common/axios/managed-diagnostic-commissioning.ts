/** Root-private one-use commissioning of a READ-ONLY, one-node session.
 * Separate approval, signal, mount and key from route-changing management.
 */
import {Injectable,BeforeApplicationShutdown,Logger} from '@nestjs/common';
import {constants,closeSync,fsyncSync,fstatSync,linkSync,lstatSync,openSync,readFileSync,readSync,unlinkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {join} from 'node:path';
import {AxiosService} from './axios.service';
import {parseStartTicks} from './managed-commissioning-proof';
import {openReadOnlyDiagnosticIpc,ManagedRouteIpcServer} from './managed-route-ipc';
import {isUuid} from './managed-route-core';
const ROOT='/run/remnawave-management',DIRECTORY=join(ROOT,'diagnostics');
const MARKER=join(DIRECTORY,'commissioning-enabled'),APPROVAL=join(DIRECTORY,'commissioning.json');
const ENTRYPOINT='/opt/app/dist/app.js';
function requireSafe(v:unknown):asserts v{if(!v)throw Error('Diagnostic commissioning refused');}
type Approval={version:1;approvalId:string;pid:number;startTicks:string;entrypointDigest:string;nodeUuid:string;issuedAt:number;expiresAt:number}
export function diagnosticApprovalValid(raw:unknown,pid:number,ticks:string,now=Date.now()):raw is Approval{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return false;
 const a=raw as Approval;
 return Object.keys(a).sort().join(',')==='approvalId,entrypointDigest,expiresAt,issuedAt,nodeUuid,pid,startTicks,version'&&
 a.version===1&&typeof a.approvalId==='string'&&/^[a-f0-9]{32}$/.test(a.approvalId)&&a.pid===pid&&a.startTicks===ticks&&
 typeof a.entrypointDigest==='string'&&/^sha256:[a-f0-9]{64}$/.test(a.entrypointDigest)&&isUuid(a.nodeUuid)&&
 Number.isSafeInteger(a.issuedAt)&&Number.isSafeInteger(a.expiresAt)&&a.issuedAt<=now&&now-a.issuedAt<=30000&&a.expiresAt>now&&a.expiresAt-a.issuedAt<=300000;
}
function privateDir(path:string){const s=lstatSync(path);requireSafe(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o777)===0o700)}
function readPrivate(path:string,maximum:number){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);requireSafe(s.isFile()&&s.uid===0&&s.nlink===1&&(s.mode&0o777)===0o600&&s.size>0&&s.size<=maximum);
  const b=Buffer.alloc(maximum+1);let n=0;while(n<b.length){const got=readSync(fd,b,n,b.length-n,null);if(!got)break;n+=got;}
  requireSafe(n===s.size&&fstatSync(fd).mtimeMs===s.mtimeMs);return {raw:b.subarray(0,n),dev:s.dev,ino:s.ino};
 }finally{closeSync(fd);}
}
async function entrypointDigest(){
 const start=lstatSync(ENTRYPOINT);requireSafe(start.isFile()&&start.uid===0&&(start.mode&0o022)===0&&start.size>0&&start.size<=256*1024*1024);
 const fd=openSync(ENTRYPOINT,constants.O_RDONLY|constants.O_NOFOLLOW);const a=fstatSync(fd);
 if(a.ino!==start.ino||a.dev!==start.dev||a.size!==start.size){closeSync(fd);throw Error('Diagnostic commissioning refused');}
 const h=createHash('sha256');for await(const d of createReadStream(ENTRYPOINT,{fd,autoClose:true}))h.update(d);
 const end=lstatSync(ENTRYPOINT);requireSafe(end.ino===a.ino&&end.dev===a.dev&&end.size===a.size&&end.mtimeMs===a.mtimeMs);
 return 'sha256:'+h.digest('hex');
}
function consume(a:Approval,s:{dev:number;ino:number}){
 const used=join(DIRECTORY,'commissioning-consumed-'+a.approvalId+'.json');
 const before=lstatSync(APPROVAL);requireSafe(before.dev===s.dev&&before.ino===s.ino&&before.nlink===1);
 linkSync(APPROVAL,used);const linked=lstatSync(used),still=lstatSync(APPROVAL);
 requireSafe(linked.dev===s.dev&&linked.ino===s.ino&&linked.nlink===2&&still.dev===s.dev&&still.ino===s.ino);
 unlinkSync(APPROVAL);const fd=openSync(DIRECTORY,constants.O_RDONLY|constants.O_DIRECTORY);try{fsyncSync(fd);}finally{closeSync(fd);}
}
@Injectable()
export class ManagedDiagnosticCommissioning implements BeforeApplicationShutdown{
 readonly #logger=new Logger(ManagedDiagnosticCommissioning.name);
 #armed=false;#closed=false;#closing:Promise<void>|null=null;#listener:ManagedRouteIpcServer|null=null;#inFlight:Promise<void>|null=null;#timer:ReturnType<typeof setTimeout>|null=null;
 readonly #signal=()=>{
  if(this.#closed||this.#closing||this.#listener||this.#inFlight)return;
  this.#inFlight=this.#start().catch(()=>this.#logger.warn('Read-only management diagnosis refused')).finally(()=>{this.#inFlight=null;});
 };
 constructor(private readonly axios:AxiosService){}
 arm(){
  if(this.#armed||this.#closed||process.getuid?.()!==0||process.env.INSTANCE_TYPE!=='api'||process.env.INSTANCE_ID!=='0'||process.env.NODE_ENV!=='production')return;
  try{
   privateDir(ROOT);privateDir(DIRECTORY);
   requireSafe(readPrivate(MARKER,128).raw.equals(Buffer.from('rwx-management-diagnostics-trigger-v1\n')));
   // SIGURG distinct from active route commissioning SIGUSR2; no marker,
   // no listener. No HTTP controller and no automatic start.
   process.on('SIGURG',this.#signal);this.#armed=true;
  }catch{/* disabled by default */}
 }
 async #start(){
  requireSafe(this.#armed&&!this.#closed&&!this.#closing&&!this.#listener);privateDir(ROOT);privateDir(DIRECTORY);
  requireSafe(readPrivate(MARKER,128).raw.equals(Buffer.from('rwx-management-diagnostics-trigger-v1\n')));
  const file=readPrivate(APPROVAL,8192),a:unknown=JSON.parse(file.raw.toString('utf8')),ticks=parseStartTicks(readFileSync('/proc/self/stat','utf8'));
  requireSafe(diagnosticApprovalValid(a,process.pid,ticks));requireSafe(await entrypointDigest()===a.entrypointDigest);
  requireSafe(!this.#closed&&diagnosticApprovalValid(a,process.pid,ticks));
  const service=this.axios.createReadOnlyDiagnostics(a.nodeUuid,a.expiresAt);
  consume(a,file);
  this.#listener=await openReadOnlyDiagnosticIpc(service);
  if(this.#closed||Date.now()>=a.expiresAt){await this.#listener.close();this.#listener=null;return;}
  this.#timer=setTimeout(()=>{
   const l=this.#listener;if(!l)return;
   // Block new approvals until the previous listener and handlers close.
   this.#closing=l.close().then(()=>{this.#listener=null;this.#closing=null;},()=>{
    this.#logger.warn('Read-only diagnostic closure uncertain');
    // Keep listener/closing state occupied; no automatic retry/adoption.
   });
  },Math.max(1,a.expiresAt-Date.now()));
  this.#logger.log('One-node read-only management diagnosis commissioned');
 }
 async beforeApplicationShutdown(){
  this.#closed=true;if(this.#armed)process.off('SIGURG',this.#signal);if(this.#timer)clearTimeout(this.#timer);
  await this.#inFlight;if(this.#closing)await this.#closing;else await this.#listener?.close();this.#listener=null;
 }
}
