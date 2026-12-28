import { Injectable } from '@nestjs/common';
import { constants } from 'node:fs';
import { open,lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { BrokerProvider,ManagedBroker,ManagedRouteError,isUuid } from './managed-route-core';

// Read-only dedicated bind mount, populated only by the separately verified
// host enrollment worker. No generic host path or public config endpoint.
const DIRECTORY='/run/remnawave-management/brokers';

@Injectable()
export class ManagedBrokerProvider implements BrokerProvider {
    async get(nodeUuid:string):Promise<ManagedBroker>{
        if(!isUuid(nodeUuid))throw new ManagedRouteError();
        try {
            // Fixed roots must be root-owned/private. API, scheduler and workers
            // run as root in current Docker image; if changed, explicitly
            // provision a read-only mount with matching trusted euid/mode.
            const uid=process.getuid?.();
            if(uid===undefined)throw new ManagedRouteError();
            for(const path of ['/run/remnawave-management',DIRECTORY]){
                const st=await lstat(path);
                if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==uid||(st.mode&0o077)!==0)
                    throw new ManagedRouteError();
            }
            const f=await open(join(DIRECTORY,nodeUuid+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
            try{
                const st=await f.stat();
                if(!st.isFile()||st.uid!==uid||(st.mode&0o077)!==0||st.nlink!==1||st.size>4096)
                    throw new ManagedRouteError();
                const data=Buffer.alloc(4097);
                const {bytesRead}=await f.read(data,0,data.length,0);
                if(bytesRead>4096)throw new ManagedRouteError();
                const obj=JSON.parse(data.subarray(0,bytesRead).toString('utf8'));
                if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).sort().join(',')!=='host,nodeUuid,password,pin,port'||
                   obj.nodeUuid!==nodeUuid)throw new ManagedRouteError();
                return new ManagedBroker(obj.nodeUuid,obj.pin,obj.host,obj.port,obj.password);
            }finally{await f.close();}
        }catch{throw new ManagedRouteError();}
    }
}
