import {FleetAttestation,fleetCanEnroll} from './managed-fleet-preflight';
const HEX32=/^[a-f0-9]{32}$/;
export type Approval={version:1;approvalId:string;pid:number;startTicks:string;offlineBootstrapEnabled:boolean;fleet:FleetAttestation};
function requireSafe(v:unknown):asserts v {if(!v)throw Error('Management commissioning refused');}
export function parseStartTicks(raw:string):string{
    // /proc/self/stat field 22; comm can contain whitespace and parentheses.
    const end=raw.lastIndexOf(')');requireSafe(end>0);
    const fields=raw.slice(end+1).trim().split(/\s+/);const value=fields[19];
    requireSafe(typeof value==='string'&&/^[1-9][0-9]{0,20}$/.test(value));return value;
}
export function approvalValid(a:unknown,pid:number,ticks:string,now=Date.now()):a is Approval{
    if(!a||typeof a!=='object'||Array.isArray(a))return false;
    const obj=a as Approval;
    return Object.keys(obj).sort().join(',')==='approvalId,fleet,offlineBootstrapEnabled,pid,startTicks,version'&&
        obj.version===1&&typeof obj.approvalId==='string'&&HEX32.test(obj.approvalId)&&
        obj.pid===pid&&obj.startTicks===ticks&&typeof obj.offlineBootstrapEnabled==='boolean'&&
        fleetCanEnroll(obj.fleet,now)&&obj.fleet.workers.filter(w=>w.role==='api'&&w.processId===`pid:${pid}:${ticks}`).length===1;
}
