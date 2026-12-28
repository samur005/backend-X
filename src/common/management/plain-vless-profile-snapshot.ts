import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { StartXrayCommand } from '@remnawave/node-contract';
import { prepareXrayConfig } from '@modules/users/queries/get-prepared-config-with-users/prepare-xray-config';
import { UserForConfigEntity } from '@modules/users/entities/users-for-config';
import { PlainProfileGeneration } from './plain-profile-generation';
import { assertNoExternalReferences, challengeFor, expectedVlessUsers, jsonWire, PlainRecoveryChallenge } from './plain-vless-recovery';
const MAX_ROWS=50_000, BATCH=10_000;
type ProfileRow={id:bigint;name:string;countryCode:string;tags:string[];profileUuid:string;config:Prisma.JsonValue};
type InboundRow={uuid:string;tag:string};
type SnippetRow={name:string;snippet:Prisma.JsonValue};
function refuse():never{throw new Error('PLAIN_VLESS_PROFILE_SNAPSHOT_REFUSED');}
// Raw rows are read only through the transaction passed by the actual private
// generation wrapper. Never return credentials except to internal scoped apply.
async function* userStream(tx:Prisma.TransactionClient,ids:string[]):AsyncGenerator<UserForConfigEntity[]>{
 const inbounds=Prisma.join(ids.map(id=>Prisma.sql`${id}::uuid`));let last:bigint|null=null,count=0;
 for(;;){
  const cursor=last===null?Prisma.empty:Prisma.sql`AND u.id>${last}`;
  const rows:UserForConfigEntity[]=await tx.$queryRaw<UserForConfigEntity[]>`SELECT u.id, u.trojan_password AS "trojanPassword", u.vless_uuid::text AS "vlessUuid", u.ss_password AS "ssPassword", coalesce(json_agg(DISTINCT b.tag), '[]'::json) AS tags FROM public.users u INNER JOIN public.internal_squad_members m ON m.user_id=u.id INNER JOIN public.internal_squad_inbounds a ON a.internal_squad_uuid=m.internal_squad_uuid INNER JOIN public.config_profile_inbounds b ON b.uuid=a.inbound_uuid WHERE u.status='ACTIVE' ${cursor} AND a.inbound_uuid IN (${inbounds}) GROUP BY u.id ORDER BY u.id ASC LIMIT ${BATCH}`;
  if(!rows.length)return;count+=rows.length;if(count>MAX_ROWS)refuse();for(const row of rows){if(typeof row.id!=='bigint'||row.id<1n||(last!==null&&row.id<=last)||!Array.isArray(row.tags))refuse();last=row.id;}yield rows;if(rows.length<BATCH)return;
 }
}
export async function buildPlainVlessBody(tx:Prisma.TransactionClient,nodeUuid:string):Promise<StartXrayCommand.Request>{
 const rows=await tx.$queryRaw<ProfileRow[]>`SELECT n.id,n.name,n.country_code AS "countryCode",n.tags,n.active_config_profile_uuid::text AS "profileUuid",p.config FROM public.nodes n JOIN public.config_profiles p ON p.uuid=n.active_config_profile_uuid WHERE n.uuid=${nodeUuid}::uuid`;
 if(rows.length!==1)refuse();const n=rows[0];if(!Number.isSafeInteger(Number(n.id))||n.id<1n||!n.config||typeof n.config!=='object'||Array.isArray(n.config))refuse();
 const active=await tx.$queryRaw<InboundRow[]>`SELECT i.uuid::text AS uuid,i.tag FROM public.config_profile_inbounds_to_nodes a JOIN public.config_profile_inbounds i ON i.uuid=a.config_profile_inbound_uuid WHERE a.node_uuid=${nodeUuid}::uuid AND i.profile_uuid=${n.profileUuid}::uuid ORDER BY i.tag`;
 if(!active.length||active.length>128)refuse();const snippets=await tx.$queryRaw<SnippetRow[]>`SELECT name,snippet FROM public.config_profile_snippets ORDER BY name`;
 assertNoExternalReferences(n.config);for(const s of snippets)assertNoExternalReferences(s.snippet);
 const prepared=await prepareXrayConfig({profile:n.config,snippets,activeInbounds:active,users:userStream(tx,active.map(i=>i.uuid))});
 const body=jsonWire({xrayConfig:prepared.config,internals:{metadata:{uuid:nodeUuid,name:n.name,countryCode:n.countryCode,id:Number(n.id),tags:n.tags},integrations:{},forceRestart:true,hashes:prepared.hashesPayload}}) as StartXrayCommand.Request;
 const actual=expectedVlessUsers(body).map(i=>i.tag);const assigned=active.map(i=>i.tag).sort();if(actual.length!==assigned.length||actual.some((tag,i)=>tag!==assigned[i]))refuse();return body;
}
export async function snapshotPlainVless(gate:PlainProfileGeneration,nodeUuid:string,operationId:string):Promise<{body:StartXrayCommand.Request;challenge:PlainRecoveryChallenge}>{
 const s=await gate.snapshot(nodeUuid,tx=>buildPlainVlessBody(tx,nodeUuid));
 const challenge=challengeFor(s.snapshot,operationId,randomBytes(32).toString('hex'),s.generation,nodeUuid);return {body:s.snapshot,challenge};
}

import {PlainRecoveryLedger,PlainClaim} from './plain-recovery-ledger';
/** Claim and snapshot in one exact generation-held DB transaction, so an
 * ordinary user/profile update cannot land between claim and snapshot. */
export async function claimPlainVlessSnapshot(gate:PlainProfileGeneration,nodeUuid:string,operationId:string,claimId:string,deadline:number):Promise<{claim:PlainClaim;body:StartXrayCommand.Request;challenge:PlainRecoveryChallenge}|null>{
 return gate.claimAndRead(nodeUuid,async(tx,generation)=>{
  const claim=await new PlainRecoveryLedger(tx).claim(nodeUuid,claimId,deadline);if(!claim)return null;
  if(claim.operationId!==operationId||claim.claimGeneration!==generation)throw Error('PLAIN_CLAIM_SNAPSHOT_REFUSED');
  const body=await buildPlainVlessBody(tx,nodeUuid),challenge=challengeFor(body,operationId,randomBytes(32).toString('hex'),generation,nodeUuid);
  return {claim,body,challenge};
 });
}
