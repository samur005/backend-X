/**
 * qWDTT nodes report cumulative per-password counters (passwords.json on each
 * node). The panel must diff each node's counter against that same node's
 * previous value; diffing against a shared per-user value lets nodes
 * overwrite each other and re-adds the whole counter on every poll.
 */
export interface IQwdttCounter {
    up: bigint;
    down: bigint;
}

/**
 * Returns the bytes to add for one (user, node) pair.
 * - no previous value: first sighting (new node, new user or first run after
 *   the upgrade) - only remember it, count nothing, so existing cumulative
 *   counters are never added again;
 * - counter went down: the node counter was reset, count it from zero.
 */
export function qwdttCounterDelta(prev: IQwdttCounter | undefined, cur: IQwdttCounter): bigint {
    if (!prev) {
        return 0n;
    }
    const up = cur.up >= prev.up ? cur.up - prev.up : cur.up;
    const down = cur.down >= prev.down ? cur.down - prev.down : cur.down;
    return up + down;
}
