import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { Duplex } from 'node:stream';
import { once } from 'node:events';
import type { IMtlsOptions } from './axios.interfaces';
import { createManagedIdentityCheck } from './managed-node-identity';

// Only the exact machine-credential format uses this no-debug/no-proxy-
// event client. No URI string is sent to general-purpose agent tooling.
const MACHINE=/^socks5h:\/\/([0-9a-f]{32}):([0-9a-f]{64})@([0-9.]+):([0-9]+)$/;
export function isMachineProxy(uri:string):boolean{
    const m=MACHINE.exec(uri);
    return !!m&&m[0]===uri&&net.isIP(m[3])===4&&
        Number(m[4])>0&&Number(m[4])<=65535;
}
function fixedError(code='RWX_BROKER_UNAVAILABLE'){return Object.assign(new Error('Managed transport failed'),{code});}
async function readN(sock:net.Socket,n:number):Promise<Buffer>{
    if(!Number.isInteger(n)||n<1||n>255)throw fixedError();
    while(!sock.destroyed&&!sock.readableEnded){
        const data=sock.read(n) as Buffer|null;
        if(data){if(data.length!==n)throw fixedError();return data;}
        await new Promise<void>((resolve,reject)=>{
            const cleanup=()=>{sock.off('readable',ready);sock.off('end',closed);sock.off('close',closed);sock.off('error',closed);};
            const ready=()=>{cleanup();resolve();};
            const closed=()=>{cleanup();reject(fixedError());};
            sock.once('readable',ready);sock.once('end',closed);sock.once('close',closed);sock.once('error',closed);
        });
    }
    throw fixedError();
}

/** Fresh authenticated SOCKS5h + pinned TLS, without exposing machine
 * credentials through socks-proxy-agent's diagnostic events/debug logging.
 * Actual endpoint comes only from the already guarded registered node row. */
export class ManagedSocksAgent extends https.Agent {
    #host:string;
    #port:number;
    #user:Buffer;
    #password:Buffer;
    #closed=false;
    #pending=new Set<net.Socket>();
    constructor(uri:string,private readonly mtls:IMtlsOptions,
                private readonly sni:string|undefined,private readonly pin:string) {
        super({keepAlive:false,maxCachedSessions:0});
        const m=MACHINE.exec(uri);
        if(!m||!isMachineProxy(uri))throw fixedError();
        this.#host=m[3];this.#port=Number(m[4]);this.#user=Buffer.from(m[1],'ascii');
        this.#password=Buffer.from(m[2],'ascii');
    }

    private track(sock:net.Socket) {
        this.#pending.add(sock);
        sock.once('close',()=>this.#pending.delete(sock));
        // Prevent pending handshake errors escaping if request is aborted.
        sock.on('error',()=>{});
        return sock;
    }

    private async connectPinned(options:https.RequestOptions):Promise<tls.TLSSocket>{
        const host=options.hostname??options.host;
        const port=Number(options.port);
        if(this.#closed||typeof host!=='string'||host.length>253||
           !Number.isInteger(port)||port<1||port>65535)throw fixedError();
        const raw=this.track(net.createConnection({host:this.#host,port:this.#port}));
        const deadline=setTimeout(()=>raw.destroy(fixedError()),10000);
        let secured:tls.TLSSocket|undefined;
        try{
            await once(raw,'connect');
            raw.write(Buffer.from([5,1,2])); // mandatory user/password method
            const method=await readN(raw,2);
            if(method[0]!==5||method[1]!==2)throw fixedError('RWX_BROKER_AUTH_FAILED');
            raw.write(Buffer.concat([Buffer.from([1,this.#user.length]),this.#user,
                Buffer.from([this.#password.length]),this.#password]));
            const auth=await readN(raw,2);
            if(auth[0]!==1||auth[1]!==0)throw fixedError('RWX_BROKER_AUTH_FAILED');
            const portBytes=Buffer.alloc(2);portBytes.writeUInt16BE(port);
            let address:Buffer;
            if(net.isIP(host)===4)address=Buffer.from([1,...host.split('.').map(Number)]);
            else {
                if(!/^[a-zA-Z0-9.-]+$/.test(host)||!host.length)throw fixedError();
                address=Buffer.concat([Buffer.from([3,host.length]),Buffer.from(host,'ascii')]);
            }
            raw.write(Buffer.concat([Buffer.from([5,1,0]),address,portBytes]));
            const response=await readN(raw,4);
            if(response[0]!==5||response[1]!==0||response[2]!==0)throw fixedError();
            if(response[3]===1)await readN(raw,4);
            else if(response[3]===4)await readN(raw,16);
            else if(response[3]===3)await readN(raw,(await readN(raw,1))[0]);
            else throw fixedError();
            await readN(raw,2);
            if(this.#closed)throw fixedError();
            secured=this.track(tls.connect({socket:raw,...this.mtls,
                servername:this.sni??(net.isIP(host)?undefined:host),
                minVersion:'TLSv1.3',rejectUnauthorized:true,checkServerIdentity:createManagedIdentityCheck(this.pin),
            })) as tls.TLSSocket;
            await once(secured,'secureConnect');
            if(this.#closed||!secured.authorized)throw fixedError();
            return secured;
        }catch(error){
            secured?.destroy();raw.destroy();
            const code=(error as {code?:unknown})?.code;
            // Keep only fixed internal error codes, never an exception body
            // that might contain connection options or credential URL.
            if(typeof code==='string' && (code==='RWX_NODE_IDENTITY_MISMATCH'||
              code==='RWX_BROKER_AUTH_FAILED'||code.startsWith('ERR_TLS_')||code.startsWith('ERR_SSL_')||
              ['CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN',
              'DEPTH_ZERO_SELF_SIGNED_CERT','CERT_SIGNATURE_FAILURE'].includes(code)))throw fixedError(code);
            throw fixedError();
        }finally{clearTimeout(deadline);}
    }

    override createConnection(options:https.RequestOptions,
        callback?:(err:Error|null,stream:Duplex)=>void):Duplex|undefined {
        if(!callback)throw fixedError();
        void this.connectPinned(options).then(
            sock=>{if(this.#closed){sock.destroy();callback(fixedError(),undefined as unknown as Duplex);}else callback(null,sock);},
            (err:Error)=>callback(err,undefined as unknown as Duplex),
        );
        return undefined;
    }

    override destroy(){
        this.#closed=true;
        for(const socket of this.#pending)socket.destroy();
        this.#user.fill(0);this.#password.fill(0);
        super.destroy();
    }
}
