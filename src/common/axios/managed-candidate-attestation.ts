import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {join} from 'node:path';
import type {CandidateReader} from './managed-diagnostics';
const ROOT='/run/remnawave-management';
/** Separate root-private RO mount. No reuse of an enrollment attestation. */
export class PrivateCandidates implements CandidateReader {
 async read(id:string):Promise<unknown>{
  try{
   if(process.getuid?.()!==0||!/^[a-f0-9]{32}$/.test(id))throw Error();
   const dir=join(ROOT,'candidate-attestations');
   for(const p of ['/run',ROOT,dir]){
    const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0||(p==='/run'?(s.mode&0o022)!==0:(s.mode&0o777)!==0o700))throw Error();
   }
   const f=await open(join(dir,id+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{
    const s=await f.stat();if(!s.isFile()||s.uid!==0||s.nlink!==1||(s.mode&0o777)!==0o600||s.size<1||s.size>65536)throw Error();
    const b=Buffer.alloc(65537);let n=0;while(n<b.length){const got=await f.read(b,n,b.length-n,null);if(!got.bytesRead)break;n+=got.bytesRead;}
    const after=await f.stat();if(n!==s.size||after.size!==s.size||after.mtimeMs!==s.mtimeMs)throw Error();
    return JSON.parse(b.subarray(0,n).toString('utf8'));
   }finally{await f.close();}
  }catch{throw Error('Candidate attestation unavailable');}
 }
}
