/** A local BullMQ worker-drain primitive. No caller in stock bootstrap.
 * Pauses reception and waits for active jobs naturally; never drops/retries
 * jobs, never globally pauses queues, and never auto resumes after error.
 */
export interface LocalWorker {
    name:string;
    isPaused():boolean;
    isRunning():boolean;
    pause(doNotWaitActive?:boolean):Promise<void>;
}
export class LocalWorkerDrain {
    #attempted=false;
    #complete=false;
    readonly #workers:readonly LocalWorker[];
    constructor(workers:readonly LocalWorker[],expectedNames:readonly string[]){
        if(!workers.length||workers.length!==expectedNames.length||
            new Set(workers).size!==workers.length||new Set(expectedNames).size!==expectedNames.length||
            new Set(workers.map(w=>w.name)).size!==workers.length||
            workers.some(w=>!expectedNames.includes(w.name)))throw Error('Local worker inventory unverified');
        this.#workers=Object.freeze([...workers]);
    }
    async drain(timeoutMs=30000):Promise<void>{
        if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||this.#attempted||this.#workers.some(w=>w.isPaused()||!w.isRunning()))
            throw Error('Local worker drain refused');
        this.#attempted=true;
        // Pause only these exact process-local worker instances; do not throw
        // inside processor handlers (that would change retry/job semantics).
        const pauses=Promise.allSettled(this.#workers.map(w=>Promise.resolve().then(()=>w.pause(false))));
        let timer:ReturnType<typeof setTimeout>|undefined;
        const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Local worker drain uncertain')),timeoutMs);});
        const results=await Promise.race([pauses,deadline]).finally(()=>clearTimeout(timer));
        if(results.some(r=>r.status==='rejected')||this.#workers.some(w=>!w.isPaused()||w.isRunning()))
            throw Error('Local worker drain uncertain');
        this.#complete=true;
    }
    localDrained():boolean{
        return this.#complete&&this.#workers.every(w=>w.isPaused()&&!w.isRunning());
    }
}
