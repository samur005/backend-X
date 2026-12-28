/**
 * Staged process-local admission accounting. This does NOT establish cross-
 * process/DB/Redis fencing. No production controller can seal this singleton.
 */
export type AdmissionKind = 'http' | 'queueProducer';
export type ReleaseAdmission = () => void;
export class AdmissionClosed extends Error {
    constructor(){super('Maintenance admission unavailable');}
}
export class LocalAdmission {
    #sealed=false;
    #pending:Record<AdmissionKind,number>={http:0,queueProducer:0};
    enter(kind:AdmissionKind):ReleaseAdmission {
        if(this.#sealed)throw new AdmissionClosed();
        ++this.#pending[kind];
        let released=false;
        return ()=>{
            if(released)return;
            released=true;
            --this.#pending[kind];
        };
    }
    runQueue<T>(run:()=>Promise<T>):Promise<T>{
        let release:ReleaseAdmission;
        try{release=this.enter('queueProducer');}
        catch(e){return Promise.reject(e);}
        try{return Promise.resolve(run()).finally(release);}
        catch(e){release();return Promise.reject(e);}
    }
    /** One-way local seal: cannot resume or claim fleet qualification. */
    seal():void{this.#sealed=true;}
    snapshot(){return {sealed:this.#sealed,pending:{...this.#pending}};}
    localIdle():boolean{
        return this.#sealed&&Object.values(this.#pending).every(n=>n===0);
    }
}
const processAdmission=new LocalAdmission();
export function enterManagedHttp(){return processAdmission.enter('http');}
export function admitQueueProducer<T>(run:()=>Promise<T>){return processAdmission.runQueue(run);}
/**
 * Deliberately false until actual product-wide live fence, authenticated
 * process proof, writer exclusion and drain are independently qualified.
 * A JSON approval/fleet report, current counters, or operator boolean may
 * never substitute for this missing authority. No environment override.
 */
export function assertRuntimeWriterFenceQualified():void{
    throw new AdmissionClosed();
}
