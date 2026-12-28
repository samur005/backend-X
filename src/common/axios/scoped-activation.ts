/** Independently scoped route enrollment for NEW isolated trust only.
 * No public dispatch, no stock commissioning factory, no release capability.
 */
import type {LifecycleSnapshot,LifecycleStore} from './managed-lifecycle';
import type {BrokerProvider,HealthTransport} from './managed-route-core';
import {digest,isUuid,toSnapshot} from './managed-route-core';
import {isolatedScopeValid,IsolatedScope} from './isolated-scope';
import {Candidate,candidateValid,CandidateReader} from './managed-diagnostics';
const HEX32=/^[a-f0-9]{32}$/;
const HEX64=/^[a-f0-9]{64}$/;
const CMDIGEST='sha256:acf76d888ccffae0501387a5543e2131925632bfcd60a8cb2674c8a7a3ddaf53';
const CFGDIGEST='sha256:bcfaadcac1414f9b406ce72cd128a44eeff72b5d72b84ca0b11502f8d7e05060';
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');
type Mode='direct'|'reverse';
/** Independently observed via trusted pinned SSH ON the actual NEW node:
 * loaded Node process SECRET_KEY public fingerprints, expected image,
 * listener ownership, live server cert. Collector not implemented by this
 * class. No operator-provided fabricated proof from HTTP can be accepted.
 */
export type TargetWitness={
 version:1;nodeUuid:string;address:string;scopeDigest:string;serverPin:string;caPin:string;jwtPin:string;
 nodeContainerId:string;imageDigest:string;containerPid:number;processStartTicks:string;checkedAt:number;sshHostKey:string;
};
export type ScopedAttestation={
 version:1;approvalId:string;mode:Mode;candidate:Candidate;target:TargetWitness;issuedAt:number;
};
export interface ScopedProofReader{read(id:string):Promise<unknown>}
export interface ScopedStore extends Pick<LifecycleStore,'withLifecycleLocked'>{
 commitScopedActivation(s:LifecycleSnapshot,scope:IsolatedScope,mode:Mode,brokerDigest:string,marker:string|null,expires:number):Promise<boolean>;
}
function targetValid(raw:unknown,scope:IsolatedScope,c:Candidate,now:number):raw is TargetWitness{
 if(!exact(raw,['version','nodeUuid','address','scopeDigest','serverPin','caPin','jwtPin','nodeContainerId','imageDigest','containerPid','processStartTicks','checkedAt','sshHostKey']))return false;
 const t=raw as unknown as TargetWitness;
 return t.version===1&&t.nodeUuid===scope.nodeUuid&&t.address===scope.address&&t.scopeDigest===scope.scopeDigest&&
 t.serverPin===scope.serverPin&&t.caPin===scope.caPin&&t.jwtPin===scope.jwtPin&&t.sshHostKey===c.ssh.approvedHostKey&&
 HEX64.test(t.nodeContainerId)&&[CMDIGEST,CFGDIGEST].includes(t.imageDigest)&&Number.isSafeInteger(t.containerPid)&&t.containerPid>1&&
 typeof t.processStartTicks==='string'&&/^[1-9][0-9]{0,20}$/.test(t.processStartTicks)&&
 Number.isSafeInteger(t.checkedAt)&&now>=t.checkedAt&&now-t.checkedAt<=30000;
}
function attestationValid(raw:unknown,node:string,id:string,scope:IsolatedScope,now:number):raw is ScopedAttestation{
 if(!exact(raw,['version','approvalId','mode','candidate','target','issuedAt']))return false;
 const a=raw as unknown as ScopedAttestation;
 return a.version===1&&a.approvalId===id&&['direct','reverse'].includes(a.mode)&&Number.isSafeInteger(a.issuedAt)&&now>=a.issuedAt&&now-a.issuedAt<=30000&&
 candidateValid(a.candidate,node,a.candidate?.attestationId,now)&&a.candidate.pin===scope.serverPin&&a.candidate.address===scope.address&&
 targetValid(a.target,scope,a.candidate,now);
}
export class ScopedActivationManager{
 readonly #used=new Set<string>();
 constructor(private readonly store:ScopedStore,private readonly proof:ScopedProofReader,private readonly brokers:BrokerProvider,
 private readonly health:HealthTransport,private readonly clock=Date.now,private readonly qualified=false){}
 async activate(uuid:string,id:string):Promise<{committed:boolean}>{
  // Separate trusted internal enable only, no default stock wiring.
  if(!this.qualified||!isUuid(uuid)||!HEX32.test(id)||this.#used.has(id)||this.#used.size>=256)return {committed:false};
  this.#used.add(id); // one-use process lifetime; SQL revision/route stops durable replay
  const raw=await this.proof.read(id);
  const verified=await this.store.withLifecycleLocked(uuid,async s=>{
   if(!s||s.row.nodeUuid!==uuid||s.row.disabled||s.row.proxy!==null||toSnapshot(s.row).mode!=='unmanaged'||!s.row.isolatedScope||
     !isolatedScopeValid(s.row.isolatedScope,uuid,s.row.address,s.row.port))return null;
   const scope=s.row.isolatedScope,now=this.clock();
   if(!attestationValid(raw,uuid,id,scope,now)||raw.candidate.revision!==s.revision)return null;
   const a=raw,c=a.candidate,broker=await this.brokers.get(uuid);
   if(broker.nodeUuid!==uuid||broker.pin!==scope.serverPin||broker.host!==c.topology.brokerHost||broker.port!==c.topology.brokerPort||digest(broker.marker)!==c.markerDigest)return null;
   // Actual authenticated pinned health uses the per-node credentials of the
   // isolated scope, NOT shared panel credentials. Exact target witness
   // binds installed issuer to this scope. Never fallback on auth/identity.
   const direct=await this.health.probe({address:scope.address,port:2222,pin:scope.serverPin,proxy:null,isolatedScope:scope});
   if(direct!==(a.mode==='direct'?'verified':'unreachable'))return null;
   if(await this.health.probe({address:scope.address,port:2222,pin:scope.serverPin,proxy:broker.privateUrl(),isolatedScope:scope})!=='verified')return null;
   return {snapshot:s,scope,marker:a.mode==='reverse'?broker.marker:null,attestation:a};
  });
  if(!verified)return {committed:false};
  const again=await this.proof.read(id),a=verified.attestation;
  if(!attestationValid(again,uuid,id,verified.scope,this.clock())||JSON.stringify(again)!==JSON.stringify(a))return {committed:false};
  const expires=Math.min(a.issuedAt,a.candidate.generatedAt,a.target.checkedAt)+30000;
  return {committed:await this.store.commitScopedActivation(verified.snapshot,verified.scope,a.mode,a.candidate.markerDigest,verified.marker,expires)};
 }
}
