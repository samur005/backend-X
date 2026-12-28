import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import { GetNodeHealthCheckCommand } from '@remnawave/node-contract';
import type { IMtlsOptions } from './axios.interfaces';
import { createManagedIdentityCheck } from './managed-node-identity';
import { MtlsSocksProxyAgent } from './mtls-agent';
import { ManagedSocksAgent,isMachineProxy } from './managed-socks-agent';
import type { HealthState,ProbeTarget } from './managed-route-core';

const UNREACHABLE=new Set(['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ETIMEDOUT']);
const MAX_HEALTH_BYTES=64*1024;
export function createPinnedAgent(proxy:string|null,mtls:IMtlsOptions,
                                  sni:string|undefined,pin:string):https.Agent {
    // Each managed request owns a fresh agent. No cross-node cache and no
    // reuse of previous TLS connection/session across revision or pin changes.
    return proxy===null?new https.Agent({...mtls,
        keepAlive:false,maxCachedSessions:0,minVersion:'TLSv1.3',
        rejectUnauthorized:true,servername:sni,checkServerIdentity:createManagedIdentityCheck(pin),
    }):isMachineProxy(proxy)?new ManagedSocksAgent(proxy,mtls,sni,pin):new MtlsSocksProxyAgent(proxy,mtls,sni,pin);
}
function classify(error:unknown,tcpConnected:boolean,tlsConnected:boolean,direct:boolean):HealthState{
    const code=(error as {code?:unknown})?.code;
    if(code==='RWX_NODE_IDENTITY_MISMATCH')return 'identity_error';
    if(code==='RWX_BROKER_AUTH_FAILED')return 'auth_error';
    if(typeof code==='string' && (code.startsWith('ERR_TLS_')||code.startsWith('ERR_SSL_')||
       ['UNABLE_TO_VERIFY_LEAF_SIGNATURE','CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','SELF_SIGNED_CERT_IN_CHAIN',
        'DEPTH_ZERO_SELF_SIGNED_CERT','CERT_SIGNATURE_FAILURE'].includes(code)))return 'identity_error';
    if(direct&&!tcpConnected&&!tlsConnected&&typeof code==='string'&&UNREACHABLE.has(code))
        return 'unreachable';
    return 'unknown';
}

/** Low-level authenticated health request. Called only with target validated
 * by ManagedRouteManager. No redirects, env HTTP proxy, response bodies,
 * request URLs or errors leak to caller. A reachable TLS peer sending a
 * valid authenticated API response (even Xray stopped) is healthy for
 * *management* capability. */
export function probePinnedHealth(
    target:ProbeTarget, authorization:string, mtls:IMtlsOptions,
    sni:string|undefined, timeoutMs=15000,
):Promise<HealthState>{
    return new Promise(resolve=>{
        if(!authorization.startsWith('Bearer ')||authorization.length>16384||
           /[\r\n]/.test(authorization)||!mtls?.ca||!mtls.cert||!mtls.key||
           !Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>15000) {
            resolve('unknown');return;
        }
        let tcpConnected=false,tlsConnected=false,done=false;
        const direct=target.proxy===null;
        let agent:https.Agent;
        try{agent=createPinnedAgent(target.proxy,mtls,sni,target.pin);}catch{resolve('unknown');return;}
        let req:ReturnType<typeof https.request>|undefined;
        const finish=(state:HealthState)=>{
            if(done)return;done=true;
            clearTimeout(timer);
            if(req&&!req.destroyed)req.destroy();
            agent.destroy();
            resolve(state);
        };
        // Absolute deadline. Only a genuinely unestablished direct TCP
        // connection is classed as network outage; a stuck TLS/HTTP exchange
        // or SOCKS handshake is an unknown/auth/identity failure, not outage.
        const timer=setTimeout(()=>finish(direct&&!tcpConnected&&!tlsConnected?'unreachable':'unknown'),timeoutMs);
        try {
            req=https.request({
                protocol:'https:',hostname:target.address,port:target.port,
                path:GetNodeHealthCheckCommand.url,method:'GET',agent,
                headers:{Authorization:authorization,Accept:'application/json','Connection':'close'},
            },response=>{
                tlsConnected=true;
                if(response.statusCode===401||response.statusCode===403){finish('auth_error');return;}
                if(response.statusCode!==200){finish('unknown');return;}
                let length=0;
                const chunks:Buffer[]=[];
                response.on('data',(chunk:Buffer)=>{
                    length+=chunk.length;
                    if(length>MAX_HEALTH_BYTES){finish('unknown');return;}
                    chunks.push(chunk);
                });
                response.once('error',()=>finish('unknown'));
                response.once('aborted',()=>finish('unknown'));
                response.once('end',()=>{
                    try{
                        const json=JSON.parse(Buffer.concat(chunks).toString('utf8'));
                        finish(GetNodeHealthCheckCommand.ResponseSchema.safeParse(json).success?'verified':'unknown');
                    }catch{finish('unknown');}
                });
            });
            req.once('socket',(socket:TLSSocket)=>{
                if(!socket.connecting)tcpConnected=true;
                if(socket.authorized)tlsConnected=true;
                socket.once('connect',()=>{tcpConnected=true;});
                socket.once('secureConnect',()=>{tcpConnected=tlsConnected=true;});
            });
            req.once('error',error=>finish(classify(error,tcpConnected,tlsConnected,direct)));
            req.end();
        }catch(error){finish(classify(error,tcpConnected,tlsConnected,direct));}
    });
}
