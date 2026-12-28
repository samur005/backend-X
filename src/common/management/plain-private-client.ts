import https from 'node:https';
import {randomBytes} from 'node:crypto';
import type {IMtlsOptions} from '@common/axios/axios.interfaces';
import {createPinnedAgent} from '@common/axios/managed-health-transport';
import {isMachineProxy} from '@common/axios/managed-socks-agent';
import {IsolatedScope,isolatedScopeValid} from '@common/axios/isolated-scope';
import {validManagedAddress} from '@common/axios/managed-route-core';
import {PLAIN_PRIVATE_PATH,PlainPrivateIdentity,PlainPrivateRequest,PlainPrivateResponse,PlainPrivateAction,signPrivateWire,validatePrivateResponse,validatePrivateRequest,validEpoch} from './plain-private-wire';
export type PrivateTransportAuthority={scope:IsolatedScope;identity:PlainPrivateIdentity;secret:string;authorityEpoch:string;expiresMs:number;proxy:string|null;authorization:string;mtls:IMtlsOptions;sni:string|undefined};
// The caller MUST resolve the exact approved route/broker/credential scope and
// operation authorization under its private fence. Never accept these from UI.
export async function callPlainPrivate(authority:PrivateTransportAuthority,action:PlainPrivateAction,payload:unknown):Promise<PlainPrivateResponse>{
 const a=authority,s=a.scope,now=Date.now();
 if(!isolatedScopeValid(s,s.nodeUuid,s.address,2222)||!validManagedAddress(s.address)||a.identity.nodeUuid!==s.nodeUuid||a.identity.scopeDigest!==s.scopeDigest||!validEpoch(a.authorityEpoch)||!Number.isSafeInteger(a.expiresMs)||a.expiresMs<=now||a.expiresMs>now+900000||a.proxy!==null&&!isMachineProxy(a.proxy)||!a.authorization.startsWith('Bearer ')||a.authorization.length>16384||/[\r\n]/.test(a.authorization)||!a.mtls.ca||!a.mtls.cert||!a.mtls.key)throw Error('PLAIN_PRIVATE_AUTHORITY_REFUSED');
 const request:PlainPrivateRequest={...a.identity,version:2,authorityEpoch:a.authorityEpoch,nonce:randomBytes(32).toString('hex'),time:now,action,payload};
 const mac=signPrivateWire(a.secret,'request',request);validatePrivateRequest(request,mac,a.secret,{...a.identity,authorityEpoch:a.authorityEpoch},now);
 const bytes=Buffer.from(JSON.stringify(request));if(bytes.length>4*1024*1024)throw Error('PLAIN_PRIVATE_REQUEST_REFUSED');
 return new Promise((resolve,reject)=>{
  const unknown=()=>Error('PLAIN_PRIVATE_OUTCOME_UNKNOWN');
  let agent:https.Agent;try{agent=createPinnedAgent(a.proxy,a.mtls,a.sni,s.serverPin);}catch{reject(unknown());return;}
  let req:ReturnType<typeof https.request>|undefined,done=false;
  const finish=(r?:PlainPrivateResponse)=>{if(done)return;done=true;clearTimeout(timer);req?.destroy();agent.destroy();r?resolve(r):reject(unknown());};
  const timer=setTimeout(()=>finish(),Math.min(115000,a.expiresMs-Date.now()));
  try{req=https.request({hostname:s.address,port:2222,path:PLAIN_PRIVATE_PATH,method:'POST',agent,
    headers:{Authorization:a.authorization,'X-Rwx-Plain-Mac':mac,'Content-Type':'application/json','Content-Length':bytes.length,Connection:'close',Accept:'application/json'}},response=>{
    if(response.statusCode!==200||!/^application\/json(?:;|$)/i.test(String(response.headers['content-type']))){finish();return;}
    const chunks:Buffer[]=[];let n=0;
    response.on('data',(b:Buffer)=>{n+=b.length;if(n>65536){finish();return;}chunks.push(b);});
    response.once('aborted',()=>finish());response.once('error',()=>finish());
    response.once('end',()=>{try{finish(validatePrivateResponse(JSON.parse(Buffer.concat(chunks).toString('utf8')),request,a.secret));}catch{finish();}});
  });req.once('error',()=>finish());req.end(bytes);}catch{finish();}
 });
}
