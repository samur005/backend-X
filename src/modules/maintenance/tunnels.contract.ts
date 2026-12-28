/** Preliminary contract for host tunnel operations.
 * These actions MUST remain absent from the maintenance allowlist until the
 * host implementation has been integrated and independently verified.
 */
const MANAGEMENT = ['catalog','plan','apply','status','disable'] as const
export const CASCADE_ACTIONS = ['tunnels.cascade.catalog','tunnels.cascade.plan','tunnels.cascade.apply','tunnels.cascade.status','tunnels.cascade.recover'] as const
// Release-time code gate, not a caller or runtime environment flag.
export const CASCADE_RELEASE_VERIFIED = false
export const DIRECT_CASCADE_ACTIONS = ['tunnels.direct.catalog','tunnels.direct.plan','tunnels.direct.apply','tunnels.direct.status','tunnels.direct.recover'] as const
export const DIRECT_CASCADE_RELEASE_VERIFIED = false
export const TUNNEL_ACTIONS = [
    ...MANAGEMENT.map(name => 'tunnels.management.'+name),
    ...CASCADE_ACTIONS,
    ...DIRECT_CASCADE_ACTIONS
] as const
export const TUNNEL_CONFIRM = new Set(['tunnels.management.apply','tunnels.management.disable','tunnels.cascade.apply','tunnels.cascade.recover','tunnels.direct.apply','tunnels.direct.recover'])
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$(?![\s\S])/
const ID=/^[0-9a-f]{32}$(?![\s\S])/
const uuid=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v)
const id=(v:unknown):v is string=>typeof v==='string'&&ID.test(v)
const port=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=1024&&v<=65535&&v!==2222
type RecordValue=Record<string,unknown>
/** Return only parsed, schema-conforming requests. No caller-supplied route
 * target, shell, proxy URL, SSH key or credentials are allowed. */
export function validTunnelRequest(action:unknown,payload:unknown,confirm:unknown):boolean{
    if(typeof action!=='string'||!TUNNEL_ACTIONS.includes(action))return false
    if(!payload||typeof payload!=='object'||Array.isArray(payload))return false
    const p=payload as RecordValue
    if(Object.getPrototypeOf(p)!==Object.prototype&&Object.getPrototypeOf(p)!==null)return false
    if(TUNNEL_CONFIRM.has(action)&&confirm!==true)return false
    const exact=(fields:string[])=>Object.keys(p).length===fields.length&&fields.every(f=>Object.hasOwn(p,f))
    if(action.endsWith('.catalog'))return exact([])
    if(action.endsWith('.apply'))return exact(['planId'])&&id(p.planId)
    if(['tunnels.cascade.recover','tunnels.cascade.status','tunnels.direct.recover','tunnels.direct.status'].includes(action))return exact(['operationId'])&&id(p.operationId)
    if(action.startsWith('tunnels.management.'))return exact(['nodeUuid'])&&uuid(p.nodeUuid)
    const direct=action==='tunnels.direct.plan'
    if(!direct&&action!=='tunnels.cascade.plan')return false
    const fields=['entryUuid','exitUuid','sourceHostUuid','clientPort','bridgePort','mode','remark','squadUuids']
    if(!exact(direct?[...fields,'exitSourceHostUuid']:[...fields,'tunnelPort','sshPort']))return false
    if(!uuid(p.entryUuid)||!uuid(p.exitUuid)||p.entryUuid===p.exitUuid||!uuid(p.sourceHostUuid)||p.mode!==(direct?'direct':'reverse'))return false
    if(direct&&(!uuid(p.exitSourceHostUuid)||p.sourceHostUuid===p.exitSourceHostUuid))return false
    const ports=direct?[p.clientPort,p.bridgePort]:[p.clientPort,p.bridgePort,p.tunnelPort,p.sshPort]
    if(!ports.every(port)||(!direct&&new Set(ports).size!==4))return false
    if(typeof p.remark!=='string'||!p.remark.trim()||p.remark.trim()!==p.remark||p.remark.length>100||/[\u0000-\u001f\u007f]/.test(p.remark))return false
    return Array.isArray(p.squadUuids)&&p.squadUuids.length>0&&p.squadUuids.length<=32&&new Set(p.squadUuids).size===p.squadUuids.length&&p.squadUuids.every(uuid)
}
