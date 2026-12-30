import assert from 'node:assert/strict';
import test from 'node:test';
import https from 'node:https';
import net from 'node:net';
import { once } from 'node:events';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fingerprintSpki } from './managed-node-identity';
import { probePinnedHealth } from './managed-health-transport';

async function readN(sock:net.Socket,n:number):Promise<Buffer>{
    while(!sock.destroyed&&!sock.readableEnded){
        const d=sock.read(n) as Buffer|null;if(d)return d;
        await once(sock,'readable');
    }
    throw new Error('fixture socket closed');
}
async function listen(server:net.Server|https.Server){
    server.listen(0,'127.0.0.1');await once(server,'listening');
    return (server.address() as net.AddressInfo).port;
}
const AUTH='Bearer fixture-only-token';
test('real mTLS + authenticated HTTP health via direct and exact SOCKS5h, wrong same-CA identity refused',async()=>{
    const directory=mkdtempSync(join(tmpdir(),'rwx-managed-health-'));
    const key=(name:string)=>join(directory,name+'.key');
    const crt=(name:string)=>join(directory,name+'.pem');
    let node:https.Server|undefined,broker:net.Server|undefined,badNode:https.Server|undefined;
    const sockets=new Set<net.Socket>();
    try{
        const openssl=(...args:string[])=>execFileSync('openssl',args,{stdio:'ignore'});
        openssl('req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','1',
            '-subj','/CN=fixture-ca','-keyout',key('ca'),'-out',crt('ca'));
        for(const [name,index] of [['one','1'],['two','2'],['client','3']]){
            const csr=join(directory,name+'.csr');
            openssl('req','-new','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes',
                '-subj','/CN=fixture-'+name,'-keyout',key(name),'-out',csr);
            openssl('x509','-req','-in',csr,'-CA',crt('ca'),'-CAkey',key('ca'),'-set_serial',index,'-days','1','-out',crt(name));
        }
        let requests=0,badRequests=0,mode='ok';
        const ca=readFileSync(crt('ca'));
        const mtls={ca:ca.toString(),cert:readFileSync(crt('client'),'utf8'),key:readFileSync(key('client'),'utf8')};
        node=https.createServer({key:readFileSync(key('one')),cert:readFileSync(crt('one')),ca,
            requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.3'},(req,res)=>{
            requests++;assert.ok((req.socket as import('node:tls').TLSSocket).authorized);
            assert.equal(req.url,'/node/xray/healthcheck');
            if(req.headers.authorization!==AUTH){res.writeHead(401);res.end();return;}
            if(mode==='redirect'){res.writeHead(302,{Location:'https://127.0.0.1:1/other'});res.end();return;}
            if(mode==='malformed'){res.end('bad payload');return;}
            if(mode==='forbidden'){res.writeHead(403);res.end();return;}
            if(mode==='upstream_error'){res.writeHead(503);res.end();return;}
            if(mode==='invalid_schema'){res.end(JSON.stringify({response:{unexpected:true}}));return;}
            if(mode==='oversized'){res.end('x'.repeat(65*1024));return;}
            if(mode==='stall'){res.writeHead(200,{'content-type':'application/json'});res.write('{');return;}
            res.setHeader('content-type','application/json');
            res.end(JSON.stringify({response:{isAlive:false,xrayInternalStatusCached:false,xrayVersion:null,nodeVersion:'2.7.0'}}));
        });
        badNode=https.createServer({key:readFileSync(key('two')),cert:readFileSync(crt('two')),ca,
            requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.3'},(_req,res)=>{badRequests++;res.end('never');});
        const port=await listen(node),badPort=await listen(badNode);
        const pin=(name:string)=>fingerprintSpki(new X509Certificate(readFileSync(crt(name))).raw);
        const direct={address:'127.0.0.1',port,pin:pin('one'),proxy:null};
        assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,3000),'verified');
        assert.equal(await probePinnedHealth({...direct,pin:pin('two')},AUTH,mtls,undefined,3000),'identity_error');
        assert.equal(requests,1);
        assert.equal(await probePinnedHealth(direct,'Bearer wrong-token',mtls,undefined,3000),'auth_error');
        mode='redirect';assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,3000),'unknown');
        mode='malformed';assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,3000),'unknown');
        mode='forbidden';assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,3000),'auth_error');
        for(const negative of ['upstream_error','invalid_schema','oversized']) {
            mode=negative;assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,3000),'unknown',negative);
        }
        // Established TLS/HTTP with an incomplete response is not a network outage.
        const beforeStall=requests;
        mode='stall';assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,1000),'unknown');
        assert.equal(requests,beforeStall+1,'fixture reached HTTP before deadline');
        mode='ok';
        assert.equal(await probePinnedHealth(direct,AUTH,mtls,undefined,3000),'verified');

        // Local fixture broker requires machine password and exact domain/port.
        // On command test switches terminal to CA-trusted *different* node;
        // pinned client must reject before any HTTP goes to wrong node.
        const user='e'.repeat(32),password='f'.repeat(64),domain='fixture.example.net';
        let connectWrong=false,observed=0;
        broker=net.createServer(sock=>{
            sockets.add(sock);sock.once('close',()=>sockets.delete(sock));sock.setTimeout(3000,()=>sock.destroy());
            sock.on('error',()=>{});
            void (async()=>{
                assert.deepEqual(await readN(sock,3),Buffer.from([5,1,2]));
                sock.write(Buffer.from([5,2]));
                const authhead=await readN(sock,2);assert.equal(authhead[0],1);
                const u=await readN(sock,authhead[1]),size=(await readN(sock,1))[0],p=await readN(sock,size);
                if(u.toString()!==user||p.toString()!==password){sock.write(Buffer.from([1,1]));sock.end();return;}
                sock.write(Buffer.from([1,0]));
                assert.deepEqual(await readN(sock,4),Buffer.from([5,1,0,3]));
                const nameLen=(await readN(sock,1))[0];
                assert.equal((await readN(sock,nameLen)).toString(),domain);
                assert.equal((await readN(sock,2)).readUInt16BE(),port);
                observed++;
                const upstream=net.createConnection({host:'127.0.0.1',port:connectWrong?badPort:port});
                sockets.add(upstream);upstream.once('close',()=>sockets.delete(upstream));upstream.on('error',()=>sock.destroy());
                await once(upstream,'connect');
                sock.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));
                sock.pipe(upstream);upstream.pipe(sock);
                sock.once('close',()=>upstream.destroy());upstream.once('close',()=>sock.destroy());
            })().catch(()=>sock.destroy());
        });
        const brokerPort=await listen(broker);
        const reverse={...direct,address:domain,proxy:`socks5h://${user}:${password}@127.0.0.1:${brokerPort}`};
        assert.equal(await probePinnedHealth(reverse,AUTH,mtls,undefined,3000),'verified');
        connectWrong=true;
        assert.equal(await probePinnedHealth(reverse,AUTH,mtls,undefined,3000),'identity_error');
        assert.equal(badRequests,0);
        const wrongPassword={...reverse,proxy:reverse.proxy.replace(password,'1'.repeat(64))};
        assert.equal(await probePinnedHealth(wrongPassword,AUTH,mtls,undefined,3000),'auth_error');
        assert.equal(observed,2);
        // A genuine local TCP refusal is an outage, not auth/identity.
        const closed=net.createServer();
        const closedPort=await listen(closed);
        await new Promise<void>(resolve=>closed.close(()=>resolve()));
        assert.equal(await probePinnedHealth({...direct,port:closedPort},AUTH,mtls,undefined,3000),'unreachable');
    }finally{
        for(const socket of sockets)socket.destroy();
        for(const server of [broker,node,badNode])if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
        rmSync(directory,{recursive:true,force:true});
    }
});
