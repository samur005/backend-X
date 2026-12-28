/** Pure internal activation contract; does not discover/attest host processes.
 * An independently trusted host provisioner must obtain actual image/entrypoint
 * hashes, live process inventory, DB clients and drained queue state.
 * No frontend-provided values can satisfy this check in production. */
export const MANAGED_ROUTE_GUARD_VERSION='rwx-managed-route-v1';
type Role='api'|'processor'|'scheduler';
const ROLES:readonly Role[]=['api','processor','scheduler'];
const SHA=/^sha256:[0-9a-f]{64}$/;
export interface WorkerAttestation {
    role:Role;
    processId:string;
    imageDigest:string;
    entrypointDigest:string;
    guardVersion:string;
    // Management enabled only after new workers ready and old stopped;
    // no stale queue jobs/commands running during first enrollment.
    idleAndFrozen:boolean;
}
export interface FleetAttestation {
    expectedImage:string;
    expectedEntrypoints:Record<Role,string>;
    expectedCounts:Record<Role,number>;
    workers:WorkerAttestation[];
    allDbClientsAccounted:boolean;
    noStaleQueuePayloads:boolean;
    dbSchemaAndCasVerified:boolean;
    privateSecretMountVerified:boolean;
    collectedAt:number;
}
export function fleetCanEnroll(e:FleetAttestation,now=Date.now()):boolean {
    if(!e||!Number.isFinite(now)||!Number.isFinite(e.collectedAt)||now<e.collectedAt||
       now-e.collectedAt>30000||!SHA.test(e.expectedImage)||e.expectedImage.length!==71||
       e.allDbClientsAccounted!==true||e.noStaleQueuePayloads!==true||e.dbSchemaAndCasVerified!==true||
       e.privateSecretMountVerified!==true||!Array.isArray(e.workers)||
       e.workers.some(w=>!w||typeof w!=='object'))return false;
    const ids=new Set<string>();
    for(const role of ROLES){
        if(!Number.isInteger(e.expectedCounts?.[role])||e.expectedCounts[role]<1||
          e.expectedCounts[role]>128||!SHA.test(e.expectedEntrypoints?.[role]??'')||
          e.expectedEntrypoints[role].length!==71)return false;
        if(e.workers.filter(w=>w.role===role).length!==e.expectedCounts[role])return false;
    }
    for(const worker of e.workers){
        if(!worker||!ROLES.includes(worker.role)||typeof worker.processId!=='string'||
           !worker.processId||ids.has(worker.processId)||worker.imageDigest!==e.expectedImage||
           worker.entrypointDigest!==e.expectedEntrypoints[worker.role]||
           worker.guardVersion!==MANAGED_ROUTE_GUARD_VERSION||worker.idleAndFrozen!==true)return false;
        ids.add(worker.processId);
    }
    return true;
}
