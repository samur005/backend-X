/**
 * Per-user AnyTLS / naive / mieru traffic accounting, the same rules as
 * qWDTT, AWG and olcRTC: node-X reports cumulative per-user counters, the
 * panel keeps the last value per (protocol, user, node) and charges only the
 * difference. First sighting counts nothing (only the baseline is stored), a
 * counter that went down means the node restarted and counts from zero.
 *
 * Combined Remnawave X work is AGPL-3.0-only.
 */

import { createHash } from 'node:crypto';

import { qwdttCounterDelta } from '../qwdtt/qwdtt-traffic';

export const SIDECAR_TRAFFIC_PROTOCOLS = ['anytls', 'naive', 'mieru'] as const;
export type TSidecarTrafficProtocol = (typeof SIDECAR_TRAFFIC_PROTOCOLS)[number];

export interface ISidecarTrafficEntry {
    name: string;
    upBytes: number;
    downBytes: number;
}

export interface ISidecarTrafficBaseline {
    userId: bigint;
    lastUpBytes: bigint | null;
    lastDownBytes: bigint | null;
}

export interface ISidecarTrafficPlanItem {
    userId: bigint;
    /** Bytes to charge now (up + down). */
    total: bigint;
    addUp: bigint;
    addDown: bigint;
    curUp: bigint;
    curDown: bigint;
    /** Whether the baseline row has to be written (new, moved or charged). */
    writeBaseline: boolean;
}

export function toCounter(value: number): bigint {
    return Number.isFinite(value) && value > 0 ? BigInt(Math.floor(value)) : 0n;
}

export function sidecarCounterDelta(
    prev: ISidecarTrafficBaseline | null | undefined,
    cur: { up: bigint; down: bigint },
): { up: bigint; down: bigint; total: bigint } {
    if (!prev || prev.lastUpBytes === null || prev.lastDownBytes === null) {
        return { up: 0n, down: 0n, total: 0n };
    }
    const up = qwdttCounterDelta({ up: prev.lastUpBytes, down: 0n }, { up: cur.up, down: 0n });
    const down = qwdttCounterDelta(
        { up: 0n, down: prev.lastDownBytes },
        { up: 0n, down: cur.down },
    );
    return { up, down, total: up + down };
}

/**
 * Turn one node's report into charges. Entries whose name is not a panel
 * user of that protocol are ignored; a user reported twice keeps the first
 * entry.
 */
export function planSidecarTraffic(input: {
    entries: ISidecarTrafficEntry[];
    userIdByName: ReadonlyMap<string, bigint>;
    baselines: readonly ISidecarTrafficBaseline[];
}): ISidecarTrafficPlanItem[] {
    const byUser = new Map(input.baselines.map((row) => [row.userId.toString(), row]));
    const seen = new Set<string>();
    const out: ISidecarTrafficPlanItem[] = [];
    for (const entry of input.entries) {
        const userId = input.userIdByName.get(entry.name);
        if (userId === undefined || seen.has(userId.toString())) {
            continue;
        }
        seen.add(userId.toString());
        const prev = byUser.get(userId.toString());
        const curUp = toCounter(entry.upBytes);
        const curDown = toCounter(entry.downBytes);
        const delta = sidecarCounterDelta(prev, { up: curUp, down: curDown });
        const writeBaseline =
            !prev ||
            prev.lastUpBytes !== curUp ||
            prev.lastDownBytes !== curDown ||
            delta.total > 0n;
        if (!writeBaseline) {
            continue;
        }
        out.push({
            userId,
            total: delta.total,
            addUp: delta.up,
            addDown: delta.down,
            curUp,
            curDown,
            writeBaseline,
        });
    }
    return out;
}

/** Stable fingerprint of a node payload, so the cron only re-syncs on change. */
export function sidecarPayloadFingerprint(payload: unknown): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
