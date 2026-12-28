import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { StartXrayCommand } from '@remnawave/node-contract';
import { HashedSet } from '@remnawave/hashed-set';
import { XRayConfig } from '@common/helpers/xray-config/xray-config.validator';
import { captureMixedTLSAssets } from './mixed-tls-custody';
import { expectedMixedIdentity } from './mixed-inbound-identity';
import { checkMixedReceipt, mixedChallengeFor, type MixedRuntimeChallenge, type MixedRuntimeReceipt } from './mixed-runtime-receipt';
import { UserForConfigEntity } from '@modules/users/entities/users-for-config';
import { PlainProfileGeneration, type PlainGeneration } from './plain-profile-generation';
import { assertNoExternalReferences, digest, jsonWire } from './plain-vless-recovery';
const MAX_ROWS=50_000, BATCH=10_000;
type ProfileRow={id:bigint;name:string;countryCode:string;tags:string[];profileUuid:string;config:Prisma.JsonValue};
type InboundRow={uuid:string;tag:string};
type SnippetRow={name:string;snippet:Prisma.JsonValue};
function refuse():never{throw new Error('MIXED_PROFILE_SNAPSHOT_REFUSED');}
// Raw rows are read only through the transaction passed by the actual private
// generation wrapper. Never return credentials except to internal scoped apply.
async function* userStream(tx:Prisma.TransactionClient,ids:string[]):AsyncGenerator<UserForConfigEntity[]>{
 const inbounds=Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`));let last:bigint|null=null,count=0;
 for(;;){
  const cursor=last===null?Prisma.empty:Prisma.sql`AND u.id>${last}`;
  const rows:UserForConfigEntity[]=await tx.$queryRaw<UserForConfigEntity[]>`SELECT u.id, u.trojan_password AS "trojanPassword", u.vless_uuid::text AS "vlessUuid", u.ss_password AS "ssPassword", coalesce(json_agg(DISTINCT b.tag ORDER BY b.tag), '[]'::json) AS tags FROM public.users u INNER JOIN public.internal_squad_members m ON m.user_id=u.id INNER JOIN public.internal_squad_inbounds a ON a.internal_squad_uuid=m.internal_squad_uuid INNER JOIN public.config_profile_inbounds b ON b.uuid=a.inbound_uuid WHERE u.status='ACTIVE' ${cursor} AND a.inbound_uuid IN (${inbounds}) GROUP BY u.id ORDER BY u.id ASC LIMIT ${BATCH}`;
  if(!rows.length)return;count+=rows.length;if(count>MAX_ROWS)refuse();for(const row of rows){if(typeof row.id!=='bigint'||row.id<1n||(last!==null&&row.id<=last)||!Array.isArray(row.tags))refuse();last=row.id;}yield rows;if(rows.length<BATCH)return;
 }
}
export interface MixedProfileSnapshot { body:StartXrayCommand.Request; assetGeneration:string; tlsDigest:string }
export async function buildMixedProfileBody(tx:Prisma.TransactionClient,nodeUuid:string):Promise<MixedProfileSnapshot>{
 const rows=await tx.$queryRaw<ProfileRow[]>`SELECT n.id,n.name,n.country_code AS "countryCode",n.tags,n.active_config_profile_uuid::text AS "profileUuid",p.config FROM public.nodes n JOIN public.config_profiles p ON p.uuid=n.active_config_profile_uuid WHERE n.uuid=${nodeUuid}::uuid`;
 if(rows.length!==1)refuse();const n=rows[0];if(!Number.isSafeInteger(Number(n.id))||n.id<1n||!n.config||typeof n.config!=='object'||Array.isArray(n.config))refuse();
 const active=await tx.$queryRaw<InboundRow[]>`SELECT i.uuid::text AS uuid,i.tag FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds i ON i.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=${nodeUuid}::uuid AND i.profile_uuid=${n.profileUuid}::uuid ORDER BY i.tag`;
 if(!active.length||active.length>128||new Set(active.map(i=>i.tag)).size!==active.length)refuse();
 const snippets=await tx.$queryRaw<SnippetRow[]>`SELECT name,snippet FROM public.config_profile_snippets ORDER BY name`;
 const source=new XRayConfig(jsonWire(n.config) as object),snippetMap=new Map<string,unknown>();
 for(const row of snippets){assertNoExternalReferences(row.snippet);snippetMap.set(row.name,row.snippet);}
 try {
  source.cleanInboundClients(true);source.leaveInbounds(new Set(active.map(i=>i.tag)));source.replaceSnippets(snippetMap);
  // No call to processCertificates()/readPemLines. Only root-provisioned, flat
  // custody references are opened and securely paired, after assigned filters.
  const captured=await captureMixedTLSAssets(source.getConfig());
  const effective=new XRayConfig(captured.config as object),hash=effective.getConfigHash(),sets=new Map<string,HashedSet>();
  try {
   for await(const batch of userStream(tx,active.map(i=>i.uuid)))effective.includeUserBatch(batch,sets);
   const body=jsonWire({xrayConfig:effective.getConfig(),internals:{metadata:{uuid:nodeUuid,name:n.name,countryCode:n.countryCode,id:Number(n.id),tags:n.tags},integrations:{},forceRestart:true,hashes:{emptyConfig:hash,inbounds:Array.from(sets.entries()).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([tag,set])=>({usersCount:set.size,hash:set.hash64String,tag}))}}}) as StartXrayCommand.Request;
   const actual=expectedMixedIdentity(body.xrayConfig,body.internals.hashes).map(i=>i.tag),assigned=active.map(i=>i.tag).sort();
   if(actual.length!==assigned.length||actual.some((tag,i)=>tag!==assigned[i]))refuse();
   return {body,assetGeneration:captured.assetGeneration,tlsDigest:captured.tlsDigest};
  }finally{for(const [,set] of sets)set.clear();sets.clear();}
 }finally{snippetMap.clear();}
}
export async function snapshotMixedProfile(gate:PlainProfileGeneration,nodeUuid:string,operationId:string):Promise<{body:StartXrayCommand.Request;challenge:MixedRuntimeChallenge}>{
 const s=await gate.snapshot(nodeUuid,tx=>buildMixedProfileBody(tx,nodeUuid));
 const c=mixedChallengeFor(s.snapshot.body,operationId,randomBytes(32).toString('hex'),s.generation,nodeUuid,s.snapshot.assetGeneration);
 if(c.tlsDigest!==s.snapshot.tlsDigest)refuse();return {body:s.snapshot.body,challenge:c};
}
/** Must remain under the generation transaction; never perform network work
 * inside the callback. Re-read TLS source and exact scoped body before and
 * after DB CAS. No release without qualified filesystem writer fencing. */
export async function commitMixedProfileIfCurrent<T>(gate:PlainProfileGeneration,nodeUuid:string,body:StartXrayCommand.Request,challenge:MixedRuntimeChallenge,receipt:MixedRuntimeReceipt,commit:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>{
 if(challenge.nodeUuid!==nodeUuid)refuse();
 return gate.commitIfCurrent(nodeUuid,challenge.generation as PlainGeneration,async tx=>{
  const verify=async()=>{const current=await buildMixedProfileBody(tx,nodeUuid);if(digest(current.body)!==digest(body)||current.tlsDigest!==challenge.tlsDigest)refuse();checkMixedReceipt(current.body,challenge,receipt,current.assetGeneration);};
  await verify();const result=await commit(tx);await verify();return result;
 });
}
