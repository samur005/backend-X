/** Private, one-operation legacy rotation. Root-only attestations contain
 * public plan, actual target witness and fence receipt, never credentials.
 * SQL transition CAS is sole writer; actual pinned probe uses Axios closure.
 */
import type {LegacyRotationRepository,OldTrust,RotationSnapshot} from './legacy-rotation-repository';
import type {IsolatedScope} from './isolated-scope';
import {isolatedScopeValid} from './isolated-scope';
import {isIP} from 'node:net';
import {digest,isUuid,isPin,safeGeneration,isManagedMarker,validManagedAddress} from './managed-route-core';
import type {BrokerProvider,HealthTransport} from './managed-route-core';
export const LEGACY_VERSION='rwx-management-legacy-private-v1';
type Action='begin'|'commit'|'beginRollback'|'cancel'|'finishRollback';
const actions:Action[]=['begin','commit','beginRollback','cancel','finishRollback'];
const hex32=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const rev=(v:unknown):v is string=>safeGeneration(v)&&v!=='0';
const exact=(v:unknown,k:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k.slice().sort().join(',');
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const images=['sha256:acf76d888ccffae0501387a5543e2131925632bfcd60a8cb2674c8a7a3ddaf53','sha256:bcfaadcac1414f9b406ce72cd128a44eeff72b5d72b84ca0b11502f8d7e05060'];
type PhaseProof={
 version:1;proofId:string;action:Action;operationId:string;scope:IsolatedScope;oldTrust:OldTrust;
 revision:string;generation:string|null;proxyMode:'absent'|'direct'|'reverse';
 mode:'direct'|'reverse';markerDigest:string;targetIdentity:string;backupDigest:string;
 target:{containerId:string;imageId:string;serverPin:string;caPin:string;jwtPin:string;sshHostKey:string;checkedAt:number};
 fence:{receiptDigest:string;stage:'cutover'|'rollback';panelSourceAllowed:boolean;checkedAt:number};
 topology:{brokerHost:string;brokerPort:number;guardDigest:string;checkedAt:number};
 issuedAt:number;
};
const recent=(v:unknown,now:number)=>typeof v==='number'&&Number.isSafeInteger(v)&&v<=now&&now-v<=30000;
function valid(raw:unknown,id:string,node:string,operation:string,action:Action,now:number):raw is PhaseProof{
 if(!exact(raw,['version','proofId','action','operationId','scope','oldTrust','revision','generation','proxyMode','mode','markerDigest','targetIdentity','backupDigest','target','fence','topology','issuedAt']))return false;
 const a=raw as unknown as PhaseProof;
 if(a.version!==1||a.proofId!==id||a.operationId!==operation||a.action!==action||!a.scope||
 !isolatedScopeValid(a.scope,node,a.scope.address,2222)||!validManagedAddress(a.scope.address)||
 !exact(a.oldTrust,['serverPin','caPin','jwtPin'])||!([a.oldTrust.serverPin,a.oldTrust.caPin,a.oldTrust.jwtPin].every(isPin))||
 a.oldTrust.serverPin===a.scope.serverPin||a.oldTrust.caPin===a.scope.caPin||a.oldTrust.jwtPin===a.scope.jwtPin||
 !rev(a.revision)||(a.generation!==null&&!rev(a.generation))||!['absent','direct','reverse'].includes(a.proxyMode)||
 !['direct','reverse'].includes(a.mode)||![a.markerDigest,a.targetIdentity,a.backupDigest].every(isPin)||!recent(a.issuedAt,now))return false;
 const t=a.target,f=a.fence,b=a.topology, trust=action==='commit'||action==='beginRollback'?a.scope:a.oldTrust;
 if(!exact(t,['containerId','imageId','serverPin','caPin','jwtPin','sshHostKey','checkedAt'])||
 !isPin(t.containerId)||!images.includes(t.imageId)||!isPin(t.sshHostKey)||t.serverPin!==trust.serverPin||t.caPin!==trust.caPin||t.jwtPin!==trust.jwtPin||!recent(t.checkedAt,now)||
 !exact(f,['receiptDigest','stage','panelSourceAllowed','checkedAt'])||!isPin(f.receiptDigest)||!['cutover','rollback'].includes(f.stage)||typeof f.panelSourceAllowed!=='boolean'||!recent(f.checkedAt,now)||
 !exact(b,['brokerHost','brokerPort','guardDigest','checkedAt'])||isIP(b.brokerHost)!==4||!Number.isInteger(b.brokerPort)||b.brokerPort<35000||b.brokerPort>=40000||!isPin(b.guardDigest)||!recent(b.checkedAt,now))return false;
 // Old credentials may never be reachable through the panel's public path while cutover/rollback is pending.
 if(action!=='commit'&&action!=='beginRollback'&&f.panelSourceAllowed)return false;
 if(action==='begin'&&f.stage!=='cutover')return false;
 if(action==='commit'&&(f.stage!=='cutover'||!f.panelSourceAllowed))return false;
 return true;
}
type Store=Pick<LegacyRotationRepository,'inspect'|'begin'|'commit'|'beginRollback'|'cancel'|'finishRollback'>;
export interface LegacyProofReader{read(id:string):Promise<unknown>}
export type LegacySession=Readonly<{node:string;operation:string;targetIdentity:string;sshHostKey:string;scopeDigest:string;backupDigest:string|null;mode:'direct'|'reverse';expiresAt:number}>;
type SharedTrust=()=>{caPin:string;jwtPin:string}|null;
type ScopeCredentials=(scope:IsolatedScope)=>Promise<boolean>;
function proxyMode(s:RotationSnapshot):'absent'|'direct'|'reverse'|'invalid'{
 if(s.generation===null)return s.proxy===null&&s.routePin===null?'absent':'invalid';
 if(s.routePin!==s.scope?.serverPin)return 'invalid';
 return s.proxy===null?'direct':isManagedMarker(s.proxy)?'reverse':'invalid';
}
export class LegacyRotationManager{
 #used=new Set<string>();#busy=false;
 constructor(private readonly store:Store,private readonly proof:LegacyProofReader,private readonly brokers:BrokerProvider,
 private readonly health:HealthTransport,private readonly shared:SharedTrust,private readonly scopeCredentials:ScopeCredentials,
 private readonly session:LegacySession,private readonly clock=Date.now,
 private readonly qualified=false){
  this.session=Object.freeze({...session});
  const {node,operation,targetIdentity,sshHostKey,scopeDigest,backupDigest,mode,expiresAt}=session;
  if(!isUuid(node)||!hex32(operation)||![targetIdentity,sshHostKey,scopeDigest].every(isPin)||(backupDigest!==null&&!isPin(backupDigest))||!['direct','reverse'].includes(mode)||!Number.isSafeInteger(expiresAt)||expiresAt<=clock()||expiresAt-clock()>900000)throw Error('Legacy session refused');
 }
 legacyVersion(){return LEGACY_VERSION;}
 private allowed(node:string,operation:string){return this.qualified&&node===this.session.node&&operation===this.session.operation&&this.clock()<=this.session.expiresAt;}
 async snapshot(node:string,operation:string){
  if(!this.allowed(node,operation))throw Error('Legacy session refused');
  const s=await this.store.inspect(node);
  if(!s||s.nodeUuid!==node||s.operationId!==null&&s.operationId!==operation)return null;
  return {nodeUuid:s.nodeUuid,address:s.address,enabled:s.enabled,state:s.state,operationId:s.operationId,revision:s.revision,
   generation:s.generation,scopeDigest:s.scope?.scopeDigest??null,proxyMode:proxyMode(s)};
 }
 async mutate(node:string,operation:string,action:Action,id:string):Promise<{revision:string|null}>{
  const refusal={revision:null};
  if(!this.allowed(node,operation)||!actions.includes(action)||!hex32(id)||this.#busy||this.#used.has(id)||this.#used.size>=64)return refusal;
  this.#busy=true;this.#used.add(id);
  try{
   const a=await this.proof.read(id);
   if(!valid(a,id,node,operation,action,this.clock())||a.targetIdentity!==this.session.targetIdentity||a.target.sshHostKey!==this.session.sshHostKey||a.scope.scopeDigest!==this.session.scopeDigest||a.backupDigest!==this.session.backupDigest||a.mode!==this.session.mode)return refusal;
   const shared=this.shared();if(!shared||shared.caPin!==a.oldTrust.caPin||shared.jwtPin!==a.oldTrust.jwtPin)return refusal;
   // Validate the actual backend credential file BEFORE quarantining an old target.
   if(!await this.scopeCredentials(a.scope))return refusal;
   const s=await this.store.inspect(node);
   if(!s||s.nodeUuid!==node||!s.enabled||s.address!==a.scope.address||s.revision!==a.revision||s.generation!==a.generation||proxyMode(s)!==a.proxyMode)return refusal;
   const state=action==='begin'?null:action==='commit'||action==='cancel'?'prepared':action==='beginRollback'?'scoped':'rollback_pending';
   if(s.state!==state||(state===null?(s.operationId!==null||s.scope!==null||s.oldTrust!==null):(s.operationId!==operation||s.scope?.scopeDigest!==a.scope.scopeDigest||!s.oldTrust||s.oldTrust.caPin!==a.oldTrust.caPin||s.oldTrust.serverPin!==a.oldTrust.serverPin||s.oldTrust.jwtPin!==a.oldTrust.jwtPin)))return refusal;
   if((state===null||state==='prepared')&&(a.generation!==null||a.proxyMode!=='absent'))return refusal;
   const b=await this.brokers.get(node);
   if(b.nodeUuid!==node||b.pin!==a.scope.serverPin||b.host!==a.topology.brokerHost||b.port!==a.topology.brokerPort||digest(b.marker)!==a.markerDigest||
   (a.proxyMode==='reverse'&&s.proxy!==b.marker))return refusal;
   const newer=action==='commit'||action==='beginRollback';
   const pin=newer?a.scope.serverPin:a.oldTrust.serverPin;
   const scoped=newer?a.scope:null;
   // This is a fixed GET, through single exact destination broker, even when
   // ordinary route intentionally invalid during quarantine.
   if(await this.health.probe({address:s.address,port:2222,pin,proxy:b.privateUrl(),isolatedScope:scoped})!=='verified')return refusal;
   if(action==='commit'){
    const direct=await this.health.probe({address:s.address,port:2222,pin,proxy:null,isolatedScope:scoped});
    if(direct!==(a.mode==='direct'?'verified':'unreachable'))return refusal;
   }
   const again=await this.proof.read(id);
   if(!valid(again,id,node,operation,action,this.clock())||!equal(again,a)||!this.allowed(node,operation))return refusal;
   const expires=Math.min(a.issuedAt,a.target.checkedAt,a.fence.checkedAt,a.topology.checkedAt)+30000;
   let revision:string|null;
   // Do NOT catch DB exceptions: uncertain commit must reach signed outcome_unknown,
   // never ambiguous "refused" with automatic rollback.
   switch(action){
    case 'begin':revision=await this.store.begin(a.scope,a.oldTrust,s.revision,operation,expires);break;
    case 'commit':revision=await this.store.commit(a.scope,operation,s.revision,a.markerDigest,a.mode==='reverse'?b.marker:null,a.mode,expires);break;
    case 'beginRollback':revision=await this.store.beginRollback(node,operation,s.revision,s.generation!,s.proxy,expires);break;
    case 'cancel':revision=await this.store.cancel(node,operation,s.revision,expires);break;
    case 'finishRollback':revision=await this.store.finishRollback(node,operation,s.revision,s.generation!,s.proxy,expires);break;
   }
   if(revision!==null&&!rev(revision))throw Error('Legacy outcome uncertain');
   return {revision};
  }finally{this.#busy=false;}
 }
}
