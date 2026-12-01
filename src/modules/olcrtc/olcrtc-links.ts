/**
 * Pure olcRTC helpers for the panel: provider/transport rules, per-user keys,
 * the `olcrtc://` URI (ghostlane-project/olcrtc docs/uri.md, format v1), the
 * sub.md-style subscription document (docs/sub.md v1) and the subscription
 * remark. Kept free of Nest/Prisma so they are unit-tested directly.
 *
 * Combined Remnawave X work is AGPL-3.0-only.
 */
import { createHash, randomBytes } from 'node:crypto';

import {
    INodeOlcrtcSei,
    INodeOlcrtcVideo,
    INodeOlcrtcVp8,
    OLCRTC_PROVIDER_VALUES,
    OLCRTC_TRANSPORT_VALUES,
    TOlcrtcProvider,
    TOlcrtcTransport,
} from '@common/axios/olcrtc-node.contract';

export const OLCRTC_DEFAULT_REMARK = 'olcRTC';
export const OLCRTC_DEFAULT_STATS_PORT = 18970;

/**
 * Provider × transport pairs that pass upstream's E2E matrix (olcrtc v0.15.1
 * docs/settings.md); the first entry is the provider default. Same table as
 * node-X OLCRTC_PROVIDER_TRANSPORTS.
 */
export const OLCRTC_PROVIDER_TRANSPORTS: Record<TOlcrtcProvider, readonly TOlcrtcTransport[]> = {
    jitsi: ['datachannel', 'vp8channel', 'seichannel', 'videochannel'],
    telemost: ['vp8channel', 'videochannel'],
    wbstream: ['vp8channel', 'seichannel', 'videochannel', 'datachannel'],
    salutejazz: ['datachannel'],
    vkcalls: ['vp8channel'],
    mtslink: ['vp8channel'],
    max: ['datachannel'],
};

/** Providers whose rooms a node can create by itself. */
export const OLCRTC_GENERATABLE_PROVIDERS: readonly TOlcrtcProvider[] = [
    'jitsi',
    'salutejazz',
    'vkcalls',
];

export interface IOlcrtcTransportOptions {
    vp8?: INodeOlcrtcVp8;
    sei?: INodeOlcrtcSei;
    video?: INodeOlcrtcVideo;
}

export function isOlcrtcProvider(value: unknown): value is TOlcrtcProvider {
    return (
        typeof value === 'string' && (OLCRTC_PROVIDER_VALUES as readonly string[]).includes(value)
    );
}

export function isOlcrtcTransport(value: unknown): value is TOlcrtcTransport {
    return (
        typeof value === 'string' && (OLCRTC_TRANSPORT_VALUES as readonly string[]).includes(value)
    );
}

/** A fresh per-user key: 32 random bytes as 64 lowercase hex chars. */
export function generateOlcrtcKey(): string {
    return randomBytes(32).toString('hex');
}

/** olcRTC key id as upstream reports it in /stats: hex(sha256(raw key))[:16]. */
export function olcrtcKeyId(key: string): string {
    return createHash('sha256').update(Buffer.from(key, 'hex')).digest('hex').slice(0, 16);
}

export function isValidOlcrtcKey(key: string): boolean {
    return /^[0-9a-f]{64}$/.test(key);
}

/** Effective transport for a server: explicit, else settings default if valid, else provider default. */
export function resolveOlcrtcTransport(
    provider: TOlcrtcProvider,
    transport: string | null | undefined,
    fallback?: string | null,
): { transport: TOlcrtcTransport | null; error: string | null } {
    const allowed = OLCRTC_PROVIDER_TRANSPORTS[provider];
    const explicit = (transport ?? '').trim();
    if (explicit) {
        if (!isOlcrtcTransport(explicit) || !allowed.includes(explicit)) {
            return {
                transport: null,
                error: `transport "${explicit}" is not supported by ${provider} (use: ${allowed.join(', ')})`,
            };
        }
        return { transport: explicit, error: null };
    }
    const def = (fallback ?? '').trim();
    if (isOlcrtcTransport(def) && allowed.includes(def)) {
        return { transport: def, error: null };
    }
    return { transport: allowed[0], error: null };
}

/** Light validation of a server config before it is saved. */
export function validateOlcrtcServer(input: {
    provider: TOlcrtcProvider;
    transport: TOlcrtcTransport;
    roomId: string;
    autoGenerateRoom: boolean;
    authToken: string;
    statsPort: number;
    maxSessionDuration: string;
    /** A transient VK organizer token came with the request (room is created right away). */
    hasOrganizerToken?: boolean;
}): string | null {
    const { provider, transport, roomId } = input;
    if (roomId) {
        const roomError = validateOlcrtcRoomId(provider, roomId);
        if (roomError) {
            return roomError;
        }
    } else if (provider === 'vkcalls') {
        if (!input.hasOrganizerToken) {
            return 'vkcalls: set the room link (https://vk.com/call/join/...) or pass a VK organizer token to create one';
        }
    } else if (!(input.autoGenerateRoom && OLCRTC_GENERATABLE_PROVIDERS.includes(provider))) {
        return OLCRTC_GENERATABLE_PROVIDERS.includes(provider)
            ? 'room id is empty: set one or enable room auto-generation'
            : `${provider} rooms cannot be generated automatically: create a room in the service and set its id`;
    }
    if (provider === 'wbstream' && transport === 'datachannel' && !input.authToken) {
        return 'wbstream + datachannel needs an account token with publish rights (authToken)';
    }
    if (provider === 'max' && !input.authToken) {
        return 'max needs authToken (calls session key)';
    }
    if (!Number.isInteger(input.statsPort) || input.statsPort < 1 || input.statsPort > 65535) {
        return 'stats port must be 1..65535';
    }
    if (
        input.maxSessionDuration &&
        !/^\d+(ms|s|m|h)(\d+(ms|s|m|h))*$/.test(input.maxSessionDuration)
    ) {
        return 'max session duration must look like 30m, 6h or 1h30m';
    }
    if (input.maxSessionDuration && /^0+(ms|s|m|h)$/.test(input.maxSessionDuration)) {
        return 'max session duration must be positive';
    }
    return null;
}

/** Room id shape per provider (same checks as node-X validateOlcrtcRoomId). */
export function validateOlcrtcRoomId(provider: TOlcrtcProvider, roomId: string): string | null {
    if (!roomId || /\s/.test(roomId)) {
        return 'room id is empty or has whitespace';
    }
    if (/[#$@?<>]/.test(roomId.replace(/^https:\/\//, ''))) {
        return 'room id must not contain olcrtc:// URI separators (? < > @ # $)';
    }
    if (provider === 'salutejazz' && !/^[^:\s]+:[^:\s]+$/.test(roomId)) {
        return 'salutejazz room id must be "<code>:<password>"';
    }
    if (
        provider === 'vkcalls' &&
        !/^https:\/\/vk\.(?:com|ru)\/call\/join\/[A-Za-z0-9_-]+$/.test(roomId)
    ) {
        return 'vkcalls room id must be https://vk.com/call/join/<id> (or vk.ru)';
    }
    if (
        provider === 'jitsi' &&
        !/^(?:https:\/\/)?[A-Za-z0-9.-]+(?::\d+)?\/[^/?#\s]+$/.test(roomId)
    ) {
        return 'jitsi room id must be https://<host>/<room>';
    }
    return null;
}

const posInt = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;

function compact<T extends object>(obj: T): T | undefined {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) out[k] = v;
    }
    return Object.keys(out).length > 0 ? (out as T) : undefined;
}

/** Keep only well-formed tuning fields from the JSON column. */
export function sanitizeOlcrtcTransportOptions(input: unknown): IOlcrtcTransportOptions {
    const raw = (input && typeof input === 'object' ? input : {}) as Record<
        string,
        Record<string, unknown> | undefined
    >;
    const vp8 = raw.vp8 && typeof raw.vp8 === 'object' ? raw.vp8 : {};
    const sei = raw.sei && typeof raw.sei === 'object' ? raw.sei : {};
    const video = raw.video && typeof raw.video === 'object' ? raw.video : {};
    const out: IOlcrtcTransportOptions = {};
    const v = compact<INodeOlcrtcVp8>({ fps: posInt(vp8.fps), batchSize: posInt(vp8.batchSize) });
    if (v) out.vp8 = v;
    const s = compact<INodeOlcrtcSei>({
        fps: posInt(sei.fps),
        batchSize: posInt(sei.batchSize),
        fragmentSize: posInt(sei.fragmentSize),
        ackTimeoutMs: posInt(sei.ackTimeoutMs),
    });
    if (s) out.sei = s;
    const vid = compact<INodeOlcrtcVideo>({
        width: posInt(video.width),
        height: posInt(video.height),
        fps: posInt(video.fps),
        codec: video.codec === 'qrcode' || video.codec === 'tile' ? video.codec : undefined,
        qrSize: posInt(video.qrSize),
        qrRecovery: ['low', 'medium', 'high', 'highest'].includes(video.qrRecovery as string)
            ? (video.qrRecovery as INodeOlcrtcVideo['qrRecovery'])
            : undefined,
        tileModule: posInt(video.tileModule),
        tileRs: posInt(video.tileRs),
    });
    if (vid) out.video = vid;
    return out;
}

/**
 * The `<key=value&...>` URI payload for a transport (docs/uri.md). Only the
 * keys the operator set are emitted; no block when everything is default.
 * video-bitrate / video-hw are never emitted (upstream migration note).
 */
export function olcrtcTransportParams(
    transport: TOlcrtcTransport,
    options: IOlcrtcTransportOptions,
): string {
    const pairs: [string, string | number | undefined][] = [];
    if (transport === 'vp8channel') {
        pairs.push(['vp8-fps', options.vp8?.fps], ['vp8-batch', options.vp8?.batchSize]);
    } else if (transport === 'seichannel') {
        pairs.push(
            ['fps', options.sei?.fps],
            ['batch', options.sei?.batchSize],
            ['frag', options.sei?.fragmentSize],
            ['ack-ms', options.sei?.ackTimeoutMs],
        );
    } else if (transport === 'videochannel') {
        const v = options.video;
        pairs.push(
            ['video-w', v?.width],
            ['video-h', v?.height],
            ['video-fps', v?.fps],
            ['video-codec', v?.codec],
            ['video-qr-size', v?.qrSize],
            ['video-qr-recovery', v?.qrRecovery],
            ['video-tile-module', v?.tileModule],
            ['video-tile-rs', v?.tileRs],
        );
    }
    const present = pairs.filter(([, value]) => value !== undefined && value !== '');
    if (present.length === 0) {
        return '';
    }
    return `<${present.map(([k, value]) => `${k}=${value}`).join('&')}>`;
}

/** MIMO (the comment after `$`): one line, no URI separators that could confuse a parser. */
export function sanitizeOlcrtcRemark(remark: string): string {
    return remark
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * olcrtc://<Provider>?<Transport>[<params>]@<RoomID>#<EncryptionKey>$<MIMO>
 * (docs/uri.md, URI format v1).
 */
export function buildOlcrtcUri(input: {
    provider: TOlcrtcProvider;
    transport: TOlcrtcTransport;
    options?: IOlcrtcTransportOptions;
    roomId: string;
    key: string;
    remark: string;
}): string {
    const params = olcrtcTransportParams(input.transport, input.options ?? {});
    return `olcrtc://${input.provider}?${input.transport}${params}@${input.roomId}#${input.key}$${sanitizeOlcrtcRemark(input.remark)}`;
}

/** Parse an olcrtc:// URI back (tests and admin tooling). */
export function parseOlcrtcUri(uri: string): {
    provider: string;
    transport: string;
    params: Record<string, string>;
    roomId: string;
    key: string;
    remark: string;
} | null {
    const m = /^olcrtc:\/\/([^?]+)\?([a-z0-9]+)(?:<([^>]*)>)?@([^#]+)#([0-9a-fA-F]+)\$(.*)$/.exec(
        uri,
    );
    if (!m) {
        return null;
    }
    const params: Record<string, string> = {};
    for (const pair of (m[3] ?? '').split('&').filter(Boolean)) {
        const [k, ...rest] = pair.split('=');
        params[k] = rest.join('=');
    }
    return { provider: m[1], transport: m[2], params, roomId: m[4], key: m[5], remark: m[6] };
}

/**
 * Host remark as-is (trimmed), else node name, else settings remark, else
 * "olcRTC". Never prefixed with "olcRTC " and never suffixed with " · host"
 * (same rule as awgSubscriptionRemark).
 */
export function olcrtcSubscriptionRemark(input: {
    hostRemark?: string | null;
    nodeName?: string | null;
    settingsRemark?: string | null;
}): string {
    const host = (input.hostRemark ?? '').trim();
    if (host) {
        return host;
    }
    const node = (input.nodeName ?? '').trim();
    if (node) {
        return node;
    }
    const settings = (input.settingsRemark ?? '').trim();
    return settings || OLCRTC_DEFAULT_REMARK;
}

export interface IOlcrtcSubEntry {
    uri: string;
    name: string;
    ip?: string;
}

/** Human-readable bytes in sub.md units (kb, mb, gb, tb). */
export function olcrtcHumanBytes(bytes: number): string {
    const units = ['b', 'kb', 'mb', 'gb', 'tb'];
    let value = Math.max(0, bytes);
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    const text = unit === 0 ? String(Math.round(value)) : value.toFixed(2).replace(/\.?0+$/, '');
    return `${text}${units[unit]}`;
}

/** Plain-text subscription in olcrtc docs/sub.md v1 format. */
export function buildOlcrtcSubDocument(input: {
    name: string;
    entries: IOlcrtcSubEntry[];
    refresh?: string;
    usedBytes?: number;
    limitBytes?: number;
    now?: Date;
}): string {
    const lines: string[] = [
        `#name: ${sanitizeOlcrtcRemark(input.name) || OLCRTC_DEFAULT_REMARK}`,
        `#update: ${Math.floor((input.now ?? new Date()).getTime() / 1000)}`,
        `#refresh: ${input.refresh ?? '1h'}`,
    ];
    if (input.usedBytes !== undefined) {
        const limit =
            input.limitBytes && input.limitBytes > 0 ? olcrtcHumanBytes(input.limitBytes) : '∞';
        lines.push(`#used: ${olcrtcHumanBytes(input.usedBytes)}/${limit}`);
        if (input.limitBytes && input.limitBytes > 0) {
            lines.push(
                `#available: ${olcrtcHumanBytes(Math.max(0, input.limitBytes - input.usedBytes))}`,
            );
        }
    }
    for (const entry of input.entries) {
        lines.push('', entry.uri, `##name: ${sanitizeOlcrtcRemark(entry.name)}`);
        if (entry.ip) {
            lines.push(`##ip: ${entry.ip}`);
        }
    }
    return `${lines.join('\n')}\n`;
}

/**
 * Append olcrtc:// lines to an XRAY_BASE64 subscription (the only format that
 * can carry them). Previous olcrtc:// lines are dropped first, so a re-render
 * never duplicates them. Other formats are returned unchanged.
 */
export function attachOlcrtcToRenderedSubscription(
    responseType: string,
    body: string,
    links: string[],
): string {
    const clean = links.map((item) => item.trim()).filter(Boolean);
    if (clean.length === 0 || responseType !== 'XRAY_BASE64') {
        return body;
    }
    const trimmed = body.trim();
    let decoded = trimmed;
    if (trimmed && /^[A-Za-z0-9+/=\r\n]+$/.test(trimmed)) {
        const asBuf = Buffer.from(trimmed, 'base64');
        if (asBuf.toString('base64').replace(/=+$/, '') === trimmed.replace(/[\r\n]|=+$/g, '')) {
            decoded = asBuf.toString('utf8');
        }
    }
    const lines = decoded
        .split(/\r?\n/)
        .filter((line) => line.length > 0 && !line.startsWith('olcrtc://'));
    lines.push(...clean);
    return Buffer.from(lines.join('\n')).toString('base64');
}
