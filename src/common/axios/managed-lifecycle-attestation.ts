import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import type { Attestation,AttestationReader } from './managed-lifecycle';
const ROOT='/run/remnawave-management';
/** Read-only bind mount; provisioned by trusted host collector, not IPC callers. */
export class PrivateAttestations implements AttestationReader{
 async read(id:string):Promise<Attestation>{
   try{
    if(process.getuid?.()!==0||!/^[a-f0-9]{32}$/.test(id))throw Error();
    const dir=join(ROOT,'attestations');
    for(const path of ['/run',ROOT,dir]){
      const st=await lstat(path);
      if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==0||(path==='/run'?(st.mode&0o022)!==0:(st.mode&0o777)!==0o700))throw Error();
    }
    const f=await open(join(dir,id+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const st=await f.stat();
      if(!st.isFile()||st.uid!==0||st.nlink!==1||(st.mode&0o777)!==0o600||st.size<1||st.size>65536)throw Error();
      const raw=Buffer.alloc(65537);let n=0;
      while(n<raw.length){const got=await f.read(raw,n,raw.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}
      if(n>65536)throw Error();
      return JSON.parse(raw.subarray(0,n).toString('utf8'));
    }finally{await f.close();}
   }catch{throw Error('Lifecycle attestation unavailable');}
 }
}
