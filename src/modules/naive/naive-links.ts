/**
 * Naive subscription links, byte-compatible with samur005/3s-ui
 * (util/genLink.go naiveLink): per address one legacy `http2://<base64>` link
 * and one `naive+https://` (h2) and/or `naive+quic://` (h3) link per network
 * the inbound listens on. Combined Remnawave X work is AGPL-3.0-only.
 */

import { hostForUri } from '@modules/anytls/anytls-links';
import { goEscape } from '@modules/mieru/mieru-links';
import { isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';

import { parseAlpn } from './naive-config';

export { hostForUri };

export interface INaiveLinkTls {
    sni?: string;
    alpn?: string | string[];
    insecure?: boolean;
}

export interface INaiveLinkInput {
    /** Which modern links to emit, intersected with network. Unset = 'all'. */
    linkSelect?: string;
    /** Emit the legacy http2:// link. Unset = true. */
    includeLegacyLink?: boolean;
    /** Basic-auth user name (the panel username). */
    name: string;
    password: string;
    /** '' or 'both' = both transports, like an unset sing-box network. */
    network?: string;
    server: string;
    port: number;
    remark?: string;
    tls?: INaiveLinkTls;
    /**
     * viewPosition of the panel host this link was built from (hosts.view_position).
     * null / undefined when the link comes from the raw-node fallback (no host).
     */
    viewPosition?: number | null;
}

export interface INaiveRenderedLink {
    kind: 'http2' | 'https' | 'quic';
    /** The link name a client shows: the bare remark, or remark + -h2 / -h3. */
    remark: string;
    uri: string;
}

/** 3s-ui rawParamIsSafe for alpn: only ALPN identifier characters pass; anything else drops the parameter. */
function isAlpnRawSafe(value: string): boolean {
    return value.length > 0 && /^[0-9A-Za-z,.\-/+]+$/.test(value);
}

/**
 * 3s-ui encodeParams: fixed order, values url.QueryEscape'd, alpn raw (and
 * dropped when it holds anything outside the ALPN character set).
 */
export function encodeNaiveQuery(params: Array<{ key: string; value: string }>): string {
    const parts: string[] = [];
    for (const { key, value } of params) {
        if (key === 'alpn') {
            if (isAlpnRawSafe(value)) {
                parts.push(`alpn=${value}`);
            }
            continue;
        }
        parts.push(`${key}=${goEscape(value, 'queryComponent')}`);
    }
    return parts.join('&');
}

function buildParams(tls: INaiveLinkTls | undefined): Array<{ key: string; value: string }> {
    const params: Array<{ key: string; value: string }> = [{ key: 'padding', value: '1' }];
    const sni = tls?.sni?.trim();
    if (sni) {
        params.push({ key: 'peer', value: sni });
    }
    const alpn = tls?.alpn !== undefined ? parseAlpn(tls.alpn) : [];
    if (alpn.length > 0) {
        params.push({ key: 'alpn', value: alpn.join(',') });
    }
    if (tls?.insecure) {
        params.push({ key: 'insecure', value: '1' });
    }
    // The node never enables TCP Fast Open for the naive inbound.
    params.push({ key: 'tfo', value: '0' });
    return params;
}

/**
 * Render the links for one address, in 3s-ui order: the legacy http2:// link,
 * then naive+https for tcp, naive+quic for udp, both for an unset network.
 * Returns [] when there is no user name or password.
 */
export function renderNaiveLinks(input: INaiveLinkInput): INaiveRenderedLink[] {
    if (!input.name || !input.password) {
        return [];
    }
    const host = hostForUri(input.server);
    const authority = `${host}:${input.port}`;
    const query = encodeNaiveQuery(buildParams(input.tls));
    const remark = input.remark ?? '';

    const links: INaiveRenderedLink[] = [];
    if (input.includeLegacyLink !== false) {
        const legacyPayload = Buffer.from(
            `${input.name}:${input.password}@${authority}`,
            'utf8',
        ).toString('base64');
        let legacy = `http2://${legacyPayload}?${query}`;
        if (remark) {
            legacy += `#${goEscape(remark, 'fragment')}`;
        }
        links.push({ kind: 'http2', remark, uri: legacy });
    }

    const userinfo = `${goEscape(input.name, 'userPassword')}:${goEscape(input.password, 'userPassword')}`;
    const wantsH2 = input.linkSelect !== 'h3';
    const wantsH3 = input.linkSelect !== 'h2';
    const wantsTcp = input.network !== 'udp' && wantsH2;
    const wantsUdp = input.network !== 'tcp' && wantsH3;
    const plain = (scheme: 'naive+https' | 'naive+quic', suffix: string) => {
        const name = `${remark}${suffix}`;
        return `${scheme}://${userinfo}@${authority}?${query}#${goEscape(name, 'fragment')}`;
    };
    if (wantsTcp) {
        links.push({ kind: 'https', remark: `${remark}-h2`, uri: plain('naive+https', '-h2') });
    }
    if (wantsUdp) {
        links.push({ kind: 'quic', remark: `${remark}-h3`, uri: plain('naive+quic', '-h3') });
    }
    return links;
}

/** Just the URIs, in order. */
export function renderNaiveLinkUris(input: INaiveLinkInput): string[] {
    return renderNaiveLinks(input).map((link) => link.uri);
}

export function shouldUseNaiveHost(address: string, port: number): boolean {
    const trimmed = address.trim();
    if (!trimmed) {
        return false;
    }
    if (isPrivateOrLocalPeerHost(trimmed)) {
        return false;
    }
    return !isPrivateOrLocalPeerHost(`${trimmed}:${port}`);
}

export function attachNaiveToBase64Subscription(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const decoded = decodeBase64Subscription(body);
    const existing = decoded.split(/\r?\n/).filter((line) => line.length > 0);
    const merged = [...existing, ...clean.filter((link) => !existing.includes(link))];
    return Buffer.from(merged.join('\n'), 'utf8').toString('base64');
}

export function attachNaiveToJsonConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (Array.isArray(parsed)) {
            return body;
        }
        const existing = asRecord(parsed.naive);
        parsed.naive = existing ? { ...existing, links: clean } : { links: clean };
        return JSON.stringify(parsed);
    } catch {
        return body;
    }
}

export function attachNaiveToYamlConfig(body: string, links: string[]): string {
    const clean = links.filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const block = ['naive:', '  links:']
        .concat(clean.map((link) => `    - ${JSON.stringify(link)}`))
        .join('\n');
    if (!body.trim()) {
        return `${block}\n`;
    }
    return body.endsWith('\n') ? `${body}${block}\n` : `${body}\n${block}\n`;
}

export function attachNaiveToRenderedSubscription(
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
            return attachNaiveToBase64Subscription(body, clean);
        case 'XRAY_JSON':
        case 'SINGBOX':
        case 'STASH':
            return attachNaiveToJsonConfig(body, clean);
        case 'MIHOMO':
        case 'CLASH':
            return attachNaiveToYamlConfig(body, clean);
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
