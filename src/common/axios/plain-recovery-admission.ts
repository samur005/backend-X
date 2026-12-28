import { AddUserCommand,AddUsersCommand,RemoveUserCommand,RemoveUsersCommand,StartXrayCommand,SyncCommand,GetNodeHealthCheckCommand,GetUsersStatsCommand,GetUsersIpListCommand,GetUserIpListCommand,GetSystemStatsCommand,GetCombinedStatsCommand,GetGeocheckCommand } from '@remnawave/node-contract';
import type { PlainAdmissionKind } from '../management/plain-recovery-ledger';
import { NODE_AWG_ROUTES } from './awg-node.contract';
import { NODE_QWDTT_ROUTES } from './qwdtt-node.contract';
import { NODE_OLCRTC_ROUTES } from './olcrtc-node.contract';
import { NODE_MIERU_ROUTES } from './mieru-node.contract';
import { NODE_SINGBOX_ROUTES } from './singbox-node.contract';
const desired=new Set<string>([AddUserCommand.url,AddUsersCommand.url,RemoveUserCommand.url,RemoveUsersCommand.url,StartXrayCommand.url]);
// Exact known read-only management API routes; unknown routes fail closed
// for a reserved/held plain node. GET is not inherently safe (stop is GET).
const reads=new Set<string>([GetNodeHealthCheckCommand.url,GetUsersStatsCommand.url,GetUsersIpListCommand.url,GetUserIpListCommand.url,GetSystemStatsCommand.url,GetCombinedStatsCommand.url,GetGeocheckCommand.url,NODE_AWG_ROUTES.STATUS,NODE_AWG_ROUTES.TRAFFIC,NODE_QWDTT_ROUTES.STATUS,NODE_QWDTT_ROUTES.TRAFFIC,NODE_OLCRTC_ROUTES.STATUS,NODE_OLCRTC_ROUTES.TRAFFIC,NODE_MIERU_ROUTES.STATUS,NODE_MIERU_ROUTES.TRAFFIC,NODE_SINGBOX_ROUTES.STATUS,NODE_SINGBOX_ROUTES.TRAFFIC]);
export function classifyPlainAdmission(path:string,data:unknown,qualified=false):PlainAdmissionKind{
 if(reads.has(path))return 'read';if(!qualified)return 'off';
 if(desired.has(path))return 'desire';
 // Ordinary StartNodeProcessor first sends plugin:null. For plain scope
 // divert it to desired reconcile as well; never send plugin mutations.
 if(path===SyncCommand.url&&data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).length===1&&(data as {plugin?:unknown}).plugin===null)return 'desire';
 return 'unsupported';
}
