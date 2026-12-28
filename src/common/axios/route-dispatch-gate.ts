/** Process-local FIFO for ordinary management dispatch. Waiters hold no SQL
 * connection, row lock, or route snapshot. Bound both wait time and memory. */
export class RouteDispatchBusy extends Error {
    constructor(){super('Node management dispatch is busy');}
}
type Waiter={resolve:(release:()=>void)=>void;reject:(reason:Error)=>void;timer:ReturnType<typeof setTimeout>};
export class RouteDispatchGate {
    private active=0;
    private readonly queue:Waiter[]=[];
    constructor(private readonly capacity=2,private readonly maxPending=64,private readonly waitMs=60_000){
        if(!Number.isInteger(capacity)||capacity<1||capacity>32||!Number.isInteger(maxPending)||maxPending<0||maxPending>256||
            !Number.isInteger(waitMs)||waitMs<1||waitMs>120_000)throw new Error('Invalid route dispatch bounds');
    }
    private permit():()=>void{
        let released=false;
        return ()=>{
            if(released)return;
            released=true;
            const next=this.queue.shift();
            if(next){
                clearTimeout(next.timer);
                // Transfer a permit directly; do not lower active in the gap.
                next.resolve(this.permit());
            }else this.active--;
        };
    }
    acquire():Promise<()=>void>{
        if(this.active<this.capacity&&this.queue.length===0){
            this.active++;
            return Promise.resolve(this.permit());
        }
        if(this.queue.length>=this.maxPending)return Promise.reject(new RouteDispatchBusy());
        return new Promise((resolve,reject)=>{
            const waiter:Waiter={resolve,reject,timer:setTimeout(()=>{
                const offset=this.queue.indexOf(waiter);
                if(offset<0)return;
                this.queue.splice(offset,1);
                reject(new RouteDispatchBusy());
            },this.waitMs)};
            this.queue.push(waiter);
        });
    }
    async run<T>(work:()=>Promise<T>):Promise<T>{
        const release=await this.acquire();
        try{return await work();}finally{release();}
    }
}
