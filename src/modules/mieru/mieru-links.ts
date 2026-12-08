/**
 * mierus:// subscription links, matching samur005/3s-ui mieruLink
 * (util/genLink.go, GPL-3.0) byte for byte: the URL is what Go's
 * url.URL{Scheme: "mierus", User: url.UserPassword(name, password),
 * Host: HostForURI(server), RawQuery: q.Encode(), Fragment: remark}.String()
 * prints. That is the "mieru simple" form the official enfein/mieru client
 * parses with appctl.URLToClientProfile: the port and its transport live in
 * the query, not in the authority, and the profile name is required.
 * Combined Remnawave X work is AGPL-3.0-only.
 */

import { hostForUri } from '@modules/anytls/anytls-links';
import { isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';

import { mieruTransport } from './mieru-config';

export { hostForUri };

export interface IMieruTrafficPatternInput {
    seed: number;
    unlockAll?: boolean;
}

export interface IMieruLinkInput {
    name: string;
    password: string;
    server: string;
    port: number;
    transport?: string;
    /** Host remark; also the profile name ("mieru" when empty), like 3s-ui. */
    remark?: string;
    /** base64 protobuf TrafficPattern, as 3s-ui stores and links it. */
    trafficPattern?: string;
    /** Client-side MultiplexingLevel name, e.g. MULTIPLEXING_HIGH. */
    multiplexing?: string;
    /**
     * viewPosition of the panel host this link was built from (hosts.view_position).
     * null / undefined when the link comes from the raw-node fallback (no host).
     */
    viewPosition?: number | null;
}

type TGoEscapeMode = 'userPassword' | 'host' | 'queryComponent' | 'fragment';

/** Go net/url shouldEscape for the modes mieruLink uses. */
function goShouldEscape(code: number, mode: TGoEscapeMode): boolean {
    if (
        (code >= 0x61 && code <= 0x7a) ||
        (code >= 0x41 && code <= 0x5a) ||
        (code >= 0x30 && code <= 0x39)
    ) {
        return false;
    }
    const c = String.fromCharCode(code);
    if (mode === 'host') {
        if ('!$&\'()*+,;=:[]<>"'.includes(c)) {
            return false;
        }
    }
    if ('-_.~'.includes(c)) {
        return false;
    }
    if ('$&+,/:;=?@'.includes(c)) {
        switch (mode) {
            case 'userPassword':
                return c === '@' || c === '/' || c === '?' || c === ':';
            case 'queryComponent':
                return true;
            case 'fragment':
                return false;
            default:
                break;
        }
    }
    if (mode === 'fragment' && '!()*'.includes(c)) {
        return false;
    }
    return true;
}

/** Go net/url escape(): UTF-8 bytes, upper-case hex, '+' for space in queries. */
export function goEscape(value: string, mode: TGoEscapeMode): string {
    const bytes = Buffer.from(value, 'utf8');
    let out = '';
    for (const byte of bytes) {
        if (!goShouldEscape(byte, mode)) {
            out += String.fromCharCode(byte);
        } else if (byte === 0x20 && mode === 'queryComponent') {
            out += '+';
        } else {
            out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
        }
    }
    return out;
}

/** Go url.Values.Encode(): keys sorted, each pair QueryEscape'd. */
export function goEncodeQuery(values: Record<string, string>): string {
    return Object.keys(values)
        .sort()
        .map(
            (key) =>
                `${goEscape(key, 'queryComponent')}=${goEscape(values[key] ?? '', 'queryComponent')}`,
        )
        .join('&');
}

/**
 * Encode the implicit part of a mieru TrafficPattern (seed = field 1,
 * int32; unlockAll = field 2, bool) as protobuf, base64 like 3s-ui and
 * mieru's own ClientProfileToURL. mita gets the same values as JSON.
 */
export function encodeTrafficPattern(input: IMieruTrafficPatternInput): string {
    const bytes: number[] = [0x08, ...encodeVarint(BigInt.asUintN(64, BigInt(input.seed)))];
    if (input.unlockAll) {
        bytes.push(0x10, 0x01);
    }
    return Buffer.from(bytes).toString('base64');
}

function encodeVarint(value: bigint): number[] {
    const out: number[] = [];
    let rest = value;
    do {
        let byte = Number(rest & 0x7fn);
        rest >>= 7n;
        if (rest > 0n) {
            byte |= 0x80;
        }
        out.push(byte);
    } while (rest > 0n);
    return out;
}

/**
 * Render one mierus:// link, or '' when the name or password is missing
 * (3s-ui returns no link rather than one mieru refuses).
 */
export function renderMieruLink(input: IMieruLinkInput): string {
    if (!input.name || !input.password) {
        return '';
    }
    const remark = input.remark ?? '';
    const query: Record<string, string> = {
        profile: remark || 'mieru',
        port: String(Math.round(input.port)),
        protocol: mieruTransport(input.transport),
    };
    if (input.trafficPattern) {
        query['traffic-pattern'] = input.trafficPattern;
    }
    if (input.multiplexing) {
        query.multiplexing = input.multiplexing;
    }
    const userinfo = `${goEscape(input.name, 'userPassword')}:${goEscape(input.password, 'userPassword')}`;
    let href = `mierus://${userinfo}@${goEscape(hostForUri(input.server), 'host')}`;
    href += `?${goEncodeQuery(query)}`;
    if (remark) {
        href += `#${goEscape(remark, 'fragment')}`;
    }
    return href;
}

export function shouldUseMieruHost(address: string, port: number): boolean {
    const trimmed = address.trim();
    if (!trimmed) {
        return false;
    }
    if (isPrivateOrLocalPeerHost(trimmed)) {
        return false;
    }
    return !isPrivateOrLocalPeerHost(`${trimmed}:${port}`);
}

export function attachMieruToBase64Subscription(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const decoded = decodeBase64Subscription(body);
    const existing = decoded.split(/\r?\n/).filter((line) => line.length > 0);
    const merged = [...existing, ...clean.filter((link) => !existing.includes(link))];
    return Buffer.from(merged.join('\n'), 'utf8').toString('base64');
}

export function attachMieruToJsonConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (Array.isArray(parsed)) {
            return body;
        }
        const existing = asRecord(parsed.mieru);
        parsed.mieru = existing ? { ...existing, links: clean } : { links: clean };
        return JSON.stringify(parsed);
    } catch {
        return body;
    }
}

export function attachMieruToYamlConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const block = ['mieru:', '  links:']
        .concat(clean.map((link) => `    - ${JSON.stringify(link)}`))
        .join('\n');
    if (!body.trim()) {
        return `${block}\n`;
    }
    return body.endsWith('\n') ? `${body}${block}\n` : `${body}\n${block}\n`;
}

export function attachMieruToRenderedSubscription(
    templateType: string,
    body: string,
    links: string[],
): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    switch (templateType) {
        case 'XRAY_BASE64':
            return attachMieruToBase64Subscription(body, clean);
        case 'XRAY_JSON':
        case 'SINGBOX':
        case 'STASH':
            return attachMieruToJsonConfig(body, clean);
        case 'MIHOMO':
        case 'CLASH':
            return attachMieruToYamlConfig(body, clean);
        default:
            return body;
    }
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function decodeBase64Subscription(body: string): string {
    const compact = body.replace(/\s+/g, '');
    try {
        return Buffer.from(compact, 'base64').toString('utf8');
    } catch {
        return '';
    }
}
