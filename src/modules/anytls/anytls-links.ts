/**
 * anytls:// subscription links, matching samur005/3s-ui anytlsLink + getTlsParams
 * so AntiBS2client can parse them. Combined Remnawave X work is AGPL-3.0-only.
 */

import { isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';

import { DEFAULT_ANYTLS_ALPN, formatAlpn, parseAlpn } from './anytls-config';

export interface IAnytlsLinkTls {
    sni?: string;
    alpn?: string | string[];
    insecure?: boolean;
    fingerprint?: string;
}

export interface IAnytlsLinkInput {
    password: string;
    server: string;
    port: number;
    remark?: string;
    tls?: IAnytlsLinkTls;
    /**
     * viewPosition of the panel host this link was built from (hosts.view_position).
     * null / undefined when the link comes from the raw-node fallback (no host).
     */
    viewPosition?: number | null;
}

/**
 * Bracket an IPv6 literal for a URI authority, matching 3s-ui HostForURI.
 * Already-bracketed literals are left as a single pair. A host that merely
 * contains a colon (for example a misspelled "example.com:443") is not
 * wrapped.
 */
export function hostForUri(host: string): string {
    const trimmed = host.trim();
    const bare =
        trimmed.length > 2 && trimmed.startsWith('[') && trimmed.endsWith(']')
            ? trimmed.slice(1, -1)
            : trimmed;
    if (bare.includes(':') && isIpv6Literal(bare)) {
        return `[${bare}]`;
    }
    return bare;
}

function isIpv6Literal(host: string): boolean {
    // A real IPv6 address has at least two colons. netip-style parse is not
    // needed here: if the host is not a literal, leaving it unbracketed is
    // the 3s-ui behaviour.
    if (!host.includes(':')) {
        return false;
    }
    if (host.includes('%')) {
        // zone id, still an IPv6 literal
        const [addr] = host.split('%');
        return (addr ?? '').includes(':') && !addr?.includes('.');
    }
    // IPv4-mapped IPv6 (::ffff:1.2.3.4) still has more than one colon.
    return host.split(':').length > 2 || host.startsWith('::') || host.endsWith('::');
}

function isAlpnRawSafe(value: string): boolean {
    if (!value) {
        return false;
    }
    for (const char of value) {
        const code = char.charCodeAt(0);
        const ok =
            (code >= 48 && code <= 57) ||
            (code >= 97 && code <= 122) ||
            (code >= 65 && code <= 90) ||
            char === ',' ||
            char === '.' ||
            char === '-' ||
            char === '/' ||
            char === '+';
        if (!ok) {
            return false;
        }
    }
    return true;
}

/**
 * Build a query string the way 3s-ui encodeParams does: alpn stays raw
 * (commas and '/' unescaped) when it only holds ALPN identifier characters;
 * everything else is url.QueryEscape (space as '+'). Unsafe alpn is dropped.
 */
export function encodeAnytlsQuery(params: Array<{ key: string; value: string }>): string {
    const parts: string[] = [];
    for (const { key, value } of params) {
        if (key === 'alpn') {
            if (!isAlpnRawSafe(value)) {
                continue;
            }
            parts.push(`${key}=${value}`);
            continue;
        }
        parts.push(`${key}=${encodeQueryEscape(value)}`);
    }
    return parts.join('&');
}

function encodeQueryEscape(value: string): string {
    // Go's url.QueryEscape uses + for space, and leaves some punctuation.
    return encodeURIComponent(value).replace(/%20/g, '+');
}

/**
 * Render one anytls:// link in the 3s-ui form:
 *   anytls://password@host:port?security=tls&sni=…&alpn=h2,http/1.1#remark
 */
export function renderAnytlsLink(input: IAnytlsLinkInput): string {
    const password = input.password;
    const host = hostForUri(input.server);
    const port = input.port;
    const tls = input.tls ?? {};
    const params: Array<{ key: string; value: string }> = [{ key: 'security', value: 'tls' }];
    if (tls.insecure) {
        params.push({ key: 'insecure', value: '1' });
    }
    if (tls.fingerprint) {
        params.push({ key: 'fp', value: tls.fingerprint });
    }
    const sni = tls.sni?.trim();
    if (sni) {
        params.push({ key: 'sni', value: sni });
    }
    const alpn = tls.alpn !== undefined ? parseAlpn(tls.alpn) : [...DEFAULT_ANYTLS_ALPN];
    if (alpn.length > 0) {
        params.push({ key: 'alpn', value: formatAlpn(alpn) });
    }

    // Userinfo is escaped the same way as Go's url.User(password). The
    // authority itself is assembled by hand so an IPv6 literal stays
    // bracketed (WHATWG URL.hostname silently rejects some literals).
    const userinfo = encodeUserinfo(password);
    const query = encodeAnytlsQuery(params);
    const remark = input.remark ?? '';
    let href = `anytls://${userinfo}@${host}:${port}`;
    if (query) {
        href += `?${query}`;
    }
    if (remark) {
        href += `#${encodeFragment(remark)}`;
    }
    return href;
}

function encodeUserinfo(password: string): string {
    const url = new URL('anytls://placeholder');
    url.username = password;
    return url.username;
}

function encodeFragment(value: string): string {
    // Go encodes the fragment with encodeFragment (leaves some chars).
    // encodeURI leaves !'()* which is close; we still need to encode
    // characters Go would encode. For the remarks we emit (host names,
    // "AnyTLS") this is a no-op, and tests cover spaces and unicode.
    return encodeURI(value).replace(/#/g, '%23');
}

export function shouldUseAnytlsHost(address: string, port: number): boolean {
    const trimmed = address.trim();
    if (!trimmed) {
        return false;
    }
    if (isPrivateOrLocalPeerHost(trimmed)) {
        return false;
    }
    return !isPrivateOrLocalPeerHost(`${trimmed}:${port}`);
}

export function attachAnytlsToBase64Subscription(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const decoded = decodeBase64Subscription(body);
    const existing = decoded.split(/\r?\n/).filter((line) => line.length > 0);
    const merged = [...existing, ...clean.filter((link) => !existing.includes(link))];
    return Buffer.from(merged.join('\n'), 'utf8').toString('base64');
}

export function attachAnytlsToJsonConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (Array.isArray(parsed)) {
            return body;
        }
        const existing = asRecord(parsed.anytls);
        parsed.anytls = existing ? { ...existing, links: clean } : { links: clean };
        return JSON.stringify(parsed);
    } catch {
        return body;
    }
}

export function attachAnytlsToYamlConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const block = ['anytls:', '  links:']
        .concat(clean.map((link) => `    - ${JSON.stringify(link)}`))
        .join('\n');
    if (!body.trim()) {
        return `${block}\n`;
    }
    return body.endsWith('\n') ? `${body}${block}\n` : `${body}\n${block}\n`;
}

export function attachAnytlsToRenderedSubscription(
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
            return attachAnytlsToBase64Subscription(body, clean);
        case 'XRAY_JSON':
        case 'SINGBOX':
        case 'STASH':
            return attachAnytlsToJsonConfig(body, clean);
        case 'MIHOMO':
        case 'CLASH':
            return attachAnytlsToYamlConfig(body, clean);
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
