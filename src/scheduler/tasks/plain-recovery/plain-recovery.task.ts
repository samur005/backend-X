import {Injectable,BeforeApplicationShutdown,Logger} from '@nestjs/common';
import {Cron} from '@nestjs/schedule';
import {constants,createReadStream} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseStartTicks} from '@common/axios/managed-commissioning-proof';
import {isUuid,isPin} from '@common/axios/managed-route-core';
import type {PlainPrivateReconciler} from '@common/management/plain-private-reconciler';
import {digest} from '@common/management/plain-vless-recovery';
type Identity={nodeUuid:string;operationId:string;scopeDigest:string};
type Permit={version:1;approvalId:string;pid:number;startTicks:string;bootId:string;entrypointDigest:string;issuedMs:number;expiresMs:number;nodes:Identity[]};
const ROOT='/run/remnawave-management/plain-scheduler';
const ENTRY='/opt/app/dist/scheduler.js';
function refuse():never{throw Error('PLAIN_SCHEDULER_AUTHORITY_REFUSED');}
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
export function validatePlainSchedulerPermit(raw:unknown,proc:{pid:number;startTicks:string;bootId:string;entrypointDigest:string},now=Date.now()):Permit{
 if(!exact(raw,['version','approvalId','pid','startTicks','bootId','entrypointDigest','issuedMs','expiresMs','nodes']))return refuse();const p=raw as Permit;
 if(p.version!==1||!/^[a-f0-9]{32}$/.test(p.approvalId)||p.pid!==proc.pid||p.startTicks!==proc.startTicks||p.bootId!==proc.bootId||p.entrypointDigest!==proc.entrypointDigest||!isPin(p.entrypointDigest)||!Number.isSafeInteger(p.issuedMs)||!Number.isSafeInteger(p.expiresMs)||p.issuedMs>now+30000||p.expiresMs<=now||p.expiresMs-p.issuedMs>900000||p.expiresMs<=p.issuedMs||!Array.isArray(p.nodes)||p.nodes.length<1||p.nodes.length>16)return refuse();
 for(const n of p.nodes)if(!exact(n,['nodeUuid','operationId','scopeDigest'])||!isUuid(n.nodeUuid)||!/^[a-f0-9]{32}$/.test(n.operationId)||!isPin(n.scopeDigest))return refuse();
 if(new Set(p.nodes.map(n=>n.nodeUuid)).size!==p.nodes.length||new Set(p.nodes.map(n=>n.operationId)).size!==p.nodes.length)return refuse();
 return p;
}
async function readPrivate(p:string,max:number):Promise<Buffer>{
 const f=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const before=await f.stat();if(!before.isFile()||before.uid!==0||before.nlink!==1||(before.mode&0o777)!==0o600||before.size<1||before.size>max)return refuse();
 const b=Buffer.alloc(before.size+1);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}const after=await f.stat();if(n!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs)return refuse();return b.subarray(0,n);}finally{await f.close();}
}
async function procIdentity(){
 if(process.getuid?.()!==0||process.env.NODE_ENV!=='production'||process.env.INSTANCE_TYPE!=='scheduler'||process.env.INSTANCE_ID!=='0'||process.argv[1]!==ENTRY)return refuse();
 const f=await open(ENTRY,constants.O_RDONLY|constants.O_NOFOLLOW);let hash:string;
 try{const s=await f.stat();if(!s.isFile()||s.uid!==0||(s.mode&0o022)!==0||s.size<1||s.size>256*1024*1024)return refuse();const h=createHash('sha256');for await(const c of f.createReadStream({autoClose:false}))h.update(c);const after=await f.stat(),path=await lstat(ENTRY);if(after.mtimeMs!==s.mtimeMs||path.ino!==s.ino||path.dev!==s.dev||after.size!==s.size)return refuse();hash=h.digest('hex');}finally{await f.close();}
 const {readFile}=await import('node:fs/promises');const ticks=parseStartTicks(await readFile('/proc/self/stat','utf8')),bootId=(await readFile('/proc/sys/kernel/random/boot_id','utf8')).trim();if(!isUuid(bootId))return refuse();
 return {pid:process.pid,startTicks:ticks,bootId,entrypointDigest:hash};
}
async function permit(proc:Awaited<ReturnType<typeof procIdentity>>):Promise<Permit>{
 for(const p of ['/run','/run/remnawave-management',ROOT]){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0||(p==='/run'?(s.mode&0o022)!==0:(s.mode&0o777)!==0o700))return refuse();}
 return validatePlainSchedulerPermit(JSON.parse((await readPrivate(ROOT+'/approved.json',16384)).toString('utf8')),proc);
}
// Only actual independently qualified composition may supply runner. This
// class has no public route, CLI, default flag or fallback mock proof.
@Injectable()
export class PlainRecoveryTask implements BeforeApplicationShutdown{
 private readonly logger=new Logger(PlainRecoveryTask.name);
 private runner:Pick<PlainPrivateReconciler,'reconcile'>|null=null;
 private processIdentity:Awaited<ReturnType<typeof procIdentity>>|null=null;
 private approved:Permit|null=null;private cursor=0;private closing=false;private working:Promise<void>|null=null;
 private blocked=new Set<string>();
 async arm(runner:PlainPrivateReconciler):Promise<void>{
  if(this.closing||this.runner||this.working)return refuse();const proc=await procIdentity(),p=await permit(proc);
  this.processIdentity=proc;this.approved=p;this.runner=runner;this.cursor=0;
 }
 @Cron('*/30 * * * * *',{name:'plainRecoveryPrivate',waitForCompletion:true})
 async tick():Promise<void>{
  if(this.closing||!this.runner||!this.approved||!this.processIdentity||this.working)return;
  const runner=this.runner,p=this.approved,proc=this.processIdentity;
  this.working=(async()=>{
   try{const live=await permit(proc);if(digest(live)!==digest(p)){this.runner=null;return;}}
   catch{this.runner=null;return;}
   // Bounded one permitted node per tick, stable root-approved list. Never
   // auto-enroll unknown nodes or retry a failed/uncertain node.
   for(let i=0;i<p.nodes.length;i++){
    const n=p.nodes[this.cursor++%p.nodes.length];if(this.blocked.has(n.nodeUuid))continue;
    if(Date.now()+115000>=p.expiresMs)return; // full claim deadline budget
    try{await runner.reconcile(n);}catch{this.blocked.add(n.nodeUuid);this.logger.warn('Private node reconciliation quarantined');}
    return;
   }
  })();
  try{await this.working;}finally{this.working=null;}
 }
 async beforeApplicationShutdown(){this.closing=true;this.runner=null;await this.working;}
}
