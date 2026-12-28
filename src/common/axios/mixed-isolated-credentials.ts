/** Root-private per-NEW-node control-plane credentials. No fallback to shared
 * CA/JWT when a DB scope exists. No issuer private keys in the backend. */
import {createHash,createPrivateKey,createPublicKey,verify,X509Certificate,KeyObject} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {join} from 'node:path';
import type {IMtlsOptions} from './axios.interfaces';
import {MixedIsolatedScope,mixedIsolatedScopeValid} from './mixed-isolated-scope';
export type ScopedCredentials={mtls:IMtlsOptions;authorization:string;jwtPublicKey:string};
export type SharedIdentity={ca:string;cert:string;jwtPublicKey:string};
export type MixedCredentialDocument={version:2;scope:MixedIsolatedScope;caCert:string;clientCert:string;clientKey:string;jwtPublicKey:string;jwtToken:string};
function safe(v:unknown):asserts v{if(!v)throw Error('Isolated node credentials unavailable');}
function exact(v:unknown,keys:string[]):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(',');}
function keyPin(key:KeyObject){return createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex');}
function certPin(cert:string){return keyPin(new X509Certificate(cert).publicKey);}
function pem(v:unknown,type:string):v is string{
 return typeof v==='string'&&v.length>0&&v.length<=16384&&v.startsWith('-----BEGIN '+type+'-----\n')&&v.trimEnd().endsWith('-----END '+type+'-----')&&v.split('-----BEGIN ').length===2;
}
function active(c:X509Certificate,now:number){return Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>now;}
function jwtValid(token:string,pub:KeyObject,now:number){
 if(token.length>16384||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return false;
 const [h,p,s]=token.split('.');
 const parse=(v:string)=>{const b=Buffer.from(v,'base64url');safe(b.toString('base64url')===v);return JSON.parse(b.toString('utf8'));};
 const head=parse(h),payload=parse(p);const seconds=Math.floor(now/1000);
 return exact(head,['alg','typ'])&&head.alg==='RS256'&&head.typ==='JWT'&&
 exact(payload,['uuid','username','role','iat','exp'])&&payload.uuid===null&&payload.username===null&&payload.role==='API'&&
 typeof payload.iat==='number'&&Number.isSafeInteger(payload.iat)&&payload.iat<=seconds&&typeof payload.exp==='number'&&Number.isSafeInteger(payload.exp)&&payload.exp>seconds&&payload.exp-payload.iat<=366*86400&&
 Buffer.from(s,'base64url').toString('base64url')===s&&verify('RSA-SHA256',Buffer.from(h+'.'+p),pub,Buffer.from(s,'base64url'));
}
export function validateMixedScopedCredentials(raw:unknown,scope:MixedIsolatedScope,shared:SharedIdentity,now=Date.now()):ScopedCredentials{
 try{
  safe(mixedIsolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)&&exact(raw,['version','scope','caCert','clientCert','clientKey','jwtPublicKey','jwtToken']));
  const d=raw as unknown as MixedCredentialDocument;
  safe(d.version===2&&mixedIsolatedScopeValid(d.scope,scope.nodeUuid,scope.address,2222)&&d.scope.scopeDigest===scope.scopeDigest&&
  pem(d.caCert,'CERTIFICATE')&&pem(d.clientCert,'CERTIFICATE')&&pem(d.clientKey,'PRIVATE KEY')&&pem(d.jwtPublicKey,'PUBLIC KEY')&&typeof d.jwtToken==='string');
  const ca=new X509Certificate(d.caCert),client=new X509Certificate(d.clientCert),privateKey=createPrivateKey(d.clientKey),pub=createPublicKey(d.jwtPublicKey);
  safe(ca.ca&&ca.verify(ca.publicKey)&&active(ca,now)&&!client.ca&&active(client,now)&&client.checkIssued(ca)&&client.verify(ca.publicKey)&&client.checkPrivateKey(privateKey)&&
   client.keyUsage?.includes('1.3.6.1.5.5.7.3.2')&&keyPin(ca.publicKey)===scope.caPin&&keyPin(client.publicKey)===scope.clientPin&&
   pub.asymmetricKeyType==='rsa'&&(pub.asymmetricKeyDetails?.modulusLength??0)>=2048&&keyPin(pub)===scope.jwtPin&&jwtValid(d.jwtToken,pub,now));
  // Do not accept re-use of the panel-wide trust issuer, client or JWT key.
  safe(scope.caPin!==certPin(shared.ca)&&scope.clientPin!==certPin(shared.cert)&&scope.jwtPin!==keyPin(createPublicKey(shared.jwtPublicKey)));
  return {mtls:{ca:d.caCert,cert:d.clientCert,key:d.clientKey},authorization:'Bearer '+d.jwtToken,jwtPublicKey:d.jwtPublicKey};
 }catch{throw Error('Isolated node credentials unavailable');}
}
export class PrivateMixedIsolatedCredentials{
 async get(scope:MixedIsolatedScope,shared:SharedIdentity):Promise<ScopedCredentials>{
  try{
   safe(process.getuid?.()===0&&mixedIsolatedScopeValid(scope,scope.nodeUuid,scope.address,2222));
   const base='/run/remnawave-management',dir=join(base,'isolated-credentials');
   for(const p of ['/run',base,dir]){const s=await lstat(p);safe(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(p==='/run'?(s.mode&0o022)===0:(s.mode&0o777)===0o700));}
   const f=await open(join(dir,scope.nodeUuid+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{
    const s=await f.stat();safe(s.isFile()&&s.uid===0&&s.nlink===1&&(s.mode&0o777)===0o600&&s.size>0&&s.size<=65536);
    const b=Buffer.alloc(65537);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}
    const end=await f.stat();safe(n===s.size&&end.size===s.size&&end.mtimeMs===s.mtimeMs);
    return validateMixedScopedCredentials(JSON.parse(b.subarray(0,n).toString('utf8')),scope,shared);
   }finally{await f.close();}
  }catch{throw Error('Isolated node credentials unavailable');}
 }
}
