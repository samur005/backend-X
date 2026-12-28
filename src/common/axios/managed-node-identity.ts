import { createHash, timingSafeEqual, X509Certificate } from 'node:crypto';
import type { PeerCertificate } from 'node:tls';

/** Requires a fingerprint acquired through trusted enrollment; never derive
 * it from an unverified reverse tunnel. This is supplementary to CA trust,
 * validation of the registered UUID and a fresh authenticated management
 * request. Each configured node must have a unique enrolled public key.
 *
 * Not wired into the production Axios service until verified enrolment and
 * managed route generation exist. A failed pin MUST not induce failover.
 */
const HEX_SHA256=/^[0-9a-f]{64}$(?![\s\S])/;
export function fingerprintSpki(raw:Buffer):string{
    if(!Buffer.isBuffer(raw)||!raw.length||raw.length>65536)throw new Error('Invalid node certificate');
    const cert=new X509Certificate(raw);
    const spki=cert.publicKey.export({format:'der',type:'spki'});
    return createHash('sha256').update(spki).digest('hex');
}
export function createManagedIdentityCheck(expected:string):(_host:string,certificate:PeerCertificate)=>Error|undefined{
    if(typeof expected!=='string'||!HEX_SHA256.test(expected))throw new Error('Invalid enrolled node identity');
    const pin=Buffer.from(expected,'hex');
    return (_,certificate)=>{
        try{
            const actual=Buffer.from(fingerprintSpki(certificate.raw),'hex');
            if(actual.length===pin.length&&timingSafeEqual(pin,actual))return undefined;
        }catch{/* Never disclose the peer certificate. */}
        return Object.assign(new Error('Managed node identity mismatch'),{code:'RWX_NODE_IDENTITY_MISMATCH'});
    };
}
