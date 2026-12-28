import https from 'node:https';
import {randomBytes} from 'node:crypto';
import type {IMtlsOptions} from '@common/axios/axios.interfaces';
import {createPinnedAgent} from '@common/axios/managed-health-transport';
import {isMachineProxy} from '@common/axios/managed-socks-agent';
import {MixedIsolatedScope,mixedIsolatedScopeValid} from '@common/axios/mixed-isolated-scope';
import {validManagedAddress} from '@common/axios/managed-route-core';
import {MIXED_PRIVATE_PATH,MixedPrivateIdentity,MixedPrivateRequest,MixedPrivateResponse,MixedPrivateAction,signMixedPrivateWire,validateMixedPrivateResponse,validateMixedPrivateRequest,validEpoch} from './mixed-private-wire';
export type MixedPrivateTransportAuthority={scope:MixedIsolatedScope;identity:MixedPrivateIdentity;secret:string;authorityEpoch:string;expiresMs:number;proxy:string|null;authorization:string;mtls:IMtlsOptions;sni:string|undefined};
// The caller MUST resolve the exact approved route/broker/credential scope and
// operation authorization under its private fence. Never accept these from UI.
export async function callMixedPrivate(authority:MixedPrivateTransportAuthority,action:MixedPrivateAction,payload:unknown):Promise<MixedPrivateResponse>{
 const a=authority,s=a.scope,now=Date.now();
 if(!mixedIsolatedScopeValid(s,s.nodeUuid,s.address,2222)||!validManagedAddress(s.address)||a.identity.nodeUuid!==s.nodeUuid||a.identity.scopeDigest!==s.scopeDigest||!validEpoch(a.authorityEpoch)||!Number.isSafeInteger(a.expiresMs)||a.expiresMs<=now||a.expiresMs>now+900000||a.proxy!==null&&!isMachineProxy(a.proxy)||!a.authorization.startsWith('Bearer ')||a.authorization.length>16384||/[\r\n]/.test(a.authorization)||!a.mtls.ca||!a.mtls.cert||!a.mtls.key)throw Error('MIXED_PRIVATE_AUTHORITY_REFUSED');
 const request:MixedPrivateRequest={...a.identity,version:3,authorityEpoch:a.authorityEpoch,nonce:randomBytes(32).toString('hex'),time:now,action,payload};
 const mac=signMixedPrivateWire(a.secret,'request',request);validateMixedPrivateRequest(request,mac,a.secret,{...a.identity,authorityEpoch:a.authorityEpoch},now);
 const bytes=Buffer.from(JSON.stringify(request));if(bytes.length>4*1024*1024)throw Error('MIXED_PRIVATE_REQUEST_REFUSED');
 return new Promise((resolve,reject)=>{
  const unknown=()=>Error('MIXED_PRIVATE_OUTCOME_UNKNOWN');
  let agent:https.Agent;try{agent=createPinnedAgent(a.proxy,a.mtls,a.sni,s.serverPin);}catch{reject(unknown());return;}
  let req:ReturnType<typeof https.request>|undefined,done=false;
  const finish=(r?:MixedPrivateResponse)=>{if(done)return;done=true;clearTimeout(timer);req?.destroy();agent.destroy();r?resolve(r):reject(unknown());};
  const timer=setTimeout(()=>finish(),Math.min(115000,a.expiresMs-Date.now()));
  try{req=https.request({hostname:s.address,port:2222,path:MIXED_PRIVATE_PATH,method:'POST',agent,
    headers:{Authorization:a.authorization,'X-Rwx-Mixed-Mac':mac,'Content-Type':'application/json','Content-Length':bytes.length,Connection:'close',Accept:'application/json'}},response=>{
    if(response.statusCode!==200||!/^application\/json(?:;|$)/i.test(String(response.headers['content-type']))){finish();return;}
    const chunks:Buffer[]=[];let n=0;
    response.on('data',(b:Buffer)=>{n+=b.length;if(n>65536){finish();return;}chunks.push(b);});
    response.once('aborted',()=>finish());response.once('error',()=>finish());
    response.once('end',()=>{try{finish(validateMixedPrivateResponse(JSON.parse(Buffer.concat(chunks).toString('utf8')),request,a.secret));}catch{finish();}});
  });req.once('error',()=>finish());req.end(bytes);}catch{finish();}
 });
}
