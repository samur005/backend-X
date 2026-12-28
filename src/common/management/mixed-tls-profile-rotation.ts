import {createHash} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {PlainProfileGeneration} from './plain-profile-generation';
import {captureMixedTLSAssets} from './mixed-tls-custody';
import {digest,jsonWire} from './plain-vless-recovery';
const ROOT='/var/lib/remnawave-management/tls-assets/';
const HEX=/^[0-9a-f]{64}$/;const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function refuse():never{throw Error('MIXED_TLS_PROFILE_ROTATION_REFUSED');}
function object(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))return refuse();return v as Record<string,unknown>;}
function sha(v:Buffer){return createHash('sha256').update(v).digest('hex');}
function pem(v:unknown):Buffer{if(!Array.isArray(v)||v.some(s=>typeof s!=='string'))return refuse();return Buffer.from(v.join('\n')+'\n');}
export interface ImportedTLSAsset {domain:string;certbotGeneration:string;pairDigest:string;certificateSha:string;certificateFile:string;keyFile:string}
export interface RotationPlan {nodeUuid:string;profileUuid:string;tag:string;oldCertificateFile:string;oldKeyFile:string;asset:ImportedTLSAsset}
function valid(p:RotationPlan):void{
 const a=p.asset;if(!UUID.test(p.nodeUuid)||!UUID.test(p.profileUuid)||typeof p.tag!=='string'||p.tag.length<1||p.tag.length>256||!a||Object.keys(a).sort().join(',')!=='certbotGeneration,certificateFile,certificateSha,domain,keyFile,pairDigest'||
 typeof a.domain!=='string'||a.domain.length>253||a.domain.split('.').length<2||a.domain.split('.').some(s=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))||!/[a-z]/.test(a.domain.split('.').at(-1)!)||!HEX.test(a.pairDigest)||!HEX.test(a.certificateSha)||!/^[1-9][0-9]{0,8}$/.test(a.certbotGeneration)||a.certificateFile!==ROOT+'tls-'+a.pairDigest+'.crt'||a.keyFile!==ROOT+'tls-'+a.pairDigest+'.key')refuse();
 const live='/etc/letsencrypt/live/'+a.domain+'/';
 const old=p.oldCertificateFile.startsWith(ROOT)&&p.oldCertificateFile.endsWith('.crt')?p.oldCertificateFile.slice(ROOT.length,-4):null;
 if(!((p.oldCertificateFile===live+'fullchain.pem'&&p.oldKeyFile===live+'privkey.pem')||(old!==null&&/^tls-[0-9a-f]{64}$/.test(old)&&p.oldKeyFile===ROOT+old+'.key')))refuse();
}
async function verifyAsset(a:ImportedTLSAsset):Promise<void>{
 const material=object((await captureMixedTLSAssets({inbounds:[{tag:'asset',protocol:'hysteria',streamSettings:{security:'tls',tlsSettings:{certificates:[{certificateFile:a.certificateFile,keyFile:a.keyFile}]}}}]})).config);
 const inbound=object((material.inbounds as unknown[])[0]),stream=object(inbound.streamSettings),tls=object(stream.tlsSettings),pair=object((tls.certificates as unknown[])[0]);
 const cert=pem(pair.certificate),key=pem(pair.key),len=Buffer.alloc(8);len.writeBigUInt64BE(BigInt(cert.length));
 if(sha(cert)!==a.certificateSha||sha(Buffer.concat([len,cert,key]))!==a.pairDigest)refuse();
}
/** Private root-authorized single-node profile pointer migration. Immutable
 * generation files stay intact. Shared profiles are refused, not silently
 * changed for other nodes. No files are read through ordinary certbot paths. */
export async function rotateMixedTLSProfile(gate:PlainProfileGeneration,p:RotationPlan):Promise<boolean>{
 valid(p);
 return gate.claimAndRead(p.nodeUuid,async tx=>{
  const rows=await tx.$queryRaw<{config:Prisma.JsonValue}[]>`SELECT p.config FROM public.config_profiles p JOIN public.nodes n ON n.active_config_profile_uuid=p.uuid WHERE n.uuid=${p.nodeUuid}::uuid AND p.uuid=${p.profileUuid}::uuid AND NOT EXISTS(SELECT FROM public.nodes other WHERE other.active_config_profile_uuid=p.uuid AND other.uuid<>n.uuid) FOR UPDATE OF p`;
  if(rows.length!==1)return refuse();
  const inboundRows=await tx.$queryRaw<{tag:string}[]>`SELECT i.tag FROM public.config_profile_inbounds i JOIN public.config_profile_inbounds_to_nodes a ON a.config_profile_inbound_uuid=i.uuid WHERE a.node_uuid=${p.nodeUuid}::uuid AND i.profile_uuid=${p.profileUuid}::uuid AND i.tag=${p.tag}`;
  if(inboundRows.length!==1)return refuse();
  const old=rows[0].config,config=object(jsonWire(old));if(!Array.isArray(config.inbounds))return refuse();const inbounds=config.inbounds.map(object).filter(x=>x.tag===p.tag);if(inbounds.length!==1)return refuse();
  const stream=object(inbounds[0].streamSettings),tls=object(stream.tlsSettings);if(stream.security!=='tls'||!Array.isArray(tls.certificates))return refuse();
  const matches=tls.certificates.map(object).filter(x=>x.certificateFile===p.oldCertificateFile&&x.keyFile===p.oldKeyFile);if(matches.length!==1||Object.hasOwn(matches[0],'certificate')||Object.hasOwn(matches[0],'key'))return refuse();
  await verifyAsset(p.asset);
  matches[0].certificateFile=p.asset.certificateFile;matches[0].keyFile=p.asset.keyFile;
  if(digest(config)===digest(old))return false;
  if(await tx.$executeRaw`UPDATE public.config_profiles SET config=${JSON.stringify(config)}::jsonb,updated_at=clock_timestamp() WHERE uuid=${p.profileUuid}::uuid AND config=${JSON.stringify(old)}::jsonb`!==1)return refuse();
  await verifyAsset(p.asset);return true;
 });
}
