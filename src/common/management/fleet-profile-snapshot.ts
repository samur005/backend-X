import type {Prisma} from '@prisma/client';
import type {StartXrayCommand} from '@remnawave/node-contract';
import type {INodeAwgSyncRequest} from '@common/axios/awg-node.contract';
import type {INodeOlcrtcSyncRequest} from '@common/axios/olcrtc-node.contract';
import type {INodeSingboxSyncRequest} from '@common/axios/singbox-node.contract';
import {createPrivateKey,createPublicKey,X509Certificate,randomBytes} from 'node:crypto';
import {isIP} from 'node:net';
import {FleetProfileGeneration,type FleetGeneration} from './fleet-profile-generation';
import {buildMixedProfileBody} from './mixed-profile-snapshot';
import {readQwdttMieruDesired} from './combined-profile-snapshot';
import type {CombinedSidecars} from './combined-runtime-receipt';
import {mixedChallengeFor,type MixedRuntimeChallenge} from './mixed-runtime-receipt';
import {buildAwgNodePayload} from '@modules/awg/awg-payload';
import {buildOlcrtcNodePayload} from '@modules/olcrtc/olcrtc-payload';
import {buildSingboxSyncRequest} from '@modules/anytls/anytls-payload';
import {buildNaiveSection,mergeSingboxPayload} from '@modules/naive/naive-payload';
import {digest,jsonWire} from './plain-vless-recovery';
import {fleetChallengeFor,type FleetChallenge,checkFleetReceipt,type FleetReceipt} from './fleet-runtime-receipt';

function refuse():never{throw Error('FLEET_PROFILE_SNAPSHOT_REFUSED');}
const LIMIT=50000;
function bounded<T>(a:T[]):T[]{if(a.length>LIMIT)refuse();return a;}
function key32(k:string):boolean{return /^[A-Za-z0-9+/]{43}=$/.test(k)&&Buffer.from(k,'base64').length===32&&Buffer.from(k,'base64').toString('base64')===k;}
function exactString(s:string,max:number):boolean{return !!s&&Buffer.byteLength(s)<=max&&!/[\x00-\x1f\x7f]/.test(s);}
function validPort(p:number):boolean{return Number.isSafeInteger(p)&&p>=1&&p<=65535;}
/** Unreleased all-family snapshot. Only exact PEM assets and an already chosen
 * room are currently eligible; no automatic room creation, external file reads,
 * or host discovery. Source config remains read-only. Independent proofs
 * from the target are still required before authorizing a route. */
export interface FleetSidecars extends CombinedSidecars{
 awg:INodeAwgSyncRequest|null;
 olcrtc:INodeOlcrtcSyncRequest|null;
 singbox:INodeSingboxSyncRequest|null;
}
function assertPem(tls:{certificate?:string;key?:string;certificatePath?:string;keyPath?:string;auto?:boolean}):void{
 if(tls.auto||tls.certificatePath||tls.keyPath||!tls.certificate||!tls.key||Buffer.byteLength(tls.certificate)>1024*1024||Buffer.byteLength(tls.key)>65536)refuse();
 try{
  const c=new X509Certificate(tls.certificate);const k=createPublicKey(createPrivateKey(tls.key));
  if(!c.publicKey.equals(k)||Date.parse(c.validFrom)>Date.now()||Date.parse(c.validTo)<=Date.now())refuse();
 }catch{refuse();}
}
export async function buildFleetSidecars(tx:Prisma.TransactionClient,nodeUuid:string):Promise<FleetSidecars>{
 const common=await readQwdttMieruDesired(tx,nodeUuid);
 let awg:INodeAwgSyncRequest|null=null,olcrtc:INodeOlcrtcSyncRequest|null=null,singbox:INodeSingboxSyncRequest|null=null;
 const aws=await tx.awgSettings.findUnique({where:{id:1},select:{enabled:true}});
 if(aws?.enabled){
  const ai=await tx.awgInstances.findUnique({where:{nodeUuid},select:{uuid:true,listenPort:true,listen:true,privateKey:true,publicKey:true,subnet:true,mtu:true,dns:true,keepalive:true,allowedIps:true,endpoint:true,version:true,jc:true,jmin:true,jmax:true,s1:true,s2:true,s3:true,s4:true,h1:true,h2:true,h3:true,h4:true,i1:true,i2:true,i3:true,i4:true,i5:true,headerProtectionKey:true,contentPaddingAddition:true,rekeyAfterTime:true,rekeyTimeout:true,rejectAfterTime:true,keepaliveTimeout:true,maxHandshakeAttempts:true,randomTrailers:true,disableCookies:true}});
  if(ai){
   // Client private keys, traffic and handshakes never enter the snapshot.
   const peers=bounded(await tx.awgPeers.findMany({where:{instanceUuid:ai.uuid,bound:true,enabled:true,user:{status:'ACTIVE'}},select:{publicKey:true,presharedKey:true,address:true,enabled:true,bound:true,user:{select:{status:true}}},orderBy:{userId:'asc'},take:LIMIT+1}));
   if(!key32(ai.privateKey)||!key32(ai.publicKey)||!validPort(ai.listenPort)||!['1.0','1.5','2.0','2.5','3.0','3.1'].includes(ai.version)||!/^([0-9.]+)\/(1[6-9]|2[0-9])$/.test(ai.subnet)||isIP(ai.subnet.split('/')[0])!==4)refuse();
   for(const p of peers)if(!key32(p.publicKey)||p.presharedKey&&!key32(p.presharedKey)||isIP(p.address.replace(/\/32$/,''))!==4)refuse();
   if(new Set(peers.map(p=>p.publicKey)).size!==peers.length||new Set(peers.map(p=>p.address.replace(/\/32$/,''))).size!==peers.length)refuse();
   awg=buildAwgNodePayload({enabled:true,nodeDisabled:false,instance:ai,peers});if(!awg.enabled||!awg.instance)refuse();
  }
 }
 const os=await tx.olcrtcSettings.findUnique({where:{id:1},select:{enabled:true,defaultTransport:true,defaultJitsiInstance:true,dns:true,maxSessionDuration:true}});
 if(os?.enabled){
  const server=await tx.olcrtcServers.findUnique({where:{nodeUuid},select:{enabled:true,provider:true,transport:true,roomId:true,autoGenerateRoom:true,jitsiInstance:true,authToken:true,dns:true,maxSessionDuration:true,dtlsProfile:true,statsPort:true,transportOptions:true,debug:true}});
  if(server?.enabled){
   // Existing room only: the managed operation must never silently create an
   // externally hosted room or mutate the provider account.
   if(!exactString(server.roomId.trim(),2048)||!validPort(server.statsPort))refuse();
   const peers=bounded(await tx.olcrtcPeers.findMany({where:{enabled:true,user:{status:'ACTIVE'}},select:{enabled:true,key:true,user:{select:{id:true,status:true}}},orderBy:{userId:'asc'},take:LIMIT+1}));
   if(peers.some(p=>!/^[0-9a-f]{64}$/.test(p.key))||new Set(peers.map(p=>p.key)).size!==peers.length||!peers.length)refuse();
   olcrtc=buildOlcrtcNodePayload({settings:os,nodeDisabled:false,server,peers});if(!olcrtc.enabled||!olcrtc.instance?.roomId||olcrtc.instance.autoGenerateRoom||!olcrtc.instance.transport)refuse();
  }
 }
 const ats=await tx.anyTlsSettings.findUnique({where:{id:1},select:{enabled:true,paddingScheme:true,defaultSni:true,defaultAlpn:true,defaultInsecure:true,defaultCertificatePem:true,defaultKeyPem:true}});
 const ns=await tx.naiveSettings.findUnique({where:{id:1},select:{enabled:true,defaultNetwork:true,defaultQuicCongestionControl:true,defaultSni:true,defaultAlpn:true,defaultInsecure:true,defaultCertificatePem:true,defaultKeyPem:true}});
 let at:INodeSingboxSyncRequest|null=null;let naive:ReturnType<typeof buildNaiveSection>=null;
 if(ats?.enabled){
  const i=await tx.anyTlsInstances.findUnique({where:{nodeUuid},select:{listen:true,listenPort:true,sni:true,alpn:true,insecure:true,certSource:true,certificatePem:true,keyPem:true,certificatePath:true,keyPath:true,paddingScheme:true}});
  if(i){
   if(i.certSource!=='pem'||!validPort(i.listenPort))refuse();
   const users=bounded(await tx.anyTlsUsers.findMany({where:{enabled:true,user:{status:'ACTIVE'}},select:{name:true,password:true},orderBy:{userId:'asc'},take:LIMIT+1}));
   if(!users.length||users.some(u=>!exactString(u.name,256)||!exactString(u.password,512))||new Set(users.map(u=>u.password)).size!==users.length)refuse();
   at=buildSingboxSyncRequest({settings:ats,instance:i,users});if(!at.anytls)refuse();assertPem(at.anytls.tls);
  }
 }
 if(ns?.enabled){
  const i=await tx.naiveInstances.findUnique({where:{nodeUuid},select:{listen:true,listenPort:true,network:true,quicCongestionControl:true,sni:true,alpn:true,insecure:true,certSource:true,certificatePem:true,keyPem:true,certificatePath:true,keyPath:true}});
  if(i){
   if(i.certSource!=='pem'||!validPort(i.listenPort))refuse();
   const users=bounded(await tx.naiveUsers.findMany({where:{enabled:true,user:{status:'ACTIVE'}},select:{name:true,password:true},orderBy:{userId:'asc'},take:LIMIT+1}));
   if(users.some(u=>!exactString(u.name,256)||!exactString(u.password,512)))refuse();
   naive=buildNaiveSection({settings:ns,instance:i,users});if(!naive||naive.users.length!==users.length)refuse();assertPem(naive.tls);
  }
 }
 singbox=mergeSingboxPayload(at,naive);if(singbox&&!singbox.enabled)refuse();
 const s={...common,awg,olcrtc,singbox};if(!Object.values(s).some(v=>v!==null))refuse();
 return jsonWire(s) as FleetSidecars;
}
export interface FleetSnapshot{body:StartXrayCommand.Request;sidecars:FleetSidecars;challenge:FleetChallenge}
export async function snapshotFleetProfile(gate:FleetProfileGeneration,nodeUuid:string,op:string):Promise<FleetSnapshot>{
 const s=await gate.snapshot(nodeUuid,async tx=>({xray:await buildMixedProfileBody(tx,nodeUuid),sidecars:await buildFleetSidecars(tx,nodeUuid)}));
 const {xray,sidecars}=s.snapshot,c=mixedChallengeFor(xray.body,op,randomBytes(32).toString('hex'),s.generation,nodeUuid,xray.assetGeneration);
 if(c.tlsDigest!==xray.tlsDigest)refuse();
 return{body:xray.body,sidecars,challenge:fleetChallengeFor(xray.body,c,sidecars)};
}

export async function commitFleetIfCurrent<T>(gate:FleetProfileGeneration,nodeUuid:string,s:FleetSnapshot,r:FleetReceipt,commit:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>{
 if(s.challenge.xray.nodeUuid!==nodeUuid)refuse();
 return gate.commitIfCurrent(nodeUuid,s.challenge.xray.generation as FleetGeneration,async tx=>{
  const verify=async()=>{const x=await buildMixedProfileBody(tx,nodeUuid),sidecars=await buildFleetSidecars(tx,nodeUuid);
   if(digest(x.body)!==digest(s.body)||digest(sidecars)!==digest(s.sidecars)||x.assetGeneration!==s.challenge.xray.assetGeneration||x.tlsDigest!==s.challenge.xray.tlsDigest)refuse();
   checkFleetReceipt(x.body,sidecars,s.challenge,r);
  };await verify();const result=await commit(tx);await verify();return result;
 });
}
