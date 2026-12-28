import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';

/**
 * Only the trusted host restore coordinator may place this short-lived file
 * in the dedicated persistent root-owned read-only restore mount. Absence preserves
 * the ordinary seed FLUSHDB behaviour. Presence but invalidity MUST fail
 * startup; never fall back to flushing a candidate or restored cache.
 */
export const RESTORE_CACHE_GUARD_PATH = '/run/remnawave-restore-seed/restore-cache-seed.json';
const LEGACY_GUARD_PATH = '/run/remnawave-maintenance/restore-cache-seed.json';
export const RESTORE_CACHE_GUARD_TTL_MS = 600_000;
const HEX16 = /^[a-f0-9]{16}$(?![\s\S])/;
const HEX32 = /^[a-f0-9]{32}$(?![\s\S])/;
const BOOT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$(?![\s\S])/;
const GUARD_KEYS = ['version','operationToken','nonce','cacheDb','spareDb','mode','bootId','expiresAtMs'] as const;

export interface RestoreCacheSeedGuard {
    version: 1;
    operationToken: string;
    nonce: string;
    cacheDb: number;
    spareDb: number;
    mode: 'candidate' | 'original' | 'unchanged';
    bootId: string;
    expiresAtMs: number;
}
type SeedRedis = { select(db:number): Promise<unknown>; get(key:string): Promise<string|null> };
function fail(): never { throw new Error('Restore cache seed guard invalid or unverified'); }
function dbNumber(value:unknown):value is number {
    return typeof value==='number' && Number.isInteger(value) && value>=0 && value<=15;
}
export function configuredCacheDb(value:string|undefined):number {
    const raw=value||'1';
    if (!/^(?:[0-9]|1[0-5])$(?![\s\S])/.test(raw)) fail();
    return Number(raw);
}
export function parseRestoreCacheSeedGuard(raw:string, configuredDb:number, nowMs:number, bootId:string):RestoreCacheSeedGuard {
    let v:Record<string,unknown>;
    try {
        const parsed:unknown=JSON.parse(raw);
        if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) return fail();
        v=parsed as Record<string,unknown>;
    } catch {return fail();}
    if (Object.keys(v).length!==GUARD_KEYS.length||!GUARD_KEYS.every(k=>Object.hasOwn(v,k))
        ||v.version!==1||typeof v.operationToken!=='string'||!HEX16.test(v.operationToken)
        ||typeof v.nonce!=='string'||!HEX32.test(v.nonce)||!dbNumber(v.cacheDb)||!dbNumber(v.spareDb)
        ||v.cacheDb!==configuredDb||v.cacheDb===v.spareDb
        ||(v.mode!=='candidate'&&v.mode!=='original'&&v.mode!=='unchanged')
        ||typeof v.bootId!=='string'||!BOOT_ID.test(v.bootId)||v.bootId!==bootId
        ||typeof v.expiresAtMs!=='number'||!Number.isSafeInteger(v.expiresAtMs)
        ||v.expiresAtMs<nowMs||v.expiresAtMs>nowMs+RESTORE_CACHE_GUARD_TTL_MS+1000) return fail();
    return v as unknown as RestoreCacheSeedGuard;
}

export function readRestoreCacheSeedGuard(configuredDbRaw:string|undefined):RestoreCacheSeedGuard|null {
    // Refuse an unfinished legacy guard rather than treating a relocated
    // file as permission for ordinary FLUSHDB. Missing legacy and new
    // files preserve normal startup behavior.
    try {
        lstatSync(LEGACY_GUARD_PATH);
        return fail();
    } catch(e) {
        if(!(typeof e==='object'&&e!==null&&'code' in e&&e.code==='ENOENT')) return fail();
    }
    let fd:number;
    try {
        fd=openSync(RESTORE_CACHE_GUARD_PATH,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    } catch(e) {
        if(typeof e==='object'&&e!==null&&'code' in e&&e.code==='ENOENT') return null;
        return fail();
    }
    try {
        const stat=fstatSync(fd);
        if (!stat.isFile()||stat.uid!==0||(stat.mode&0o077)!==0||stat.nlink!==1||stat.size<1||stat.size>4096) return fail();
        const raw=readFileSync(fd,'utf8');
        if(Buffer.byteLength(raw,'utf8')!==stat.size)return fail();
        const bootId=readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim();
        return parseRestoreCacheSeedGuard(raw,configuredCacheDb(configuredDbRaw),Date.now(),bootId);
    } catch {return fail();}
    finally {closeSync(fd);}
}

export function seedAttestationKey(nonce:string):string {return 'rwx:restore-seed:'+nonce;}
export function restoreMappingKey(token:string):string {return 'rwx:restore:'+token;}

/** The ephemeral host-created nonce and both reserved DB markers must match.
 * No key mutation is made; selecting the reserved spare only reads a marker.
 */
export async function verifyRestoreCacheSeedGuard(guard:RestoreCacheSeedGuard,redis:SeedRedis):Promise<void> {
    try {
        await redis.select(guard.cacheDb);
        const attested=await redis.get(seedAttestationKey(guard.nonce));
        const active=await redis.get(restoreMappingKey(guard.operationToken));
        await redis.select(guard.spareDb);
        const retained=await redis.get(restoreMappingKey(guard.operationToken));
        await redis.select(guard.cacheDb);
        const mappingOk=guard.mode==='candidate' ? active==='candidate'&&retained==='original'
            : guard.mode==='original' ? active==='original'&&retained==='candidate'
            : active===null&&retained===null;
        if(attested!==guard.nonce||!mappingOk)return fail();
    } catch {return fail();}
}
