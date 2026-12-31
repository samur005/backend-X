/** Contract for host tunnel operations (management reserve SSH, reverse and direct cascades).
 * Hot/automatic management failover MUST stay disabled while
 * assertRuntimeWriterFenceQualified() remains false.
 */
const MANAGEMENT = ['catalog','plan','apply','status','disable','firewall.plan','firewall.apply','firewall.rollback','check','enable.plan','enable.apply','disable.plan','disable.apply','delete.plan','delete.apply','rollback','mode.get','mode.set'] as const
export const MANAGEMENT_ACTIONS = [
    'tunnels.management.catalog',
    'tunnels.management.plan',
    'tunnels.management.apply',
    'tunnels.management.status',
    'tunnels.management.disable',
    'tunnels.management.firewall.plan',
    'tunnels.management.firewall.apply',
    'tunnels.management.firewall.rollback',
    'tunnels.management.check',
    'tunnels.management.enable.plan',
    'tunnels.management.enable.apply',
    'tunnels.management.disable.plan',
    'tunnels.management.disable.apply',
    'tunnels.management.delete.plan',
    'tunnels.management.delete.apply',
    'tunnels.management.rollback',
    'tunnels.management.mode.get',
    'tunnels.management.mode.set',
] as const
// Release-time code gate for ops_daemon read-only diagnostics, firewall
// reconciliation, and operator-confirmed manual cold switch/return.
export const MANAGEMENT_TUNNEL_RELEASE_VERIFIED = true
// Hot / automatic failover stays hard-disabled while assertRuntimeWriterFenceQualified() is false.
export const MANAGEMENT_HOT_FAILOVER_ENABLED = false
export const CASCADE_ACTIONS = ['tunnels.cascade.catalog','tunnels.cascade.plan','tunnels.cascade.apply','tunnels.cascade.status','tunnels.cascade.recover','tunnels.cascade.remove.plan','tunnels.cascade.remove.apply','tunnels.cascade.jump.plan','tunnels.cascade.jump.apply'] as const
// Release-time code gate, not a caller or runtime environment flag.
export const CASCADE_RELEASE_VERIFIED = true
export const DIRECT_CASCADE_ACTIONS = ['tunnels.direct.catalog','tunnels.direct.plan','tunnels.direct.apply','tunnels.direct.status','tunnels.direct.recover','tunnels.direct.remove.plan','tunnels.direct.remove.apply'] as const
export const DIRECT_CASCADE_RELEASE_VERIFIED = true
export const TUNNEL_ACTIONS = [
    ...MANAGEMENT.map(name => 'tunnels.management.'+name),
    ...CASCADE_ACTIONS,
    ...DIRECT_CASCADE_ACTIONS
] as const
export const TUNNEL_CONFIRM = new Set([
    'tunnels.management.apply',
    'tunnels.management.disable',
    'tunnels.management.firewall.apply',
    'tunnels.management.firewall.rollback',
    'tunnels.management.enable.apply',
    'tunnels.management.disable.apply',
    'tunnels.management.delete.apply',
    'tunnels.management.rollback',
    'tunnels.management.mode.set',
    'tunnels.cascade.apply',
    'tunnels.cascade.recover',
    'tunnels.cascade.remove.apply',
    'tunnels.cascade.jump.apply',
    'tunnels.direct.apply',
    'tunnels.direct.recover',
    'tunnels.direct.remove.apply',
])
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$(?![\s\S])/
const ID=/^[0-9a-f]{32}$(?![\s\S])/
const uuid=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v)
const id=(v:unknown):v is string=>typeof v==='string'&&ID.test(v)
const jumpTarget=(v:unknown):boolean=>v===null||v==='panel'||uuid(v)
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
    if(action==='tunnels.cascade.jump.plan')return exact(['operationId','jumpUuid'])&&id(p.operationId)&&jumpTarget(p.jumpUuid)
    if(['tunnels.management.firewall.rollback','tunnels.management.rollback','tunnels.cascade.recover','tunnels.cascade.status','tunnels.cascade.remove.plan','tunnels.direct.recover','tunnels.direct.status','tunnels.direct.remove.plan'].includes(action))return exact(['operationId'])&&id(p.operationId)
    if(action==='tunnels.management.mode.get')return exact([])||(exact(['nodeUuid'])&&uuid(p.nodeUuid))
    if(action==='tunnels.management.mode.set'){
        const mode=(v:unknown,allowed:string[])=>typeof v==='string'&&allowed.includes(v)
        if(exact(['mode']))return mode(p.mode,['auto','manual'])
        return exact(['nodeUuid','mode'])&&uuid(p.nodeUuid)&&mode(p.mode,['auto','manual','inherit'])
    }
    if(action.startsWith('tunnels.management.'))return exact(['nodeUuid'])&&uuid(p.nodeUuid)
    const direct=action==='tunnels.direct.plan'
    if(!direct&&action!=='tunnels.cascade.plan')return false
    const fields=['entryUuid','exitUuid','sourceHostUuid','clientPort','bridgePort','mode','remark','squadUuids']
    const expected=direct?[...fields,'exitSourceHostUuid']:[...fields,'tunnelPort','sshPort']
    const hasJump=!direct&&Object.hasOwn(p,'jumpUuid')
    if(!exact(hasJump?[...expected,'jumpUuid']:expected))return false
    if(!uuid(p.entryUuid)||!uuid(p.exitUuid)||p.entryUuid===p.exitUuid||!uuid(p.sourceHostUuid)||p.mode!==(direct?'direct':'reverse'))return false
    if(hasJump&&(!jumpTarget(p.jumpUuid)||p.jumpUuid===p.entryUuid||p.jumpUuid===p.exitUuid))return false
    if(direct&&(!uuid(p.exitSourceHostUuid)||p.sourceHostUuid===p.exitSourceHostUuid))return false
    const ports=direct?[p.clientPort,p.bridgePort]:[p.clientPort,p.bridgePort,p.tunnelPort,p.sshPort]
    if(!ports.every(port)||(!direct&&new Set(ports).size!==4))return false
    if(typeof p.remark!=='string'||!p.remark.trim()||p.remark.trim()!==p.remark||p.remark.length>100||/[\u0000-\u001f\u007f]/.test(p.remark))return false
    return Array.isArray(p.squadUuids)&&p.squadUuids.length>0&&p.squadUuids.length<=32&&new Set(p.squadUuids).size===p.squadUuids.length&&p.squadUuids.every(uuid)
}
