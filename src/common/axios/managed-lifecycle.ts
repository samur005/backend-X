import {isIP} from 'node:net';
import { digest, isPin,isUuid,safeGeneration,validManagedAddress,toSnapshot } from './managed-route-core';
import type { BrokerProvider,HealthTransport,NodeRow,Snapshot } from './managed-route-core';
import { fleetCanEnroll } from './managed-fleet-preflight';
import type { FleetAttestation } from './managed-fleet-preflight';
export type Operation='enroll'|'detach'|'bootstrap';
export type LifecycleSnapshot={revision:string;row:NodeRow};
export interface LifecycleStore{
    readLifecycle(uuid:string):Promise<LifecycleSnapshot|null>;
    withLifecycleLocked<T>(uuid:string,run:(s:LifecycleSnapshot|null)=>Promise<T>):Promise<T>;
    commitLifecycle(expected:LifecycleSnapshot,operation:Exclude<Operation,'bootstrap'>,pin:string,markerDigest:string,expires:number):Promise<boolean>;
    commitOfflineBootstrap?(expected:LifecycleSnapshot,pin:string,markerDigest:string,marker:string,expires:number):Promise<boolean>;
}
export type Attestation={
    version:1; operation:Operation; attestationId:string; nodeUuid:string; revision:string;
    address:string; generatedAt:number; pin:string; markerDigest:string;
    ssh:{verifiedHostKey:string;approvedHostKey:string;source:'approved-inventory'; certificateFromRunningService:true; uniquenessAcrossAllNodes:true};
    topology:{reverseLoopback:true;oneNodeOnly:true;privateBroker:true;peerFirewallVerified:true;noPublicExposure:true; reversePort:number; brokerHost:string; brokerPort:number; peerSource:string; dedicatedSshKeyFingerprint:string};
    fleet:FleetAttestation; bindingFingerprint:string; approvedDetachToLegacy:boolean; approvedOfflineBootstrap?:boolean;
};
export interface AttestationReader{ read(id:string):Promise<Attestation>; }
function privateIp(v:unknown):v is string{
 if(typeof v!=='string'||isIP(v)!==4)return false;
 const [a,b]=v.split('.').map(Number);
 return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;
}
const validId=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
export function bindingFingerprint(a:Pick<Attestation,'nodeUuid'|'address'|'pin'|'markerDigest'|'ssh'|'topology'>):string{
    return digest(JSON.stringify([a.nodeUuid,a.address,2222,a.pin,a.markerDigest,a.ssh.approvedHostKey,a.topology.reversePort,a.topology.brokerHost,a.topology.brokerPort,a.topology.peerSource,a.topology.dedicatedSshKeyFingerprint]));
}
function acceptable(a:Attestation,id:string,nodeUuid:string,operation:Operation,now:number):boolean{
    return a?.version===1&&a.attestationId===id&&a.nodeUuid===nodeUuid&&a.operation===operation&&
      safeGeneration(a.revision)&&validManagedAddress(a.address)&&isPin(a.pin)&&isPin(a.markerDigest)&&
      Number.isSafeInteger(a.generatedAt)&&now>=a.generatedAt&&now-a.generatedAt<=30000&&
      isPin(a.ssh?.approvedHostKey)&&a.ssh.verifiedHostKey===a.ssh.approvedHostKey&&
      a.ssh.source==='approved-inventory'&&a.ssh.certificateFromRunningService===true&&a.ssh.uniquenessAcrossAllNodes===true&&
      a.topology?.reverseLoopback===true&&a.topology.oneNodeOnly===true&&a.topology.privateBroker===true&&
      a.topology.peerFirewallVerified===true&&a.topology.noPublicExposure===true&&
      Number.isInteger(a.topology.reversePort)&&a.topology.reversePort>=30000&&a.topology.reversePort<35000&&
      Number.isInteger(a.topology.brokerPort)&&a.topology.brokerPort>=35000&&a.topology.brokerPort<40000&&
      privateIp(a.topology.brokerHost)&&privateIp(a.topology.peerSource)&&a.topology.peerSource!==a.topology.brokerHost&&
      isPin(a.topology.dedicatedSshKeyFingerprint)&&fleetCanEnroll(a.fleet,now)&&
      a.bindingFingerprint===bindingFingerprint(a)&&(operation==='detach'?a.approvedDetachToLegacy===true:a.approvedDetachToLegacy===false)&&
      (operation==='bootstrap'?a.approvedOfflineBootstrap===true:(a.approvedOfflineBootstrap===undefined||a.approvedOfflineBootstrap===false));
}
export class LifecycleManager{
  constructor(private store:LifecycleStore,private attest:AttestationReader,private brokers:BrokerProvider,
    private health:HealthTransport,private clock=Date.now,private readonly offlineBootstrapEnabled=false){}
  async snapshot(uuid:string):Promise<{revision:string;snapshot:Snapshot;brokerDigest:string|null;proxyAbsent:boolean}|null>{
    if(!isUuid(uuid))throw Error('Invalid lifecycle request');
    const s=await this.store.readLifecycle(uuid);
    return s?{revision:s.revision,snapshot:toSnapshot(s.row),brokerDigest:s.row.brokerDigest,proxyAbsent:s.row.proxy===null}:null;
  }
  async apply(uuid:string,operation:Operation,id:string):Promise<{committed:boolean}>{
    if(!isUuid(uuid)||!validId(id)||!['enroll','detach','bootstrap'].includes(operation))throw Error('Invalid lifecycle request');
    // Separate explicit commissioning opt-in; disabled by default even if
    // the same HMAC endpoint is already serving normal lifecycle actions.
    if(operation==='bootstrap'&&(!this.offlineBootstrapEnabled||!this.store.commitOfflineBootstrap))return {committed:false};
    const a=await this.attest.read(id), now=this.clock();
    if(!acceptable(a,id,uuid,operation,now))return {committed:false};
    const verified=await this.store.withLifecycleLocked(uuid,async s=>{
    if(!s||s.revision!==a.revision||s.row.nodeUuid!==uuid||s.row.address!==a.address||
      s.row.port!==2222||s.row.disabled||s.row.proxy!==null)return null;
    if(s.row.isolatedScope&&s.row.isolatedScope.serverPin!==a.pin)return null;
    const snapshot=toSnapshot(s.row);
    if(operation!=='detach'?snapshot.mode!=='unmanaged':
      snapshot.mode!=='direct'||s.row.pin!==a.pin||s.row.brokerDigest!==a.markerDigest)return null;
    const broker=await this.brokers.get(uuid);
    if(broker.nodeUuid!==uuid||broker.pin!==a.pin||broker.host!==a.topology.brokerHost||broker.port!==a.topology.brokerPort||digest(broker.marker)!==a.markerDigest)return null;
    // Normal enrollment still needs both paths. Offline bootstrap requires
    // affirmative direct network outage only; never misclassify TLS identity,
    // auth or indeterminate errors as an outage or attempt reverse in that case.
    const direct=await this.health.probe({address:a.address,port:2222,pin:a.pin,proxy:null,isolatedScope:s.row.isolatedScope});
    if(direct!==(operation==='bootstrap'?'unreachable':'verified'))return null;
    if(operation!=='detach'&&await this.health.probe({address:a.address,port:2222,pin:a.pin,proxy:broker.privateUrl(),isolatedScope:s.row.isolatedScope})!=='verified')return null;
    return {snapshot:s,marker:broker.marker};
    });
    if(!verified)return {committed:false};
    // Re-check the host epoch and freshness after asynchronous probes. File
    // replacement cannot substitute another binding or approval.
    const again=await this.attest.read(id);
    if(JSON.stringify(again)!==JSON.stringify(a)||!acceptable(again,id,uuid,operation,this.clock()))return {committed:false};
    const expires=Math.min(a.generatedAt,a.fleet.collectedAt)+30000;
    const committed=operation==='bootstrap'?await this.store.commitOfflineBootstrap!(verified.snapshot,a.pin,a.markerDigest,verified.marker,expires):
      await this.store.commitLifecycle(verified.snapshot,operation,a.pin,a.markerDigest,expires);
    return {committed}; // thrown DB error is outcome-unknown; reconcile snapshot.
  }
}
/** Called only AFTER private IPC authentication and durable nonce consumption.
 * No public exposure; installation must explicitly inject the trusted service. */
export async function dispatchLifecycle(manager:LifecycleManager,input:Record<string,unknown>):Promise<unknown>{
    if(!isUuid(input.nodeUuid))throw Error('Invalid lifecycle request');
    if(input.action==='lifecycle.snapshot'&&Object.keys(input).sort().join(',')==='action,nodeUuid')
        return manager.snapshot(input.nodeUuid);
    if((input.action==='lifecycle.enroll'||input.action==='lifecycle.detach'||input.action==='lifecycle.bootstrap')&&
       Object.keys(input).sort().join(',')==='action,attestationId,nodeUuid'&&validId(input.attestationId))
        return manager.apply(input.nodeUuid,input.action==='lifecycle.enroll'?'enroll':input.action==='lifecycle.bootstrap'?'bootstrap':'detach',input.attestationId);
    throw Error('Invalid lifecycle request');
}
