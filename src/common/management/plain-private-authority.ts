import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {isUuid,isPin} from '@common/axios/managed-route-core';
import {validEpoch,type PlainPrivateIdentity} from './plain-private-wire';
const ROOT='/run/remnawave-management/plain-operations';
function refuse():never{throw Error('PLAIN_PRIVATE_AUTHORITY_REFUSED');}
export async function readPlainPrivateAuthority(identity:PlainPrivateIdentity):Promise<{secret:string;authorityEpoch:string;expiresMs:number}>{
 if(process.getuid?.()!==0||!isUuid(identity.nodeUuid)||!/^[a-f0-9]{32}$/.test(identity.operationId)||!isPin(identity.scopeDigest))return refuse();
 for(const p of ['/run','/run/remnawave-management',ROOT]){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0||(p==='/run'?(s.mode&0o022)!==0:(s.mode&0o777)!==0o700))return refuse();}
 try{await lstat(ROOT+'/'+identity.nodeUuid+'.json.renew-pending');return refuse();}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const f=await open(ROOT+'/'+identity.nodeUuid+'.json',constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=await f.stat();if(!s.isFile()||s.uid!==0||s.nlink!==1||(s.mode&0o777)!==0o600||s.size<1||s.size>8192)return refuse();
  const b=Buffer.alloc(s.size+1);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}
  const end=await f.stat();if(n!==s.size||end.size!==s.size||end.mtimeMs!==s.mtimeMs)return refuse();
  const d=JSON.parse(b.subarray(0,n).toString('utf8')),now=Date.now();
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='authorityEpoch,expiresMs,issuedMs,nodeUuid,operationId,scopeDigest,secret,version'||d.version!==2||!validEpoch(d.authorityEpoch)||!Number.isSafeInteger(d.issuedMs)||d.issuedMs>now+30000||d.nodeUuid!==identity.nodeUuid||d.operationId!==identity.operationId||d.scopeDigest!==identity.scopeDigest||!isPin(d.secret)||!Number.isSafeInteger(d.expiresMs)||d.expiresMs<=now||d.expiresMs-d.issuedMs>900000||d.expiresMs<=d.issuedMs)return refuse();
  return {secret:d.secret,authorityEpoch:d.authorityEpoch,expiresMs:d.expiresMs};
 }finally{await f.close();}
}
