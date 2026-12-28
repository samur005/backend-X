/** Root-private candidate and target witness document reader. Separate from
 * ordinary lifecycle and diagnostic namespaces. No public controller.
 */
import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {join} from 'node:path';
import type {LegacyProofReader} from './legacy-rotation-manager';
const ROOT='/run/remnawave-management';
export class PrivateLegacyRotationProof implements LegacyProofReader{
 async read(id:string):Promise<unknown>{
  try{
   if(process.getuid?.()!==0||!/^[a-f0-9]{32}$/.test(id))throw Error();
   const dir=join(ROOT,'legacy-attestations');
   for(const p of ['/run',ROOT,dir]){
    const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0||(p==='/run'?(s.mode&0o022)!==0:(s.mode&0o777)!==0o700))throw Error();
   }
   const f=await open(join(dir,id+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{
    const s=await f.stat();if(!s.isFile()||s.uid!==0||s.nlink!==1||(s.mode&0o777)!==0o600||s.size<1||s.size>65536)throw Error();
    const b=Buffer.alloc(65537);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}
    const end=await f.stat();if(n!==s.size||end.size!==s.size||end.mtimeMs!==s.mtimeMs)throw Error();
    return JSON.parse(b.subarray(0,n).toString('utf8'));
   }finally{await f.close();}
  }catch{throw Error('Legacy rotation proof unavailable');}
 }
}
