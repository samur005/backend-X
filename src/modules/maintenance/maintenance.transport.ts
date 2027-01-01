import type { NextFunction, Request, Response } from 'express';
import { type ClientRequest, type IncomingMessage, request, type RequestOptions } from 'node:http';

import { ROLE } from '../../../libs/contract/constants/roles/role';
import { CASCADE_ACTIONS, CASCADE_RELEASE_VERIFIED, DIRECT_CASCADE_ACTIONS, DIRECT_CASCADE_RELEASE_VERIFIED, MANAGEMENT_ACTIONS, MANAGEMENT_TUNNEL_RELEASE_VERIFIED, validTunnelRequest } from './tunnels.contract';

export const MAINTENANCE_SOCKET = '/run/remnawave-maintenance/ops.sock';
export const MAINTENANCE_BODY_LIMIT = 16 * 1024;
const MAX_JSON_RESPONSE = 1024 * 1024;
const MAX_BACKUP_BYTES = 4 * 1024 * 1024 * 1024;
const JSON_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 600_000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000;

const ACTIONS = [
    'capabilities',
    'components.status',
    'components.restart',
    'backup.status',
    'backup.list',
    'backup.restore.status',
    'backup.restore.plan',
    'backup.restore.cache.plan',
    'backup.restore.cache.status',
    'backup.restore.cache.apply',
    'backup.restore.cache.recover',
    'backup.restore.apply',
    'backup.restore.recover',
    'backup.create',
    'backup.prune',
    'checker.status',
    'checker.check',
    'netbird.status',
    'netbird.check',
    'netbird.join',
    'netbird.migrate',
    'netbird.setup.catalog',
    'netbird.setup.plan',
    'netbird.setup.apply',
    'netbird.setup.status',
    'netbird.setup.recover',
    'netbird.setup.disconnect',
    'netbird.setup.token.status',
    'netbird.setup.token.set',
    'ipv6.status',
    'certificates.status',
    'certificates.renew',
    'certificates.catalog',
    'certificates.plan',
    'certificates.apply',
    'certificates.recover',
    'updates.status',
    'updates.check',
    'updates.apply',
    'automation.status',
    'automation.update',
    'job.status',
    'bridge.catalog',
    'bridge.plan',
    'bridge.apply',
    'bridge.recover',
    'bridge.remove.plan',
    'bridge.remove.apply',
    'nodeinstall.catalog',
    'nodeinstall.plan',
    'nodeinstall.apply',
    'nodeinstall.recover',
    'ssh.enrollment.status',
    'ssh.enrollment.inspect',
    'ssh.enrollment.apply',
    'warp.status',
    'warp.check',
    'warp.plan',
    'warp.apply',
    'warp.recover',
    'subscriptionpage.status',
    'subscriptionpage.plan',
    'subscriptionpage.apply',
    'subscriptionpage.recover',
    'subscriptionrules.status',
    'subscriptionrules.plan',
    'subscriptionrules.apply',
    'subscriptionrules.recover',
    'telegram.status',
    'telegram.configure',
    'telegram.test',
    'telegram.send',
    'telegram.age.install',
    'telegram.proxy.save',
    'telegram.proxy.start',
    'telegram.proxy.stop',
    'telegram.proxy.remove',
    'telegram.proxy.test',
    'cdn4g.catalog',
    'cdn4g.plan',
    'cdn4g.apply',
    'cdn4g.status',
    'cdn4g.recover',
    'cdn4g.remove.plan',
    'cdn4g.remove.apply',
    'inboundtemplate.catalog',
    'inboundtemplate.inspect',
    'inboundtemplate.plan',
    'inboundtemplate.apply',
    'inboundtemplate.status',
    'inboundtemplate.recover',
    'inboundtemplate.remove.plan',
    'inboundtemplate.remove.apply',
    ...MANAGEMENT_ACTIONS,
    ...CASCADE_ACTIONS,
    ...DIRECT_CASCADE_ACTIONS,
] as const;

export type MaintenanceAction = (typeof ACTIONS)[number];
const CACHE_MIGRATION_TRANSPORT_WRITES_ENABLED: boolean = false;
const managementActions = new Set<string>(MANAGEMENT_ACTIONS);
const cascadeActions = new Set<string>(CASCADE_ACTIONS);
const directCascadeActions = new Set<string>(DIRECT_CASCADE_ACTIONS);
// Qualified host implementation admits HTTP-01 standalone/webroot only;
// the host re-evaluates the saved lineage/consumer on every plan/apply.
export const CERTIFICATE_WIZARD_RELEASE_VERIFIED = true;
const CERTIFICATE_WIZARD_ACTIONS = new Set(['certificates.catalog','certificates.plan','certificates.apply','certificates.recover']);
const ALLOWED_ACTIONS = new Set<string>(ACTIONS.filter(action => (MANAGEMENT_TUNNEL_RELEASE_VERIFIED || !managementActions.has(action)) && (CASCADE_RELEASE_VERIFIED || !cascadeActions.has(action)) && (DIRECT_CASCADE_RELEASE_VERIFIED || !directCascadeActions.has(action)) && (CERTIFICATE_WIZARD_RELEASE_VERIFIED || !CERTIFICATE_WIZARD_ACTIONS.has(action))));

const CONFIRM_ACTIONS = new Set<MaintenanceAction>([
    'backup.restore.cache.apply',
    'backup.restore.cache.recover',
    'backup.restore.apply',
    'backup.restore.recover',
    'components.restart',
    'backup.create',
    'backup.prune',
    'checker.check',
    'netbird.join',
    'netbird.migrate',
    'netbird.setup.apply',
    'netbird.setup.recover',
    'netbird.setup.disconnect',
    'netbird.setup.token.set',
    'certificates.renew',
    'certificates.apply',
    'certificates.recover',
    'updates.apply',
    'automation.update',
    'bridge.apply',
    'bridge.recover',
    'bridge.remove.apply',
    'ssh.enrollment.apply',
    'nodeinstall.apply',
    'nodeinstall.recover',
    'warp.apply',
    'warp.recover',
    'subscriptionpage.apply',
    'subscriptionpage.recover',
    'subscriptionrules.apply',
    'subscriptionrules.recover',
    'telegram.configure',
    'telegram.test',
    'telegram.send',
    'telegram.age.install',
    'telegram.proxy.save',
    'telegram.proxy.start',
    'telegram.proxy.stop',
    'telegram.proxy.remove',
    'telegram.proxy.test',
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
    'cdn4g.apply',
    'cdn4g.recover',
    'cdn4g.remove.apply',
    'inboundtemplate.apply',
    'inboundtemplate.recover',
    'inboundtemplate.remove.apply',
]);

// Independent release gate: the host also refuses write capabilities until
// exact live restore qualification. Merely sending a valid request cannot
// enable either implementation or bypass the admin transport.
export const RESTORE_TRANSPORT_WRITES_ENABLED: boolean = false;
const RESTORE_WRITES = new Set<MaintenanceAction>(['backup.restore.apply','backup.restore.recover']);
const RESTORE_PLAN_ID = /^[a-f0-9]{16}$(?![\s\S])/;
const RESTORE_ARCHIVE_SHA = /^[a-f0-9]{64}$(?![\s\S])/;

export const VALID_BACKUP_ID = /^rwx-\d{8}T\d{6}Z-[a-f0-9]{12}\.tar\.gz$(?![\s\S])/;

type JsonRecord = Record<string, unknown>;

export interface MaintenanceRequest {
    action: MaintenanceAction;
    payload: JsonRecord;
    confirm: boolean;
}

export type MaintenanceResponse = { ok: true; result?: unknown } | { ok: false; error: string };

export class MaintenanceInputError extends Error {}
export class MaintenanceTransportError extends Error {}

// Express's JSON parser can attach malformed raw request bodies (including a
// one-time credential) to its Error object. Keep it out of global logging and
// return only a fixed response. Four parameters register an error middleware.
export function maintenanceParseError(error: unknown, _req: Request, res: Response, next: NextFunction) {
    if (!error) return next();
    const status = typeof error === 'object' && error !== null && 'status' in error && error.status === 413 ? 413 : 400;
    res.setHeader('Cache-Control', 'no-store');
    return res.status(status).json({ ok: false, error: 'Invalid maintenance request' });
}


type Requester = (
    options: RequestOptions,
    callback: (response: IncomingMessage) => void,
) => ClientRequest;

function isRecord(value: unknown): value is JsonRecord {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

export function isMaintenanceAdmin(value: unknown): boolean {
    return (
        isRecord(value) &&
        value.role === ROLE.ADMIN &&
        typeof value.uuid === 'string' &&
        value.uuid.length > 0 &&
        typeof value.username === 'string' &&
        value.username.length > 0
    );
}

export function validateBackupId(id: unknown): string {
    if (typeof id !== 'string' || !VALID_BACKUP_ID.test(id)) {
        throw new MaintenanceInputError('Invalid backup ID');
    }
    return id;
}

const SSH_ACTIONS = new Set<MaintenanceAction>(['ssh.enrollment.status', 'ssh.enrollment.inspect', 'ssh.enrollment.apply']);
const SSH_NODE_UUID = /^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/;
const SSH_FINGERPRINT = /^SHA256:[a-zA-Z0-9+/]{43}$/;
function validateSshEnrollment(action: MaintenanceAction, payload: JsonRecord): void {
    if (!SSH_ACTIONS.has(action)) return;
    const apply = action === 'ssh.enrollment.apply';
    const inspect = action === 'ssh.enrollment.inspect';
    const fields = apply
        ? ['nodeUuid', 'port', 'resolvedIpv4', 'fingerprint', 'method', 'credential']
        : inspect ? ['nodeUuid', 'port'] : ['nodeUuid'];
    if (Object.keys(payload).length !== fields.length || Object.keys(payload).some((key) => !fields.includes(key)))
        throw new MaintenanceInputError('Invalid SSH enrollment fields');
    if (typeof payload.nodeUuid !== 'string' || !SSH_NODE_UUID.test(payload.nodeUuid))
        throw new MaintenanceInputError('Invalid SSH enrollment node');
    if ((apply || inspect) && (typeof payload.port !== 'number' || !Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535))
        throw new MaintenanceInputError('Invalid SSH enrollment port');
    if (!apply) return;
    if (typeof payload.resolvedIpv4 !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(payload.resolvedIpv4) ||
        typeof payload.fingerprint !== 'string' || !SSH_FINGERPRINT.test(payload.fingerprint) ||
        (payload.method !== 'password' && payload.method !== 'key') || typeof payload.credential !== 'string' ||
        !payload.credential || payload.credential.includes('\0') || Buffer.byteLength(payload.credential, 'utf8') > (payload.method === 'password' ? 1024 : 12288) ||
        (payload.method === 'password' && /[\r\n]/.test(payload.credential)))
        throw new MaintenanceInputError('Invalid SSH enrollment credentials or fingerprint');
}

const NETBIRD_SETUP_ACTIONS = new Set<MaintenanceAction>(['netbird.setup.catalog','netbird.setup.plan','netbird.setup.apply','netbird.setup.status','netbird.setup.recover','netbird.setup.disconnect','netbird.setup.token.status','netbird.setup.token.set']);
const NETBIRD_API_TOKEN = /^[A-Za-z0-9._-]{16,256}$(?![\s\S])/;
const NETBIRD_SETUP_ID = /^[a-f0-9]{32}$(?![\s\S])/;
const NETBIRD_SETUP_KEY = /^[A-Za-z0-9_-]{12,128}$(?![\s\S])/;
const NETBIRD_CLOUD = 'https://api.netbird.io';
// Separate release gates: keep false on main until explicit release approval.
export const NETBIRD_CLOUD_JOIN_RELEASE_VERIFIED = true;
export const NETBIRD_FIXED_ORIGIN_JOIN_RELEASE_VERIFIED = false;
function netbirdFixedOrigin(value: unknown): boolean {
    if (typeof value !== 'string' || value.length > 253 || !value.startsWith('https://')) return false;
    const host = value.slice(8);
    const labels = host.split('.');
    return labels.length >= 2 && !/^\d+$/.test(labels[labels.length - 1]) &&
        labels.every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) &&
        host !== 'netbird.io' && !host.endsWith('.netbird.io') &&
        !['.localhost','.local','.internal','.test','.invalid','.example','.onion'].some(s => host.endsWith(s));
}
function netbirdFixedIpv4(value: unknown): boolean {
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$(?![\s\S])/.test(value)) return false;
    const [a,b,c,d] = value.split('.').map(Number);
    if ([a,b,c,d].some(n => n > 255)) return false;
    return a !== 0 && a !== 10 && a !== 127 && a < 224 &&
        !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
        !(a === 172 && b >= 16 && b <= 31) &&
        !(a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) &&
        !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
        !(a === 203 && b === 0 && c === 113);
}
export function netbirdPlanShape(payload: JsonRecord): boolean {
    if (typeof payload.join !== 'boolean') return false;
    const isCloud = payload.managementUrl === NETBIRD_CLOUD;
    const fields = ['includePanel','nodeUuids','join','managementUrl', ...(payload.join && !isCloud ? ['fixedOriginIp'] : [])];
    if (Object.keys(payload).length !== fields.length || !fields.every(k => Object.hasOwn(payload,k)) ||
        typeof payload.includePanel !== 'boolean' || !Array.isArray(payload.nodeUuids) || payload.nodeUuids.length > 3 ||
        (!payload.includePanel && !payload.nodeUuids.length) ||
        !payload.nodeUuids.every(v => typeof v === 'string' && SSH_NODE_UUID.test(v)) ||
        new Set(payload.nodeUuids.map(v => v.toLowerCase())).size !== payload.nodeUuids.length) return false;
    if (!payload.join) return isCloud;
    if (isCloud) return true;
    return payload.includePanel && netbirdFixedOrigin(payload.managementUrl) && netbirdFixedIpv4(payload.fixedOriginIp);
}
function validateNetbirdSetup(action: MaintenanceAction, payload: JsonRecord): void {
    if (!NETBIRD_SETUP_ACTIONS.has(action)) return;
    const exact = (fields: string[]) => Object.keys(payload).length === fields.length && Object.keys(payload).every(k => fields.includes(k));
    const id = typeof payload.planId === 'string' && NETBIRD_SETUP_ID.test(payload.planId);
    let valid = false;
    if (action === 'netbird.setup.catalog' || action === 'netbird.setup.token.status') valid = exact([]);
    else if (action === 'netbird.setup.token.set') {
        valid = exact(['token']) && typeof payload.token === 'string' && (payload.token === '' || NETBIRD_API_TOKEN.test(payload.token));
    }
    else if (action === 'netbird.setup.status' || action === 'netbird.setup.recover') valid = exact(['planId']) && id;
    else if (action === 'netbird.setup.disconnect') {
        valid = exact(['target','purge']) &&
            typeof payload.target === 'string' && (payload.target === 'panel' || SSH_NODE_UUID.test(payload.target)) &&
            typeof payload.purge === 'boolean';
    } else if (action === 'netbird.setup.plan') {
        valid = netbirdPlanShape(payload);
        if (valid && payload.join) {
            if (payload.managementUrl === NETBIRD_CLOUD) {
                if (!NETBIRD_CLOUD_JOIN_RELEASE_VERIFIED) throw new MaintenanceInputError('NetBird Cloud join is not release-qualified');
            } else if (!NETBIRD_FIXED_ORIGIN_JOIN_RELEASE_VERIFIED) {
                throw new MaintenanceInputError('NetBird fixed-origin join is not release-qualified');
            }
        }
    } else if (action === 'netbird.setup.apply') {
        const keys = payload.setupKeys;
        valid = exact(['planId','setupKeys']) && id && isRecord(keys) && Object.keys(keys).length <= 4 &&
            Object.entries(keys).every(([k,v]) => (k === 'panel' || SSH_NODE_UUID.test(k)) && typeof v === 'string' && NETBIRD_SETUP_KEY.test(v)) &&
            new Set(Object.keys(keys).map(k => k.toLowerCase())).size === Object.keys(keys).length && new Set(Object.values(keys)).size === Object.keys(keys).length;
        if (valid && isRecord(keys) && Object.keys(keys).length !== 0 && !NETBIRD_CLOUD_JOIN_RELEASE_VERIFIED && !NETBIRD_FIXED_ORIGIN_JOIN_RELEASE_VERIFIED) {
            throw new MaintenanceInputError('NetBird automatic join is not release-qualified');
        }
    }
    if (!valid) throw new MaintenanceInputError('Invalid NetBird setup request');
}

const WARP_ACTIONS = new Set<MaintenanceAction>(['warp.status','warp.check','warp.plan','warp.apply','warp.recover']);
export function validateCertificateWizard(action: MaintenanceAction, p: JsonRecord): void {
    if (!CERTIFICATE_WIZARD_ACTIONS.has(action)) return;
    const exact=(fields:string[])=>Object.keys(p).length===fields.length&&fields.every(f=>Object.hasOwn(p,f));
    const id=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{32}$(?![\s\S])/.test(value);
    const name=(value:unknown)=>typeof value==='string'&&/^[a-z0-9][a-z0-9.-]{0,252}$(?![\s\S])/.test(value)&&!value.includes('..')&&/[a-z0-9]$/.test(value);
    const fqdn=(value:unknown)=>name(value)&&typeof value==='string'&&value.includes('.')&&value.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))&&/[a-z]/.test(value.split('.').at(-1)!)&&!/\.(?:localhost|local|internal|test|invalid|example|onion)$/.test(value);
    let valid=false;
    if(action==='certificates.catalog')valid=exact([]);
    else if(action==='certificates.apply')valid=exact(['planId'])&&id(p.planId);
    else if(action==='certificates.recover')valid=exact(['operationId'])&&id(p.operationId);
    else if(p.kind==='issue')valid=exact(['kind','domain','source','wildcard'])&&fqdn(p.domain)&&name(p.source)&&p.wildcard===false;
    else if(p.kind==='renew')valid=exact(['kind','name','force'])&&name(p.name)&&typeof p.force==='boolean';
    if(!valid)throw new MaintenanceInputError('Invalid certificate wizard request');
}

function validateWarp(action: MaintenanceAction, payload: JsonRecord): void {
    if (!WARP_ACTIONS.has(action)) return;
    const field = action === 'warp.apply' ? 'planId' : action === 'warp.recover' ? 'operationId' : 'nodeUuid';
    const requiredFields = action === 'warp.plan'
        ? ['nodeUuid','operation','active','autostart','watchdogMinutes','domains','inbounds'] : [field];
    const allowedFields = action === 'warp.plan' ? [...requiredFields, 'keepAccount'] : requiredFields;
    const keys = Object.keys(payload);
    if (!requiredFields.every(f => Object.hasOwn(payload, f)) || keys.some(k => !allowedFields.includes(k)))
        throw new MaintenanceInputError('Invalid WARP fields');
    if (field !== 'nodeUuid') {
        if (typeof payload[field] !== 'string' || !/^[a-f0-9]{32}$/.test(payload[field]))
            throw new MaintenanceInputError('Invalid WARP identifier');
        return;
    }
    if (typeof payload.nodeUuid !== 'string' || !SSH_NODE_UUID.test(payload.nodeUuid))
        throw new MaintenanceInputError('Invalid WARP node');
    if (action !== 'warp.plan') return;
    const keepAccount = Object.hasOwn(payload, 'keepAccount') ? payload.keepAccount : false;
    if (typeof payload.operation !== 'string' || !['service','restart','route-add','route-update','route-remove','install','uninstall'].includes(payload.operation) ||
        typeof payload.active !== 'boolean' || typeof payload.autostart !== 'boolean' ||
        typeof keepAccount !== 'boolean' || (keepAccount && payload.operation !== 'uninstall') ||
        typeof payload.watchdogMinutes !== 'number' || ![0,5,10,15,30].includes(payload.watchdogMinutes) ||
        !Array.isArray(payload.domains) || payload.domains.length > 32 ||
        !payload.domains.every(d => typeof d === 'string' && d.length <= 253 && /^[a-z0-9.-]+$/.test(d)) ||
        !Array.isArray(payload.inbounds) || payload.inbounds.length > 64 ||
        !payload.inbounds.every(i => typeof i === 'string' && SSH_NODE_UUID.test(i)))
        throw new MaintenanceInputError('Invalid WARP settings');
    if (payload.operation === 'install' && payload.active !== true)
        throw new MaintenanceInputError('Invalid WARP settings');
    if (payload.operation === 'uninstall' && (payload.active !== false || payload.autostart !== false || payload.watchdogMinutes !== 0))
        throw new MaintenanceInputError('Invalid WARP settings');
    if ((payload.operation === 'route-add' || payload.operation === 'route-update') ? !(payload.domains.length && payload.inbounds.length) : !!(payload.domains.length || payload.inbounds.length))
        throw new MaintenanceInputError('Invalid WARP route');
}


const CDN4G_ACTIONS = new Set<MaintenanceAction>([
    'cdn4g.catalog',
    'cdn4g.plan',
    'cdn4g.apply',
    'cdn4g.status',
    'cdn4g.recover',
    'cdn4g.remove.plan',
    'cdn4g.remove.apply',
]);
const CDN4G_OP_ID = /^[a-f0-9]{32}$(?![\s\S])/;
const CDN4G_TAG = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,62}$(?![\s\S])/;
const CDN4G_PATH = /^\/[A-Za-z0-9/_.-]{1,126}$(?![\s\S])/;

function isValidCdnFqdn(value: unknown): boolean {
    if (typeof value !== 'string' || value.length < 3 || value.length > 253) return false;
    const name = value.toLowerCase();
    if (!name.includes('.') || /^[0-9.]+$/.test(name)) return false;
    if (['.localhost', '.local', '.internal', '.test', '.invalid', '.example', '.onion'].some(s => name.endsWith(s))) return false;
    const parts = name.split('.');
    return /[a-z]/.test(parts[parts.length - 1]) && parts.every(p => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p));
}

function validateCdn4g(action: MaintenanceAction, payload: JsonRecord): void {
    if (!CDN4G_ACTIONS.has(action)) return;
    const keys = Object.keys(payload);
    const exact = (fields: string[]) => keys.length === fields.length && fields.every(f => Object.hasOwn(payload, f));
    if (action === 'cdn4g.catalog' || action === 'cdn4g.status') {
        if (!exact([])) throw new MaintenanceInputError('Invalid CDN xHTTP request');
        return;
    }
    if (action === 'cdn4g.apply' || action === 'cdn4g.remove.apply') {
        if (!exact(['planId']) || typeof payload.planId !== 'string' || !CDN4G_OP_ID.test(payload.planId))
            throw new MaintenanceInputError('Invalid CDN xHTTP planId');
        return;
    }
    if (action === 'cdn4g.recover' || action === 'cdn4g.remove.plan') {
        if (!exact(['operationId']) || typeof payload.operationId !== 'string' || !CDN4G_OP_ID.test(payload.operationId))
            throw new MaintenanceInputError('Invalid CDN xHTTP operationId');
        return;
    }
    // cdn4g.plan
    const required = ['nodeUuid', 'profileUuid', 'countryLabel', 'cdnDomain', 'originPort', 'path', 'squadUuids'];
    const allowed = new Set([...required, 'tag', 'remark', 'nginxTarget']);
    if (!required.every(f => Object.hasOwn(payload, f)) || keys.some(k => !allowed.has(k)))
        throw new MaintenanceInputError('Invalid CDN xHTTP plan fields');
    if (typeof payload.nodeUuid !== 'string' || !SSH_NODE_UUID.test(payload.nodeUuid) ||
        typeof payload.profileUuid !== 'string' || !SSH_NODE_UUID.test(payload.profileUuid))
        throw new MaintenanceInputError('Invalid CDN xHTTP node or profile UUID');
    if (typeof payload.countryLabel !== 'string' || !payload.countryLabel.trim() || payload.countryLabel.trim().length > 60)
        throw new MaintenanceInputError('Invalid CDN xHTTP countryLabel');
    if (!isValidCdnFqdn(payload.cdnDomain))
        throw new MaintenanceInputError('Invalid CDN xHTTP domain');
    if (typeof payload.originPort !== 'number' || !Number.isInteger(payload.originPort) || payload.originPort < 1024 || payload.originPort > 65535)
        throw new MaintenanceInputError('Invalid CDN xHTTP originPort');
    if (typeof payload.path !== 'string' || !CDN4G_PATH.test(payload.path) || payload.path.includes('..') || payload.path.includes('//'))
        throw new MaintenanceInputError('Invalid CDN xHTTP path');
    if (!Array.isArray(payload.squadUuids) || payload.squadUuids.length === 0 || payload.squadUuids.length > 32 ||
        !payload.squadUuids.every(s => typeof s === 'string' && SSH_NODE_UUID.test(s)) ||
        new Set(payload.squadUuids.map(s => s.toLowerCase())).size !== payload.squadUuids.length)
        throw new MaintenanceInputError('Invalid CDN xHTTP squadUuids');
    if (Object.hasOwn(payload, 'tag') && payload.tag !== '' && (typeof payload.tag !== 'string' || !CDN4G_TAG.test(payload.tag)))
        throw new MaintenanceInputError('Invalid CDN xHTTP tag');
    if (Object.hasOwn(payload, 'nginxTarget') && payload.nginxTarget !== '' && (typeof payload.nginxTarget !== 'string' || !/^(?:dedicated|srv:[a-f0-9]{12})$/.test(payload.nginxTarget)))
        throw new MaintenanceInputError('Invalid CDN xHTTP nginxTarget');
    if (Object.hasOwn(payload, 'remark') && payload.remark !== '' && (typeof payload.remark !== 'string' || payload.remark.trim().length > 80))
        throw new MaintenanceInputError('Invalid CDN xHTTP remark');
}


const INBOUND_TEMPLATE_IDS = new Set([
    'vless-tcp-reality',
    'vless-xhttp-reality',
    'vless-tcp-tls',
    'vless-ws',
    'vless-grpc',
    'vless-xhttp',
    'vless-httpupgrade',
    'trojan-tcp-tls',
    'trojan-reality',
    'trojan-ws',
    'shadowsocks-2022',
    'shadowsocks-classic',
    'hysteria2',
]);
const INBOUND_TEMPLATE_ACTIONS = new Set<MaintenanceAction>([
    'inboundtemplate.catalog',
    'inboundtemplate.inspect',
    'inboundtemplate.plan',
    'inboundtemplate.apply',
    'inboundtemplate.status',
    'inboundtemplate.recover',
    'inboundtemplate.remove.plan',
    'inboundtemplate.remove.apply',
]);
const INBOUND_TEMPLATE_PLAN_KEYS = new Set([
    'templateId',
    'profileUuid',
    'nodeUuids',
    'nodeUuid',
    'squadUuids',
    'port',
    'listen',
    'tag',
    'remark',
    'domain',
    'realityTarget',
    'serverNames',
    'realityPrivateKey',
    'shortIds',
    'certificateFile',
    'keyFile',
    'path',
    'xhttpMode',
    'hostHeader',
    'grpcServiceName',
    'ss2022Password',
    'ssClassicMethod',
    'fingerprint',
    'alpn',
]);
const INBOUND_TEMPLATE_ID32 = /^[a-f0-9]{32}$(?![\s\S])/;
const INBOUND_TEMPLATE_TAG = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,62}$(?![\s\S])/;
const INBOUND_TEMPLATE_DOMAIN = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$(?![\s\S])/;
const INBOUND_TEMPLATE_PATH = /^\/[A-Za-z0-9/_.-]{0,126}$(?![\s\S])/;
const INBOUND_TEMPLATE_GRPC = /^[A-Za-z0-9_.-]{1,64}$(?![\s\S])/;
const INBOUND_TEMPLATE_CERT = /^\/(?:etc|var|opt|root)\/[A-Za-z0-9_./-]{1,240}$(?![\s\S])/;
const INBOUND_TEMPLATE_HOST_PORT = /^[A-Za-z0-9.-]{1,253}:[0-9]{1,5}$(?![\s\S])/;
const INBOUND_TEMPLATE_SHORT_ID = /^[0-9a-fA-F]{0,16}$(?![\s\S])/;
const INBOUND_TEMPLATE_SS_METHODS = new Set(['chacha20-ietf-poly1305', 'aes-256-gcm', 'aes-128-gcm']);
const INBOUND_TEMPLATE_XHTTP_MODES = new Set(['auto', 'packet-up', 'stream-up', 'stream-one']);
const INBOUND_TEMPLATE_FINGERPRINTS = new Set(['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', '360', 'qq', 'random', 'randomized']);
const INBOUND_TEMPLATE_ALPNS = new Set(['h3', 'h2', 'http/1.1', 'h2,http/1.1', 'h3,h2,http/1.1', 'h3,h2']);
const INBOUND_TEMPLATE_LISTENS = new Set(['0.0.0.0', '127.0.0.1', '::']);

function validateInboundTemplate(action: MaintenanceAction, payload: JsonRecord): void {
    if (!INBOUND_TEMPLATE_ACTIONS.has(action)) return;
    const keys = Object.keys(payload);
    if (action === 'inboundtemplate.catalog' || action === 'inboundtemplate.status') {
        if (keys.length > 0) throw new MaintenanceInputError('Invalid inbound template payload');
        return;
    }
    if (action === 'inboundtemplate.inspect') {
        if (keys.length !== 1 || typeof payload.nodeUuid !== 'string' || !SSH_NODE_UUID.test(payload.nodeUuid))
            throw new MaintenanceInputError('Invalid inbound template nodeUuid');
        return;
    }
    if (action === 'inboundtemplate.apply' || action === 'inboundtemplate.remove.apply') {
        if (keys.length !== 1 || typeof payload.planId !== 'string' || !INBOUND_TEMPLATE_ID32.test(payload.planId))
            throw new MaintenanceInputError('Invalid inbound template planId');
        return;
    }
    if (action === 'inboundtemplate.recover' || action === 'inboundtemplate.remove.plan') {
        if (keys.length !== 1 || typeof payload.operationId !== 'string' || !INBOUND_TEMPLATE_ID32.test(payload.operationId))
            throw new MaintenanceInputError('Invalid inbound template operationId');
        return;
    }
    if (!keys.every(k => INBOUND_TEMPLATE_PLAN_KEYS.has(k)))
        throw new MaintenanceInputError('Invalid inbound template plan fields');
    if (typeof payload.templateId !== 'string' || !INBOUND_TEMPLATE_IDS.has(payload.templateId))
        throw new MaintenanceInputError('Invalid inbound templateId');
    if (typeof payload.profileUuid !== 'string' || !SSH_NODE_UUID.test(payload.profileUuid))
        throw new MaintenanceInputError('Invalid inbound template profileUuid');

    const rawNodes = payload.nodeUuids ?? (payload.nodeUuid !== undefined ? [payload.nodeUuid] : undefined);
    if (!Array.isArray(rawNodes) || rawNodes.length === 0 || rawNodes.length > 8 ||
        !rawNodes.every(n => typeof n === 'string' && SSH_NODE_UUID.test(n)) ||
        new Set(rawNodes.map(n => n.toLowerCase())).size !== rawNodes.length)
        throw new MaintenanceInputError('Invalid inbound template nodeUuids');

    if (!Array.isArray(payload.squadUuids) || payload.squadUuids.length === 0 || payload.squadUuids.length > 32 ||
        !payload.squadUuids.every(s => typeof s === 'string' && SSH_NODE_UUID.test(s)) ||
        new Set(payload.squadUuids.map(s => s.toLowerCase())).size !== payload.squadUuids.length)
        throw new MaintenanceInputError('Invalid inbound template squadUuids');

    if (Object.hasOwn(payload, 'port')) {
        if (typeof payload.port !== 'number' || !Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535)
            throw new MaintenanceInputError('Invalid inbound template port');
    }
    if (Object.hasOwn(payload, 'listen') && payload.listen !== '') {
        if (typeof payload.listen !== 'string' || !INBOUND_TEMPLATE_LISTENS.has(payload.listen))
            throw new MaintenanceInputError('Invalid inbound template listen');
    }
    if (Object.hasOwn(payload, 'tag') && payload.tag !== '') {
        if (typeof payload.tag !== 'string' || !INBOUND_TEMPLATE_TAG.test(payload.tag))
            throw new MaintenanceInputError('Invalid inbound template tag');
    }
    if (Object.hasOwn(payload, 'remark') && payload.remark !== '') {
        if (typeof payload.remark !== 'string' || payload.remark.trim().length > 80)
            throw new MaintenanceInputError('Invalid inbound template remark');
    }
    if (Object.hasOwn(payload, 'domain') && payload.domain !== '') {
        if (typeof payload.domain !== 'string' || !INBOUND_TEMPLATE_DOMAIN.test(payload.domain.trim()))
            throw new MaintenanceInputError('Invalid inbound template domain');
    }
    if (Object.hasOwn(payload, 'realityTarget') && payload.realityTarget !== '') {
        if (typeof payload.realityTarget !== 'string' || !INBOUND_TEMPLATE_HOST_PORT.test(payload.realityTarget.trim()))
            throw new MaintenanceInputError('Invalid inbound template realityTarget');
    }
    if (Object.hasOwn(payload, 'serverNames')) {
        if (!Array.isArray(payload.serverNames) || payload.serverNames.length > 8 ||
            !payload.serverNames.every(s => typeof s === 'string' && INBOUND_TEMPLATE_DOMAIN.test(s.trim())))
            throw new MaintenanceInputError('Invalid inbound template serverNames');
    }
    if (Object.hasOwn(payload, 'realityPrivateKey') && payload.realityPrivateKey !== '') {
        if (typeof payload.realityPrivateKey !== 'string' || payload.realityPrivateKey.length > 128)
            throw new MaintenanceInputError('Invalid inbound template realityPrivateKey');
    }
    if (Object.hasOwn(payload, 'shortIds')) {
        if (!Array.isArray(payload.shortIds) || payload.shortIds.length > 8 ||
            !payload.shortIds.every(s => typeof s === 'string' && INBOUND_TEMPLATE_SHORT_ID.test(s.trim())))
            throw new MaintenanceInputError('Invalid inbound template shortIds');
    }
    for (const f of ['certificateFile', 'keyFile'] as const) {
        if (Object.hasOwn(payload, f) && payload[f] !== '') {
            const v = payload[f];
            if (typeof v !== 'string' || !INBOUND_TEMPLATE_CERT.test(v) || v.includes('..'))
                throw new MaintenanceInputError('Invalid inbound template certificate path');
        }
    }
    if (Object.hasOwn(payload, 'path') && payload.path !== '') {
        if (typeof payload.path !== 'string' || !INBOUND_TEMPLATE_PATH.test(payload.path) || payload.path.includes('..') || payload.path.includes('//'))
            throw new MaintenanceInputError('Invalid inbound template path');
    }
    if (Object.hasOwn(payload, 'xhttpMode') && payload.xhttpMode !== '') {
        if (typeof payload.xhttpMode !== 'string' || !INBOUND_TEMPLATE_XHTTP_MODES.has(payload.xhttpMode))
            throw new MaintenanceInputError('Invalid inbound template xhttpMode');
    }
    if (Object.hasOwn(payload, 'hostHeader') && payload.hostHeader !== '') {
        if (typeof payload.hostHeader !== 'string' || !INBOUND_TEMPLATE_DOMAIN.test(payload.hostHeader.trim()))
            throw new MaintenanceInputError('Invalid inbound template hostHeader');
    }
    if (Object.hasOwn(payload, 'grpcServiceName') && payload.grpcServiceName !== '') {
        if (typeof payload.grpcServiceName !== 'string' || !INBOUND_TEMPLATE_GRPC.test(payload.grpcServiceName))
            throw new MaintenanceInputError('Invalid inbound template grpcServiceName');
    }
    if (Object.hasOwn(payload, 'ss2022Password') && payload.ss2022Password !== '') {
        if (typeof payload.ss2022Password !== 'string' || payload.ss2022Password.length > 128)
            throw new MaintenanceInputError('Invalid inbound template ss2022Password');
    }
    if (Object.hasOwn(payload, 'ssClassicMethod') && payload.ssClassicMethod !== '') {
        if (typeof payload.ssClassicMethod !== 'string' || !INBOUND_TEMPLATE_SS_METHODS.has(payload.ssClassicMethod))
            throw new MaintenanceInputError('Invalid inbound template ssClassicMethod');
    }
    if (Object.hasOwn(payload, 'fingerprint') && payload.fingerprint !== '' && payload.fingerprint !== null) {
        if (typeof payload.fingerprint !== 'string' || !INBOUND_TEMPLATE_FINGERPRINTS.has(payload.fingerprint))
            throw new MaintenanceInputError('Invalid inbound template fingerprint');
    }
    if (Object.hasOwn(payload, 'alpn') && payload.alpn !== '' && payload.alpn !== null) {
        if (typeof payload.alpn !== 'string' || !INBOUND_TEMPLATE_ALPNS.has(payload.alpn))
            throw new MaintenanceInputError('Invalid inbound template alpn');
    }
}

const SUBSCRIPTION_OPERATION_ID = /^[a-f0-9]{32}$(?![\s\S])/;
const SUBSCRIPTION_LEGACY_BACKUP = /^rules-\d{8}-\d{6}\.json$(?![\s\S])/;
function validateSubscriptionOperation(action: MaintenanceAction, p: JsonRecord): void {
    if (!action.startsWith('subscriptionpage.') && !action.startsWith('subscriptionrules.')) return;
    const exact = (keys: string[]) => Object.keys(p).length === keys.length && keys.every(k => Object.hasOwn(p, k));
    let valid = false;
    if (action.endsWith('.status')) valid = exact([]);
    else if (action.endsWith('.apply')) valid = exact(['planId']) && typeof p.planId === 'string' && SUBSCRIPTION_OPERATION_ID.test(p.planId);
    else if (action.endsWith('.recover')) valid = exact(['operationId']) && typeof p.operationId === 'string' && SUBSCRIPTION_OPERATION_ID.test(p.operationId);
    else if (action === 'subscriptionpage.plan') valid = exact(['target']) && typeof p.target === 'string' && ['standard','orion','dark_premium','light_glass','color_modern'].includes(p.target);
    else if (action === 'subscriptionrules.plan') {
        valid = exact(['preset','disablePaths','serveJson','hwidEnabled','hwidLimit','restoreId']) &&
            typeof p.preset === 'string' && ['unchanged','standard','strict','allow_all'].includes(p.preset) &&
            [p.disablePaths,p.serveJson,p.hwidEnabled].every(v => v === null || typeof v === 'boolean') &&
            (p.hwidLimit === null || (typeof p.hwidLimit === 'number' && Number.isInteger(p.hwidLimit) && p.hwidLimit >= 1 && p.hwidLimit <= 20)) &&
            (p.restoreId === null || (typeof p.restoreId === 'string' &&
                (SUBSCRIPTION_OPERATION_ID.test(p.restoreId) || SUBSCRIPTION_LEGACY_BACKUP.test(p.restoreId)) &&
                p.preset === 'unchanged' && [p.disablePaths,p.serveJson,p.hwidEnabled,p.hwidLimit].every(v => v === null)));
    }
    if (!valid) throw new MaintenanceInputError('Invalid subscription operation fields');
}

const TELEGRAM_ACTIONS = new Set<MaintenanceAction>(['telegram.status','telegram.configure','telegram.test','telegram.send',
    'telegram.age.install','telegram.proxy.save','telegram.proxy.start','telegram.proxy.stop','telegram.proxy.remove','telegram.proxy.test']);
function validateTelegram(action: MaintenanceAction, p: JsonRecord): void {
    if (!TELEGRAM_ACTIONS.has(action)) return;
    const exact = (keys:string[]) => Object.keys(p).length === keys.length && keys.every(k=>Object.hasOwn(p,k));
    const text = (value:unknown):value is string => typeof value === 'string' && Buffer.byteLength(value,'utf8') <= 255 && !/[\x00-\x1f\x7f]/.test(value);
    let valid = false;
    if(action==='telegram.configure') {
        const keys=['token','chatId','recipient','intervalHours','scheduleEnabled'];
        const legacy=exact(keys);
        const modeFields=exact([...keys,'encryptionEnabled','plaintextAcknowledged']);
        const encrypted=legacy || p.encryptionEnabled===true;
        valid=(legacy || modeFields && typeof p.encryptionEnabled==='boolean' &&
            typeof p.plaintextAcknowledged==='boolean' && p.plaintextAcknowledged===!encrypted) &&
            (p.token === null || typeof p.token==='string' && /^[0-9]{5,16}:[A-Za-z0-9_-]{20,100}$(?![\s\S])/.test(p.token)) &&
            typeof p.chatId==='string' && /^-?[1-9][0-9]{0,18}$(?![\s\S])/.test(p.chatId) &&
            typeof p.recipient==='string' && (/^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$(?![\s\S])/.test(p.recipient) || !encrypted && p.recipient==='') &&
            [6,12,24,48,168].includes(p.intervalHours as number) && typeof p.scheduleEnabled==='boolean';
    }
    else if(action==='telegram.proxy.save') valid=exact(['mode','host','port','username','password','nodeUuid']) &&
        ['direct','external','ssh'].includes(p.mode as string) && text(p.host) && text(p.username) && (p.password===null || text(p.password)) &&
        typeof p.port==='number' && Number.isInteger(p.port) && p.port>=1 && p.port<=65535 && text(p.nodeUuid) &&
        (p.mode === 'external' ? /^\d{1,3}(\.\d{1,3}){3}$/.test(p.host) && !p.nodeUuid && !p.username.includes(':') :
            !p.host && !p.username && !p.password && (p.mode==='ssh' ? SSH_NODE_UUID.test(p.nodeUuid) : !p.nodeUuid));
    else if(action==='telegram.send') valid=exact(['backupId']) && (p.backupId===null || typeof p.backupId==='string' && VALID_BACKUP_ID.test(p.backupId));
    else valid=exact([]);
    if(!valid) throw new MaintenanceInputError('Invalid Telegram backup or SOCKS5 settings');
}

export function validateRestorePayload(action: MaintenanceAction, p: JsonRecord): void {
    const exact = (keys: string[]) => Object.keys(p).length === keys.length && keys.every(k=>Object.hasOwn(p,k));
    const validPlanId = () => typeof p.restorePlanId === 'string' && RESTORE_PLAN_ID.test(p.restorePlanId);
    if (action === 'backup.restore.status') {
        if (!exact([]) && !(exact(['restorePlanId']) && validPlanId()))
            throw new MaintenanceInputError('Invalid restore status fields');
    } else if (action === 'backup.restore.cache.status') {
        if (!exact([]) && !(exact(['migrationPlanId']) && typeof p.migrationPlanId === 'string' && RESTORE_PLAN_ID.test(p.migrationPlanId)))
            throw new MaintenanceInputError('Invalid cache migration status fields');
    } else if (action === 'backup.restore.cache.apply') {
        if (!exact(['migrationPlanId','migrationPlanSha256']) || typeof p.migrationPlanId !== 'string' || !RESTORE_PLAN_ID.test(p.migrationPlanId) ||
            typeof p.migrationPlanSha256 !== 'string' || !RESTORE_ARCHIVE_SHA.test(p.migrationPlanSha256))
            throw new MaintenanceInputError('Invalid cache migration confirmation fields');
    } else if (action === 'backup.restore.cache.recover') {
        if (!exact(['migrationPlanId']) || typeof p.migrationPlanId !== 'string' || !RESTORE_PLAN_ID.test(p.migrationPlanId))
            throw new MaintenanceInputError('Invalid cache migration recovery fields');
    } else if (action === 'backup.restore.cache.plan') {
        if (!exact([])) throw new MaintenanceInputError('Invalid cache prerequisite plan fields');
    } else if (action === 'backup.restore.plan') {
        if (!exact(['backupId'])) throw new MaintenanceInputError('Invalid restore plan fields');
        validateBackupId(p.backupId);
    } else if (action === 'backup.restore.apply') {
        if (!exact(['backupId','sha256','restorePlanId']) || !validPlanId() ||
            typeof p.sha256 !== 'string' || !RESTORE_ARCHIVE_SHA.test(p.sha256))
            throw new MaintenanceInputError('Invalid restore confirmation fields');
        validateBackupId(p.backupId);
    } else if (action === 'backup.restore.recover') {
        if (!exact(['restorePlanId']) || !validPlanId())
            throw new MaintenanceInputError('Invalid restore recovery fields');
    }
}

export function validateMaintenanceRequest(input: unknown): MaintenanceRequest {
    if (!isRecord(input)) throw new MaintenanceInputError('Invalid maintenance request');
    if (Object.keys(input).some((key) => !['action', 'payload', 'confirm'].includes(key))) {
        throw new MaintenanceInputError('Unexpected maintenance request field');
    }
    if (typeof input.action !== 'string' || !ALLOWED_ACTIONS.has(input.action)) {
        throw new MaintenanceInputError('Unsupported maintenance action');
    }
    if (input.payload !== undefined && !isRecord(input.payload)) {
        throw new MaintenanceInputError('Invalid action payload');
    }
    if (input.confirm !== undefined && typeof input.confirm !== 'boolean') {
        throw new MaintenanceInputError('Invalid confirmation');
    }

    const action = input.action as MaintenanceAction;
    if (CONFIRM_ACTIONS.has(action) && input.confirm !== true) {
        throw new MaintenanceInputError('Explicit confirmation required');
    }
    const normalized = {
        action,
        payload: (input.payload ?? {}) as JsonRecord,
        confirm: input.confirm === true,
    };
    if ((managementActions.has(action) || cascadeActions.has(action) || directCascadeActions.has(action)) && !validTunnelRequest(action, normalized.payload, normalized.confirm))
        throw new MaintenanceInputError('Invalid cascade request');
    if (action === 'bridge.remove.plan') {
        if (Object.keys(normalized.payload).length !== 1 || typeof normalized.payload.operationId !== 'string' || !/^[a-f0-9]{32}$(?![\s\S])/.test(normalized.payload.operationId))
            throw new MaintenanceInputError('Invalid bridge remove plan request');
    } else if (action === 'bridge.remove.apply') {
        if (Object.keys(normalized.payload).length !== 1 || typeof normalized.payload.planId !== 'string' || !/^[a-f0-9]{32}$(?![\s\S])/.test(normalized.payload.planId))
            throw new MaintenanceInputError('Invalid bridge remove apply request');
    }
    validateSshEnrollment(action, normalized.payload);
    validateNetbirdSetup(action, normalized.payload);
    validateCertificateWizard(action, normalized.payload);
    validateWarp(action, normalized.payload);
    validateCdn4g(action, normalized.payload);
    validateInboundTemplate(action, normalized.payload);
    validateSubscriptionOperation(action, normalized.payload);
    validateRestorePayload(action, normalized.payload);
    if ((action === 'backup.restore.cache.apply' || action === 'backup.restore.cache.recover') && !CACHE_MIGRATION_TRANSPORT_WRITES_ENABLED)
        throw new MaintenanceInputError('Cache migration write action is not released');
    if (RESTORE_WRITES.has(action) && RESTORE_TRANSPORT_WRITES_ENABLED !== true)
        throw new MaintenanceInputError('Restore write action is not released');
    validateTelegram(action, normalized.payload);
    let encoded: string;
    try {
        encoded = JSON.stringify(normalized);
    } catch {
        throw new MaintenanceInputError('Invalid maintenance payload');
    }
    if (Buffer.byteLength(encoded, 'utf8') > MAINTENANCE_BODY_LIMIT) {
        throw new MaintenanceInputError('Maintenance request too large');
    }
    return normalized;
}

function safeReply(message: unknown, status: number): MaintenanceResponse {
    if (!isRecord(message) || typeof message.ok !== 'boolean') {
        throw new MaintenanceTransportError('Invalid maintenance response');
    }
    if (message.ok && status >= 200 && status < 300) {
        return {
            ok: true,
            ...(Object.hasOwn(message, 'result') ? { result: message.result } : {}),
        };
    }
    if (!message.ok && typeof message.error === 'string') {
        // The local daemon exposes user-facing, redacted errors only. Do not copy
        // arbitrary host HTTP bodies, headers, stack traces or request details.
        const error = message.error
            .replace(/[\u0000-\u001f\u007f]+/g, ' ')
            .trim()
            .slice(0, 512);
        return { ok: false, error: error || 'Maintenance operation failed' };
    }
    throw new MaintenanceTransportError('Invalid maintenance response');
}

function declaredLength(response: IncomingMessage): number | undefined {
    const raw = response.headers['content-length'];
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
        throw new MaintenanceTransportError('Invalid maintenance response length');
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new MaintenanceTransportError('Invalid maintenance response length');
    }
    return value;
}

function verifyUnencoded(response: IncomingMessage): void {
    const value = response.headers['content-encoding'];
    if (value !== undefined && value !== 'identity') {
        throw new MaintenanceTransportError('Unsupported maintenance response encoding');
    }
}

export interface MaintenanceDownload {
    stream: IncomingMessage;
    filename: string;
    byteLength: number;
}

export class MaintenanceTransport {
    constructor(private readonly requestImpl: Requester = request) {}

    private async open(
        method: 'GET' | 'POST',
        path: string,
        body: string | undefined,
        timeoutMs: number,
        idleTimeoutMs: number,
    ): Promise<IncomingMessage> {
        return new Promise<IncomingMessage>((resolve, reject) => {
            try {
                const req = this.requestImpl(
                    {
                        socketPath: MAINTENANCE_SOCKET,
                        method,
                        path,
                        agent: false,
                        signal: AbortSignal.timeout(timeoutMs),
                        headers: {
                            Accept: method === 'POST' ? 'application/json' : 'application/gzip',
                            ...(body !== undefined
                                ? {
                                      'Content-Type': 'application/json',
                                      'Content-Length': Buffer.byteLength(body, 'utf8'),
                                  }
                                : {}),
                        },
                    },
                    (response) => {
                        // Hand off a stream that has an error listener even when
                        // it aborts between the headers and caller attaching.
                        response.on('error', () => undefined);
                        response.setTimeout(idleTimeoutMs, () =>
                            response.destroy(
                                new MaintenanceTransportError('Maintenance request timed out'),
                            ),
                        );
                        resolve(response);
                    },
                );
                req.on('error', () =>
                    reject(new MaintenanceTransportError('Maintenance service unavailable')),
                );
                req.setTimeout(idleTimeoutMs, () => req.destroy());
                req.end(body);
            } catch {
                reject(new MaintenanceTransportError('Maintenance service unavailable'));
            }
        });
    }

    async execute(input: unknown): Promise<MaintenanceResponse> {
        const payload = validateMaintenanceRequest(input);
        const response = await this.open(
            'POST',
            '/execute',
            JSON.stringify(payload),
            JSON_TIMEOUT_MS,
            JSON_TIMEOUT_MS,
        );
        try {
            verifyUnencoded(response);
            const length = declaredLength(response);
            if (
                !/^application\/json(?:\s*;|$)/i.test(
                    String(response.headers['content-type'] ?? ''),
                ) ||
                (length !== undefined && length > MAX_JSON_RESPONSE)
            ) {
                throw new MaintenanceTransportError('Invalid maintenance response');
            }
            const chunks: Buffer[] = [];
            let bytes = 0;
            for await (const chunk of response) {
                const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                bytes += data.length;
                if (bytes > MAX_JSON_RESPONSE) {
                    throw new MaintenanceTransportError('Maintenance response too large');
                }
                chunks.push(data);
            }
            if (length !== undefined && bytes !== length) {
                throw new MaintenanceTransportError('Incomplete maintenance response');
            }
            return safeReply(
                JSON.parse(Buffer.concat(chunks).toString('utf8')),
                response.statusCode ?? 0,
            );
        } catch (error) {
            response.destroy();
            if (error instanceof MaintenanceTransportError) throw error;
            throw new MaintenanceTransportError('Invalid maintenance response');
        }
    }

    async download(input: unknown): Promise<MaintenanceDownload> {
        const id = validateBackupId(input);
        const response = await this.open(
            'GET',
            '/download/' + id,
            undefined,
            DOWNLOAD_TIMEOUT_MS,
            DOWNLOAD_IDLE_TIMEOUT_MS,
        );
        try {
            verifyUnencoded(response);
            if (response.statusCode === 404) throw new MaintenanceInputError('Backup not found');
            if (response.statusCode !== 200)
                throw new MaintenanceTransportError('Backup download failed');
            const byteLength = declaredLength(response);
            const disposition = response.headers['content-disposition'];
            const type = response.headers['content-type'];
            if (
                !byteLength ||
                byteLength > MAX_BACKUP_BYTES ||
                (type !== 'application/gzip' && type !== 'application/octet-stream') ||
                disposition !== 'attachment; filename="' + id + '"'
            ) {
                throw new MaintenanceTransportError('Invalid backup response');
            }
            return { stream: response, filename: id, byteLength };
        } catch (error) {
            response.destroy();
            throw error;
        }
    }
}
