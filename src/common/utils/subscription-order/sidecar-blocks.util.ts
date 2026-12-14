import { IOrderedSubscriptionEntry } from './subscription-order.util';

export type TSidecarProtocol = 'qwdtt' | 'awg' | 'olcrtc' | 'anytls' | 'mieru' | 'naive';

export type TSidecarAttach = (responseType: string, body: string, links: string[]) => string;

/** Sidecar links of one protocol, each with the viewPosition of its panel host. */
export interface ISidecarSubscriptionBlock {
    protocol: TSidecarProtocol;
    entries: IOrderedSubscriptionEntry[];
    attach: TSidecarAttach;
}

const SIDECAR_KEYS: readonly string[] = ['qwdtt', 'awg', 'olcrtc', 'anytls', 'mieru', 'naive'];

function blockPosition(block: ISidecarSubscriptionBlock): number | null {
    const positions = block.entries
        .map((entry) => entry.viewPosition)
        .filter((value): value is number => value !== null);
    return positions.length > 0 ? Math.min(...positions) : null;
}

function sortEntries(entries: IOrderedSubscriptionEntry[]): IOrderedSubscriptionEntry[] {
    return entries
        .map((entry, index) => ({ entry, index }))
        .sort((a, b) => {
            const pa = a.entry.viewPosition;
            const pb = b.entry.viewPosition;
            if (pa === null && pb === null) return a.index - b.index;
            if (pa === null) return 1;
            if (pb === null) return -1;
            return pa - pb || a.index - b.index;
        })
        .map(({ entry }) => entry);
}

/**
 * Orders sidecar protocol blocks by the lowest viewPosition of their hosts
 * (stable; blocks without a panel host go last). Links inside a block are
 * ordered by viewPosition too.
 */
export function sortSidecarBlocksByViewPosition(
    blocks: ISidecarSubscriptionBlock[],
): ISidecarSubscriptionBlock[] {
    return blocks
        .map((block, index) => ({
            block: { ...block, entries: sortEntries(block.entries) },
            index,
            position: blockPosition(block),
        }))
        .sort((a, b) => {
            if (a.position === null && b.position === null) return a.index - b.index;
            if (a.position === null) return 1;
            if (b.position === null) return -1;
            return a.position - b.position || a.index - b.index;
        })
        .map(({ block }) => block);
}

function sidecarPositionsOf(
    blocks: ISidecarSubscriptionBlock[],
    present: (protocol: string) => boolean,
): number[] {
    return blocks
        .filter((block) => block.entries.length > 0 && present(block.protocol))
        .map(blockPosition)
        .filter((value): value is number => value !== null);
}

/**
 * True when every sidecar host with a panel position comes before every Xray host.
 */
function sidecarsAllBeforeXray(sidecarPositions: number[], xrayViewPositions: number[]): boolean {
    return (
        sidecarPositions.length > 0 &&
        xrayViewPositions.length > 0 &&
        Math.max(...sidecarPositions) < Math.min(...xrayViewPositions)
    );
}

/**
 * sing-box JSON: sidecar links live in separate top-level keys (qwdtt, awg,
 * anytls ...). A top-level key cannot sit between two items of `outbounds`, so
 * when every sidecar host comes before every Xray host in the panel order the
 * sidecar keys are moved in front of `outbounds`; otherwise they stay at the
 * end (previous behaviour). Sidecar keys are ordered among themselves by
 * viewPosition. Bodies that are not a JSON object are returned unchanged.
 */
export function placeSidecarBlocksInSingboxJson(
    body: string,
    blocks: ISidecarSubscriptionBlock[],
    xrayViewPositions: number[],
): string {
    let parsed: unknown;
    try {
        parsed = JSON.parse(body);
    } catch {
        return body;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return body;
    }
    const config = parsed as Record<string, unknown>;
    const presentKeys = SIDECAR_KEYS.filter((key) => key in config);
    if (presentKeys.length === 0) {
        return body;
    }
    const sorted = sortSidecarBlocksByViewPosition(blocks)
        .map((block) => block.protocol as string)
        .filter((protocol) => presentKeys.includes(protocol));
    const orderedSidecarKeys = [...sorted, ...presentKeys.filter((key) => !sorted.includes(key))];
    const putBefore =
        'outbounds' in config &&
        sidecarsAllBeforeXray(
            sidecarPositionsOf(blocks, (protocol) => presentKeys.includes(protocol)),
            xrayViewPositions,
        );

    const result: Record<string, unknown> = {};
    const sidecarSet = new Set(orderedSidecarKeys);
    for (const [key, value] of Object.entries(config)) {
        if (putBefore && key === 'outbounds') {
            for (const sidecarKey of orderedSidecarKeys) {
                result[sidecarKey] = config[sidecarKey];
            }
        }
        if (!sidecarSet.has(key)) {
            result[key] = value;
        }
    }
    if (!putBefore) {
        for (const sidecarKey of orderedSidecarKeys) {
            result[sidecarKey] = config[sidecarKey];
        }
    }
    return JSON.stringify(result);
}

interface IYamlSegment {
    key: string | null;
    lines: string[];
}

const TOP_LEVEL_KEY = /^([^\s#:'"][^:]*):(\s|$)/;

/**
 * Splits a YAML document into top-level segments (lists of lines, without the
 * line breaks). A segment starts at a column-0 key and includes the comment
 * lines directly above it.
 */
function splitYamlTopLevel(body: string): IYamlSegment[] {
    const lines = body.split('\n');
    const segments: IYamlSegment[] = [];
    let current: IYamlSegment = { key: null, lines: [] };
    let pendingComments: string[] = [];
    for (const line of lines) {
        const match = TOP_LEVEL_KEY.exec(line);
        if (match) {
            segments.push(current);
            current = { key: match[1].trim(), lines: [...pendingComments, line] };
            pendingComments = [];
            continue;
        }
        if (line.startsWith('#')) {
            pendingComments.push(line);
            continue;
        }
        current.lines.push(...pendingComments, line);
        pendingComments = [];
    }
    current.lines.push(...pendingComments);
    segments.push(current);
    return segments;
}

/**
 * mihomo / clash / stash YAML: same rule as placeSidecarBlocksInSingboxJson,
 * but done as a text move so comments and formatting are preserved.
 */
export function placeSidecarBlocksInYaml(
    body: string,
    blocks: ISidecarSubscriptionBlock[],
    xrayViewPositions: number[],
): string {
    const segments = splitYamlTopLevel(body);
    const sidecarSegments = segments.filter(
        (segment) => segment.key !== null && SIDECAR_KEYS.includes(segment.key),
    );
    if (sidecarSegments.length === 0) {
        return body;
    }
    const presentKeys = sidecarSegments.map((segment) => segment.key as string);
    const sorted = sortSidecarBlocksByViewPosition(blocks)
        .map((block) => block.protocol as string)
        .filter((protocol) => presentKeys.includes(protocol));
    const orderedKeys = [...sorted, ...presentKeys.filter((key) => !sorted.includes(key))];
    const orderedSidecar = orderedKeys.flatMap((key) =>
        sidecarSegments.filter((segment) => segment.key === key),
    );
    const rest = segments.filter((segment) => !sidecarSegments.includes(segment));

    const anchorIndex = rest.findIndex((segment) => segment.key === 'proxies');
    const putBefore =
        anchorIndex >= 0 &&
        sidecarsAllBeforeXray(
            sidecarPositionsOf(blocks, (protocol) => presentKeys.includes(protocol)),
            xrayViewPositions,
        );

    const out = [...rest];
    if (putBefore) {
        out.splice(anchorIndex, 0, ...orderedSidecar);
    } else {
        out.push(...orderedSidecar);
    }
    return out.flatMap((segment) => segment.lines).join('\n');
}

export function placeSidecarBlocksInStructuredSubscription(
    responseType: string,
    body: string,
    blocks: ISidecarSubscriptionBlock[],
    xrayViewPositions: number[],
): string {
    if (responseType === 'SINGBOX') {
        return placeSidecarBlocksInSingboxJson(body, blocks, xrayViewPositions);
    }
    if (responseType === 'MIHOMO' || responseType === 'CLASH' || responseType === 'STASH') {
        return placeSidecarBlocksInYaml(body, blocks, xrayViewPositions);
    }
    return body;
}
