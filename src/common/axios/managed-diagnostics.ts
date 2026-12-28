/** Independent, bounded READ-ONLY candidate diagnosis. No fleet quiescence
 * needed for GET health: the target node's DB row is share-locked, and this
 * interface has no mutation/proof or arbitrary address/URL method. */
import {isIP} from 'node:net';
import {digest,isPin,isUuid,safeGeneration,toSnapshot,validManagedAddress} from './managed-route-core';
import type {BrokerProvider,HealthState,HealthTransport} from './managed-route-core';
import type {Attestation,LifecycleStore} from './managed-lifecycle';
import {bindingFingerprint} from './managed-lifecycle';
export const DIAGNOSTIC_VERSION='rwx-management-diagnostics-v1';
export type Candidate=Omit<Attestation,'operation'|'fleet'|'approvedDetachToLegacy'|'approvedOfflineBootstrap'>;
export interface CandidateReader{read(id:string):Promise<unknown>}
export type CandidateResult={status:'candidate_only'|'refused';direct:HealthState;reserve:HealthState};
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
function privateIp(v:unknown):v is string{
 if(typeof v!=='string'||isIP(v)!==4)return false;
 const [a,b]=v.split('.').map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b<=168;
}
export function candidateValid(raw:unknown,node:string,attestationId:string,now:number):raw is Candidate{
 if(!exact(raw,['version','attestationId','nodeUuid','revision','address','generatedAt','pin','markerDigest','ssh','topology','bindingFingerprint']))return false;
 const a=raw as unknown as Candidate;
 return a.version===1&&id(a.attestationId)&&a.attestationId===attestationId&&isUuid(a.nodeUuid)&&a.nodeUuid===node&&
 safeGeneration(a.revision)&&a.revision!=='0'&&validManagedAddress(a.address)&&isPin(a.pin)&&isPin(a.markerDigest)&&
 Number.isSafeInteger(a.generatedAt)&&now>=a.generatedAt&&now-a.generatedAt<=30000&&
 exact(a.ssh,['verifiedHostKey','approvedHostKey','source','certificateFromRunningService','uniquenessAcrossAllNodes'])&&
 isPin(a.ssh.approvedHostKey)&&a.ssh.verifiedHostKey===a.ssh.approvedHostKey&&a.ssh.source==='approved-inventory'&&
 a.ssh.certificateFromRunningService===true&&a.ssh.uniquenessAcrossAllNodes===true&&
 exact(a.topology,['reverseLoopback','oneNodeOnly','privateBroker','peerFirewallVerified','noPublicExposure','reversePort','brokerHost','brokerPort','peerSource','dedicatedSshKeyFingerprint'])&&
 a.topology.reverseLoopback===true&&a.topology.oneNodeOnly===true&&a.topology.privateBroker===true&&a.topology.peerFirewallVerified===true&&a.topology.noPublicExposure===true&&
 Number.isInteger(a.topology.reversePort)&&a.topology.reversePort>=30000&&a.topology.reversePort<35000&&
 Number.isInteger(a.topology.brokerPort)&&a.topology.brokerPort>=35000&&a.topology.brokerPort<40000&&
 privateIp(a.topology.brokerHost)&&privateIp(a.topology.peerSource)&&a.topology.peerSource!==a.topology.brokerHost&&
 isPin(a.topology.dedicatedSshKeyFingerprint)&&a.bindingFingerprint===bindingFingerprint(a);
}
const refused=():CandidateResult=>({status:'refused',direct:'unknown',reserve:'unknown'});
export class DiagnosticManager{
 #busy=false;
 constructor(private readonly store:Pick<LifecycleStore,'readLifecycle'|'withLifecycleLocked'>,private readonly attest:CandidateReader,
 private readonly brokers:BrokerProvider,private readonly health:HealthTransport,private readonly node:string,private readonly expiresAt:number,private readonly clock=Date.now){
  if(!isUuid(node)||!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt-clock()>300000)throw Error('Diagnostic session refused');
 }
 diagnosticVersion(){return DIAGNOSTIC_VERSION;}
 private permitted(node:string){return node===this.node&&this.clock()<=this.expiresAt;}
 async diagnosticSnapshot(node:string){
  if(!this.permitted(node))throw Error('Diagnostic session refused');
  const s=await this.store.readLifecycle(node);
  if(!this.permitted(node)||s&&s.row.nodeUuid!==node)throw Error('Diagnostic session refused');
  return s?{revision:s.revision,snapshot:toSnapshot(s.row),brokerDigest:s.row.brokerDigest,proxyAbsent:s.row.proxy===null}:null;
 }
 async diagnosticInspect(node:string,attestationId:string):Promise<CandidateResult>{
  if(this.#busy||!this.permitted(node)||!id(attestationId))return refused();
  this.#busy=true;
  try{
   const a=await this.attest.read(attestationId);
   if(!candidateValid(a,node,attestationId,this.clock()))return refused();
   return await this.store.withLifecycleLocked(node,async s=>{
    if(!this.permitted(node)||!s||s.revision!==a.revision||s.row.nodeUuid!==node||s.row.address!==a.address||
       s.row.port!==2222||s.row.disabled||s.row.proxy!==null||toSnapshot(s.row).mode!=='unmanaged')return refused();
    if(s.row.isolatedScope&&s.row.isolatedScope.serverPin!==a.pin)return refused();
    const broker=await this.brokers.get(node);
    if(broker.nodeUuid!==node||broker.pin!==a.pin||broker.host!==a.topology.brokerHost||broker.port!==a.topology.brokerPort||digest(broker.marker)!==a.markerDigest)return refused();
    const direct=await this.health.probe({address:a.address,port:2222,pin:a.pin,proxy:null,isolatedScope:s.row.isolatedScope});
    if(!this.permitted(node)||!candidateValid(a,node,attestationId,this.clock()))return refused();
    // Never use reverse to conceal identity, auth or ambiguous direct errors.
    let reserve:HealthState='unknown';
    if(direct==='verified'||direct==='unreachable')reserve=await this.health.probe({address:a.address,port:2222,pin:a.pin,proxy:broker.privateUrl(),isolatedScope:s.row.isolatedScope});
    const again=await this.attest.read(attestationId);
    if(!this.permitted(node)||!candidateValid(again,node,attestationId,this.clock())||JSON.stringify(again)!==JSON.stringify(a))return refused();
    return {status:'candidate_only',direct,reserve}; // never a reusable proof
   });
  }catch{return refused();}finally{this.#busy=false;}
 }
}
