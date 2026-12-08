/**
 * One emitted subscription entry (an Xray share link or a sidecar link) with the
 * viewPosition of the panel host it came from.
 *
 * viewPosition === null means the entry has no panel host (a sidecar "raw node"
 * fallback link). Such entries keep the old behaviour and stay at the end.
 */
export interface IOrderedSubscriptionEntry {
    link: string;
    viewPosition: number | null;
}

/**
 * Merges sidecar entries into the list of Xray entries.
 *
 * The relative order of the base (Xray) entries is preserved exactly as the
 * generator emitted it (so randomizeHosts / shuffleHost keep working). A sidecar
 * entry is placed right before the first base entry whose viewPosition is
 * greater than its own, i.e. when the base list follows viewPosition the result
 * is one list sorted by viewPosition. Sidecar entries that share a viewPosition
 * keep their input order (several links of one naive host stay together).
 * Sidecar entries without a host (viewPosition === null) are appended at the end.
 */
export function mergeSubscriptionEntriesByViewPosition(
    base: IOrderedSubscriptionEntry[],
    sidecar: IOrderedSubscriptionEntry[],
): IOrderedSubscriptionEntry[] {
    const positioned = sidecar
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => entry.viewPosition !== null && entry.link.trim().length > 0)
        .sort((a, b) => {
            const diff = (a.entry.viewPosition as number) - (b.entry.viewPosition as number);
            return diff !== 0 ? diff : a.index - b.index;
        })
        .map(({ entry }) => entry);
    const unpositioned = sidecar.filter(
        (entry) => entry.viewPosition === null && entry.link.trim().length > 0,
    );

    const out: IOrderedSubscriptionEntry[] = [];
    let j = 0;
    for (const item of base) {
        const itemPosition = item.viewPosition;
        while (
            j < positioned.length &&
            itemPosition !== null &&
            (positioned[j].viewPosition as number) < itemPosition
        ) {
            out.push(positioned[j++]);
        }
        out.push(item);
    }
    while (j < positioned.length) {
        out.push(positioned[j++]);
    }
    out.push(...unpositioned);
    return out;
}

/** Decodes an XRAY_BASE64 body into its lines (empty lines dropped). */
export function decodeBase64SubscriptionLines(body: string): string[] {
    const trimmed = body.trim();
    if (!trimmed) {
        return [];
    }
    return Buffer.from(trimmed, 'base64')
        .toString('utf8')
        .split(/\r?\n/)
        .filter((line) => line.length > 0);
}

export function encodeBase64SubscriptionLines(lines: string[]): string {
    return Buffer.from(lines.join('\n'), 'utf8').toString('base64');
}
