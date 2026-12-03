/**
 * TrustTunnel client links. Combined Remnawave X work is AGPL-3.0-only.
 *
 * Two formats:
 * - trusttunnel://user:pass@host:port?sni=...&insecure=1&quic=1#remark is the
 *   share link AntiBS2client parses (LinkParser.parseTrustTunnel) and maps to
 *   a mihomo `trusttunnel` outbound. Userinfo is percent-decoded and split at
 *   the first ':', so the user name has no ':'. Spaces are %20, never '+'.
 * - tt://?<base64url TLV> is the official TrustTunnel deep link
 *   (TrustTunnel/TrustTunnel DEEP_LINK.md, version 2), imported by the
 *   official apps and trusttunnel_client.
 * Subscriptions carry only trusttunnel:// lines; tt:// goes to the public
 * JSON document and the user-link API.
 */

import { hostForUri } from '@modules/anytls/anytls-links';
import { isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';

export { hostForUri };

export type TTrustTunnelLinkProtocol = 'http2' | 'http3';

export interface ITrustTunnelLinkInput {
    name: string;
    password: string;
    server: string;
    port: number;
    /** TLS server name: the endpoint's hosts.toml hostname. */
    sni: string;
    protocol: TTrustTunnelLinkProtocol;
    insecure?: boolean;
    remark?: string;
    /** Deep link has_ipv6 (tag 0x04). Default true. */
    hasIpv6?: boolean;
}

/** encodeURIComponent plus the RFC 3986 sub-delims it leaves alone. */
export function pctEncode(value: string): string {
    return encodeURIComponent(value).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
}

/** Render one trusttunnel:// link, or '' when the credentials are unusable. */
export function renderTrustTunnelLink(input: ITrustTunnelLinkInput): string {
    if (!input.name || !input.password || input.name.includes(':')) {
        return '';
    }
    const query: string[] = [];
    if (input.sni) {
        query.push(`sni=${pctEncode(input.sni)}`);
    }
    if (input.insecure) {
        query.push('insecure=1');
    }
    if (input.protocol === 'http3') {
        query.push('quic=1');
    }
    let href = `trusttunnel://${pctEncode(input.name)}:${pctEncode(input.password)}@${hostForUri(input.server)}:${Math.round(input.port)}`;
    if (query.length > 0) {
        href += `?${query.join('&')}`;
    }
    if (input.remark) {
        href += `#${pctEncode(input.remark)}`;
    }
    return href;
}

/** RFC 9000 §16 variable-length integer, as DEEP_LINK.md requires. */
export function encodeTlsVarint(value: number): Buffer {
    if (!Number.isInteger(value) || value < 0) {
        throw new Error(`varint out of range: ${value}`);
    }
    if (value <= 0x3f) {
        return Buffer.from([value]);
    }
    if (value <= 0x3fff) {
        return Buffer.from([0x40 | (value >> 8), value & 0xff]);
    }
    if (value <= 0x3fffffff) {
        const buf = Buffer.alloc(4);
        buf.writeUInt32BE(value);
        buf[0] = (buf[0] ?? 0) | 0x80;
        return buf;
    }
    throw new Error(`varint too large for a deep link field: ${value}`);
}

function tlv(tag: number, value: Buffer): Buffer {
    return Buffer.concat([encodeTlsVarint(tag), encodeTlsVarint(value.length), value]);
}

const TAG = {
    VERSION: 0x00,
    HOSTNAME: 0x01,
    ADDRESSES: 0x02,
    HAS_IPV6: 0x04,
    USERNAME: 0x05,
    PASSWORD: 0x06,
    SKIP_VERIFICATION: 0x07,
    UPSTREAM_PROTOCOL: 0x09,
    NAME: 0x0c,
} as const;

/** Render the official tt:// deep link (version 2), or '' when unusable. */
export function renderTrustTunnelDeepLink(input: ITrustTunnelLinkInput): string {
    if (!input.name || !input.password || input.name.includes(':') || !input.sni) {
        return '';
    }
    const parts: Buffer[] = [
        tlv(TAG.VERSION, encodeTlsVarint(2)),
        tlv(TAG.HOSTNAME, Buffer.from(input.sni, 'utf8')),
        tlv(
            TAG.ADDRESSES,
            Buffer.from(`${hostForUri(input.server)}:${Math.round(input.port)}`, 'utf8'),
        ),
        tlv(TAG.USERNAME, Buffer.from(input.name, 'utf8')),
        tlv(TAG.PASSWORD, Buffer.from(input.password, 'utf8')),
        tlv(TAG.UPSTREAM_PROTOCOL, Buffer.from([input.protocol === 'http3' ? 0x02 : 0x01])),
    ];
    if (input.hasIpv6 === false) {
        parts.push(tlv(TAG.HAS_IPV6, Buffer.from([0x00])));
    }
    if (input.insecure) {
        parts.push(tlv(TAG.SKIP_VERIFICATION, Buffer.from([0x01])));
    }
    if (input.remark) {
        parts.push(tlv(TAG.NAME, Buffer.from(input.remark, 'utf8')));
    }
    return `tt://?${Buffer.concat(parts).toString('base64url')}`;
}

/** Link protocols for an endpoint: h2 first, h3 second. */
export function linkProtocols(protocols: string): TTrustTunnelLinkProtocol[] {
    if (protocols === 'http2') {
        return ['http2'];
    }
    if (protocols === 'http3') {
        return ['http3'];
    }
    return ['http2', 'http3'];
}

/** h3 gets a "-h3" remark suffix only when the endpoint also serves h2. */
export function remarkFor(
    remark: string,
    protocol: TTrustTunnelLinkProtocol,
    protocols: string,
): string {
    return protocol === 'http3' && protocols !== 'http3' ? `${remark}-h3` : remark;
}

export function shouldUseTrustTunnelHost(address: string, port: number): boolean {
    const trimmed = address.trim();
    if (!trimmed) {
        return false;
    }
    if (isPrivateOrLocalPeerHost(trimmed)) {
        return false;
    }
    return !isPrivateOrLocalPeerHost(`${trimmed}:${port}`);
}

export function attachTrustTunnelToBase64Subscription(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const decoded = decodeBase64Subscription(body);
    const existing = decoded.split(/\r?\n/).filter((line) => line.length > 0);
    const merged = [...existing, ...clean.filter((link) => !existing.includes(link))];
    return Buffer.from(merged.join('\n'), 'utf8').toString('base64');
}

export function attachTrustTunnelToJsonConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (Array.isArray(parsed)) {
            return body;
        }
        const existing = asRecord(parsed.trusttunnel);
        parsed.trusttunnel = existing ? { ...existing, links: clean } : { links: clean };
        return JSON.stringify(parsed);
    } catch {
        return body;
    }
}

export function attachTrustTunnelToYamlConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const block = ['trusttunnel:', '  links:']
        .concat(clean.map((link) => `    - ${JSON.stringify(link)}`))
        .join('\n');
    if (!body.trim()) {
        return `${block}\n`;
    }
    return body.endsWith('\n') ? `${body}${block}\n` : `${body}\n${block}\n`;
}

export function attachTrustTunnelToRenderedSubscription(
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
            return attachTrustTunnelToBase64Subscription(body, clean);
        case 'XRAY_JSON':
        case 'SINGBOX':
        case 'STASH':
            return attachTrustTunnelToJsonConfig(body, clean);
        case 'MIHOMO':
        case 'CLASH':
            return attachTrustTunnelToYamlConfig(body, clean);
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
