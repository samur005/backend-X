import type {Prisma} from '@prisma/client';
import type {StartXrayCommand} from '@remnawave/node-contract';
import {randomBytes} from 'node:crypto';
import {CombinedProfileGeneration,type CombinedGeneration} from './combined-profile-generation';
import {buildMixedProfileBody} from './mixed-profile-snapshot';
import {buildMieruSyncRequest} from '@modules/mieru/mieru-payload';
import {mixedChallengeFor} from './mixed-runtime-receipt';
import {combinedChallengeFor,checkCombinedReceipt,exactSidecars,type CombinedSidecars,type CombinedChallenge,type CombinedReceipt} from './combined-runtime-receipt';
import {digest} from './plain-vless-recovery';
function refuse():never{throw Error('COMBINED_PROFILE_SNAPSHOT_REFUSED');}
export async function readQwdttMieruDesired(tx:Prisma.TransactionClient,nodeUuid:string):Promise<CombinedSidecars>{
 // Read only exact assigned, managed runtime fields. Never read VK cookie,
 // auth source, hash/link presentation or user traffic counters.
 const q=await tx.qwdttSettings.findUnique({where:{id:1},select:{enabled:true,nodeUuids:true,listenAddr:true,wgPort:true,dns:true,listenRaw:true,listenDirect:true,mainPassword:true}});
 let qwdtt:unknown=null,mieru:unknown=null;
 if(q?.enabled&&q.nodeUuids.includes(nodeUuid)){
  const rows=await tx.qwdttUsers.findMany({select:{enabled:true,password:true,user:{select:{username:true,status:true,hwidDeviceLimit:true,expireAt:true}}},orderBy:{userId:'asc'},take:50001});if(rows.length>50000)refuse();
  qwdtt={enabled:true,listenAddr:q.listenAddr,wgPort:q.wgPort,dns:q.dns,listenRaw:q.listenRaw,listenDirect:q.listenDirect,mainPassword:q.mainPassword,users:rows.map(r=>({username:r.user.username,password:r.password,label:r.user.username,maxDevices:r.user.hwidDeviceLimit??0,expiresAt:r.user.expireAt?Math.floor(r.user.expireAt.getTime()/1000):0,isDeactivated:!r.enabled||r.user.status!=='ACTIVE'}))};
 }
 const instance=await tx.mieruInstances.findUnique({where:{nodeUuid},select:{listen:true,listenPort:true,transport:true,trafficPatternSeed:true,trafficPatternUnlockAll:true}});
 const settings=await tx.mieruSettings.findUnique({where:{id:1},select:{enabled:true,mtu:true,userHintIsMandatory:true}});
 if(instance&&settings?.enabled){
  const users=await tx.mieruUsers.findMany({where:{enabled:true,user:{status:'ACTIVE'}},select:{name:true,password:true},orderBy:{userId:'asc'},take:50001});if(users.length>50000)refuse();
  mieru=buildMieruSyncRequest({settings,instance,users});
 }
 if(qwdtt===null&&mieru===null)return {qwdtt:null,mieru:null};
 return exactSidecars({qwdtt,mieru});
}
export async function buildCombinedSidecars(tx:Prisma.TransactionClient,nodeUuid:string):Promise<CombinedSidecars>{return exactSidecars(await readQwdttMieruDesired(tx,nodeUuid));}
export interface CombinedSnapshot{body:StartXrayCommand.Request;sidecars:CombinedSidecars;challenge:CombinedChallenge}
export async function snapshotCombinedProfile(gate:CombinedProfileGeneration,nodeUuid:string,op:string):Promise<CombinedSnapshot>{
 const s=await gate.snapshot(nodeUuid,async tx=>({xray:await buildMixedProfileBody(tx,nodeUuid),sidecars:await buildCombinedSidecars(tx,nodeUuid)}));
 const {xray,sidecars}=s.snapshot,c=mixedChallengeFor(xray.body,op,randomBytes(32).toString('hex'),s.generation,nodeUuid,xray.assetGeneration);
 if(c.tlsDigest!==xray.tlsDigest)refuse();return {body:xray.body,sidecars,challenge:combinedChallengeFor(xray.body,c,sidecars)};
}
/** Commit only when VLESS/HY config, TLS asset and independent sidecar inputs
 * still match receipt under the same database-wide guarded epoch. No network
 * or route activation inside this staged callback. */
export async function commitCombinedIfCurrent<T>(gate:CombinedProfileGeneration,nodeUuid:string,s:CombinedSnapshot,r:CombinedReceipt,commit:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>{
 if(s.challenge.xray.nodeUuid!==nodeUuid)refuse();
 return gate.commitIfCurrent(nodeUuid,s.challenge.xray.generation as CombinedGeneration,async tx=>{
  const verify=async()=>{const x=await buildMixedProfileBody(tx,nodeUuid),sidecars=await buildCombinedSidecars(tx,nodeUuid);
   if(digest(x.body)!==digest(s.body)||digest(sidecars)!==digest(s.sidecars)||x.assetGeneration!==s.challenge.xray.assetGeneration||x.tlsDigest!==s.challenge.xray.tlsDigest)refuse();checkCombinedReceipt(x.body,sidecars,s.challenge,r);};
  await verify();const result=await commit(tx);await verify();return result;
 });
}
