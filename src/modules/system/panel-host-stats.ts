import { readFile, statfs } from 'node:fs/promises';
import { cpus, release, type } from 'node:os';

const HOST_OS_RELEASE = '/run/remnawave-host/os-release';
const TTL_MS = 30_000;

export interface PanelHostStats {
    label?: string;
    os: string;
    cpuModel?: string;
    cpuSpeedMHz?: number;
    ram: { total: number; used: number } | null;
    disk: { total: number; used: number } | null;
    swap: { total: number; free: number } | null;
}

function parseMeminfoBytes(
    meminfo: string,
    field: 'SwapTotal' | 'SwapFree' | 'MemTotal' | 'MemAvailable',
): number | undefined {
    const kib = meminfo.match(new RegExp(`^${field}:[ \t]+(\\d+)[ \t]+kB[ \t]*$`, 'm'))?.[1];
    if (kib === undefined) return undefined;
    const bytes = Number(kib) * 1024;
    return Number.isSafeInteger(bytes) ? bytes : undefined;
}

export function parseSwap(meminfo: string): PanelHostStats['swap'] {
    const total = parseMeminfoBytes(meminfo, 'SwapTotal');
    const free = parseMeminfoBytes(meminfo, 'SwapFree');
    return total !== undefined && free !== undefined && free <= total ? { total, free } : null;
}

export function parseRam(meminfo: string): PanelHostStats['ram'] {
    const total = parseMeminfoBytes(meminfo, 'MemTotal');
    const available = parseMeminfoBytes(meminfo, 'MemAvailable');
    return total && available !== undefined && available <= total
        ? { total, used: total - available }
        : null;
}

export function parseOsName(osRelease: string): string | undefined {
    const raw = osRelease.match(/^PRETTY_NAME=([^\r\n]+)$/m)?.[1].trim();
    if (!raw) return undefined;
    const value = raw.replace(/^(?:"(.*)"|'(.*)')$/, '$1$2');
    return value.trim().slice(0, 100) || undefined;
}

export function averageCpuSpeedMHz(cores: readonly { speed: number }[]): number | undefined {
    const speeds = cores
        .map(({ speed }) => speed)
        .filter((speed) => Number.isFinite(speed) && speed > 0);
    return speeds.length
        ? Math.round(speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length)
        : undefined;
}

async function collectPanelHostStats(): Promise<PanelHostStats> {
    const [filesystem, meminfo, osRelease] = await Promise.all([
        statfs('/').catch(() => undefined),
        readFile('/proc/meminfo', 'utf8').catch(() => ''),
        readFile(HOST_OS_RELEASE, 'utf8').catch(() => ''),
    ]);

    const cores = cpus();
    return {
        label: process.env.RWX_PANEL_SERVER_LABEL?.trim().slice(0, 80) || undefined,
        cpuModel: cores[0]?.model.trim().slice(0, 100) || undefined,
        cpuSpeedMHz: averageCpuSpeedMHz(cores),
        ram: parseRam(meminfo),
        os: parseOsName(osRelease) ?? `${type()} ${release()}`,
        disk: filesystem
            ? {
                  total: filesystem.bsize * filesystem.blocks,
                  used: filesystem.bsize * (filesystem.blocks - filesystem.bfree),
              }
            : null,
        swap: parseSwap(meminfo),
    };
}

let cached: { expiresAt: number; value: Promise<PanelHostStats> } | undefined;

export function getPanelHostStats(): Promise<PanelHostStats> {
    const now = Date.now();
    if (!cached || cached.expiresAt <= now) {
        cached = { expiresAt: now + TTL_MS, value: collectPanelHostStats() };
    }
    return cached.value;
}
