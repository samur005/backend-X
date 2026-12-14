/**
 * AmneziaWG keys, address allocation and client configs (.conf and the
 * Amnezia app's vpn:// link). Ported from samur005/3s-ui wgserver/keys.go,
 * store.go and conf.go (GPL-3.0). Combined Remnawave X work is
 * AGPL-3.0-only. Do not copy LucX / PolyForm Noncommercial sources.
 */

import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { deflateSync, inflateSync } from 'node:zlib';

import { effectiveMtu, parseIpv4Prefix, splitList } from './awg-config';
import { awgFields, IAwgObfuscation, pruneObfuscation } from './awg-version';

// PKCS#8 DER header for a raw X25519 private key (RFC 8410).
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

export interface IAwgKeyPair {
    privateKey: string;
    publicKey: string;
}

/** A WireGuard key is 32 bytes of standard base64. */
export function isValidAwgKey(key: string): boolean {
    if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(key)) {
        return false;
    }
    return Buffer.from(key, 'base64').length === 32;
}

/** Public key of a base64 X25519 private key. */
export function awgPublicKey(privateKey: string): string {
    if (!isValidAwgKey(privateKey)) {
        throw new Error('a WireGuard key is 32 bytes of base64');
    }
    const raw = Buffer.from(privateKey, 'base64');
    const key = createPrivateKey({
        key: Buffer.concat([X25519_PKCS8_PREFIX, raw]),
        format: 'der',
        type: 'pkcs8',
    });
    const spki = createPublicKey(key).export({ format: 'der', type: 'spki' });
    return Buffer.from(spki.subarray(spki.length - 32)).toString('base64');
}

/** A clamped curve25519 key pair, base64 as WireGuard writes it. */
export function generateAwgKeyPair(): IAwgKeyPair {
    const raw = randomBytes(32);
    raw[0] &= 248;
    raw[31] = (raw[31] & 127) | 64;
    const privateKey = raw.toString('base64');
    return { privateKey, publicKey: awgPublicKey(privateKey) };
}

export function generateAwgPresharedKey(): string {
    return randomBytes(32).toString('base64');
}

function ipToInt(ip: string): number {
    const [a, b, c, d] = ip.split('.').map(Number);
    return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

function intToIp(n: number): string {
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join('.');
}

/** Peer address range of a subnet: after the server (first host) up to broadcast - 1. */
function peerRange(subnet: string): { first: number; last: number } | null {
    const prefix = parseIpv4Prefix(subnet);
    if (!prefix) {
        return null;
    }
    const network = ipToInt(prefix.network.split('/')[0]);
    const size = 2 ** (32 - prefix.bits);
    return { first: network + 2, last: network + size - 2 };
}

export function isPeerAddressInSubnet(address: string, subnet: string): boolean {
    const clean = address.trim().replace(/\/32$/, '');
    if (isIP(clean) !== 4) {
        return false;
    }
    const range = peerRange(subnet);
    if (!range) {
        return false;
    }
    const n = ipToInt(clean);
    return n >= range.first && n <= range.last;
}

/** First free peer address in a subnet, or null when the pool is full. */
export function allocateAwgAddress(subnet: string, used: Iterable<string>): string | null {
    const range = peerRange(subnet);
    if (!range) {
        return null;
    }
    const taken = new Set([...used].map((item) => item.trim().replace(/\/32$/, '')));
    for (let n = range.first; n <= range.last; n++) {
        const candidate = intToIp(n);
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
    return null;
}

/**
 * Joins the endpoint host with the listen port. An endpoint that already
 * carries a port keeps it (a NAT or port forward may differ from the listen
 * port). IPv6 hosts are bracketed.
 */
export function awgHostPort(endpoint: string, port: number): string {
    const trimmed = endpoint.trim();
    if (!trimmed) {
        return '';
    }
    if (trimmed.startsWith('[')) {
        const end = trimmed.indexOf(']');
        if (end > 0 && /^:\d+$/.test(trimmed.slice(end + 1))) {
            return trimmed;
        }
        return `${trimmed.slice(0, end > 0 ? end + 1 : undefined)}:${port}`;
    }
    const colons = (trimmed.match(/:/g) ?? []).length;
    if (colons === 1) {
        const [, maybePort] = trimmed.split(':');
        if (/^\d+$/.test(maybePort) && Number(maybePort) > 0) {
            return trimmed;
        }
    }
    if (colons > 1) {
        return `[${trimmed}]:${port}`;
    }
    return `${trimmed}:${port}`;
}

/** Strips CR/LF so a value cannot break out of its line in a .conf. */
export function confValue(value: string): string {
    return value.replace(/[\r\n]/g, '');
}

export function safeAwgFilename(name: string, fallback = 'amneziawg'): string {
    let out = '';
    for (const char of name) {
        if (/[A-Za-z0-9_-]/.test(char)) {
            out += char;
        } else if (char === ' ' || char === '.') {
            out += '_';
        }
    }
    if (!out) {
        return fallback;
    }
    return out.slice(0, 40);
}

/**
 * Display name for one AWG profile in a subscription (.conf comment,
 * vpn:// `description`, JSON `profiles[].name`, filename).
 *
 * Prefer the host remark (same field regular and qWDTT hosts use). Only if
 * that is missing do we fall back to the node name, then the global AWG
 * settings remark. Do not prefix "AmneziaWG" or append " · <address>" —
 * clients already have the endpoint as hostName, and a composed string
 * like "AmneziaWG 🇪🇪 Эстония · est.example.com" is what this avoids.
 */
export function awgSubscriptionRemark(input: {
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
    return settings || 'AmneziaWG';
}

export interface IAwgClientServer {
    publicKey: string;
    listenPort: number;
    endpoint: string;
    mtu: number;
    dns: string;
    keepalive: number;
    allowedIps: string;
    version: string;
    obfuscation: IAwgObfuscation;
}

export interface IAwgClientPeer {
    privateKey: string;
    presharedKey: string;
    address: string;
}

export interface IAwgClientConfig {
    conf: string;
    vpn: string;
    filename: string;
    endpoint: string;
}

function writeAwg(lines: string[], version: string, input: IAwgObfuscation): void {
    const o = pruneObfuscation(input, version);
    const f = awgFields(version);
    lines.push(`Jc = ${o.jc}`, `Jmin = ${o.jmin}`, `Jmax = ${o.jmax}`);
    lines.push(`S1 = ${o.s1}`, `S2 = ${o.s2}`);
    if (f.s34) {
        lines.push(`S3 = ${o.s3}`, `S4 = ${o.s4}`);
    }
    [o.h1, o.h2, o.h3, o.h4].forEach((h, i) => {
        if (h) {
            lines.push(`H${i + 1} = ${confValue(h)}`);
        }
    });
    if (f.cps) {
        [o.i1, o.i2, o.i3, o.i4, o.i5].forEach((c, i) => {
            if (c) {
                lines.push(`I${i + 1} = ${confValue(c)}`);
            }
        });
    }
    if (f.protection) {
        const line = (key: string, value: string) => {
            if (value) {
                lines.push(`${key} = ${confValue(value)}`);
            }
        };
        line('HeaderProtectionKey', o.headerProtectionKey);
        line('ContentPaddingAddition', o.contentPaddingAddition);
        line('RekeyAfterTime', o.rekeyAfterTime);
        line('RekeyTimeout', o.rekeyTimeout);
        line('RejectAfterTime', o.rejectAfterTime);
        line('KeepaliveTimeout', o.keepaliveTimeout);
        line('MaxHandshakeAttempts', o.maxHandshakeAttempts);
    }
    if (f.trailersCookie) {
        lines.push(`RandomTrailers = ${o.randomTrailers}`, `DisableCookies = ${o.disableCookies}`);
    }
}

/**
 * Renders a client's awg-quick .conf and the matching vpn:// link.
 * `endpoint` is the resolved public host (or host:port) for this face.
 */
export function buildAwgClientConfig(
    server: IAwgClientServer,
    peer: IAwgClientPeer,
    endpoint: string,
    name: string,
): IAwgClientConfig {
    const hostPort = awgHostPort(endpoint, server.listenPort);
    if (!hostPort) {
        throw new Error('no server address to put in the config: set the endpoint');
    }
    const address = peer.address.trim().replace(/\/32$/, '');
    if (isIP(address) !== 4) {
        throw new Error('peer has no address');
    }
    if (!isValidAwgKey(peer.privateKey) || !isValidAwgKey(server.publicKey)) {
        throw new Error('invalid key');
    }
    const lines: string[] = [];
    const label = confValue(name).trim();
    if (label) {
        lines.push(`# ${label}`);
    }
    lines.push('[Interface]');
    lines.push(`PrivateKey = ${peer.privateKey}`);
    lines.push(`Address = ${address}/32`);
    if (server.dns.trim()) {
        lines.push(`DNS = ${confValue(server.dns.trim())}`);
    }
    lines.push(`MTU = ${effectiveMtu(server.mtu, server.obfuscation.s4)}`);
    writeAwg(lines, server.version, server.obfuscation);
    lines.push('');
    lines.push('[Peer]');
    lines.push(`PublicKey = ${server.publicKey}`);
    if (peer.presharedKey) {
        lines.push(`PresharedKey = ${peer.presharedKey}`);
    }
    lines.push(`AllowedIPs = ${confValue(server.allowedIps)}`);
    lines.push(`Endpoint = ${hostPort}`);
    if (server.keepalive > 0) {
        lines.push(`PersistentKeepalive = ${server.keepalive}`);
    }
    const conf = `${lines.join('\n')}\n`;
    return {
        conf,
        vpn: buildAwgVpnUri(conf),
        filename: `${safeAwgFilename(name)}.conf`,
        endpoint: hostPort,
    };
}

// [Interface] keys that Amnezia's last_config carries with a capital first letter.
const CONF_KEYS: Record<string, string> = {
    jc: 'Jc',
    jmin: 'Jmin',
    jmax: 'Jmax',
    s1: 'S1',
    s2: 'S2',
    s3: 'S3',
    s4: 'S4',
    h1: 'H1',
    h2: 'H2',
    h3: 'H3',
    h4: 'H4',
    i1: 'I1',
    i2: 'I2',
    i3: 'I3',
    i4: 'I4',
    i5: 'I5',
    headerprotectionkey: 'HeaderProtectionKey',
    contentpaddingaddition: 'ContentPaddingAddition',
    rekeyaftertime: 'RekeyAfterTime',
    rekeytimeout: 'RekeyTimeout',
    rejectaftertime: 'RejectAfterTime',
    keepalivetimeout: 'KeepaliveTimeout',
    maxhandshakeattempts: 'MaxHandshakeAttempts',
    randomtrailers: 'RandomTrailers',
    disablecookies: 'DisableCookies',
};

function splitHostPort(value: string): { host: string; port: number } | null {
    const v = value.trim();
    if (v.startsWith('[')) {
        const end = v.indexOf(']');
        const port = Number(v.slice(end + 2));
        if (end > 0 && v[end + 1] === ':' && Number.isInteger(port)) {
            return { host: v.slice(1, end), port };
        }
        return null;
    }
    const idx = v.lastIndexOf(':');
    if (idx <= 0 || v.slice(0, idx).includes(':')) {
        return null;
    }
    const port = Number(v.slice(idx + 1));
    return Number.isInteger(port) ? { host: v.slice(0, idx), port } : null;
}

interface IConfMeta {
    host: string;
    port: number;
    dns1: string;
    dns2: string;
    desc: string;
    inner: Record<string, unknown>;
}

function parseConf(conf: string): IConfMeta {
    const meta: IConfMeta = {
        host: '',
        port: 0,
        dns1: '',
        dns2: '',
        desc: '',
        inner: { config: conf },
    };
    for (const raw of conf.split('\n')) {
        const line = raw.trim();
        if (!line || line.startsWith('[')) {
            continue;
        }
        if (line.startsWith('#')) {
            if (!meta.desc) {
                meta.desc = line.replace(/^#/, '').trim();
            }
            continue;
        }
        const eq = line.indexOf('=');
        if (eq < 0) {
            continue;
        }
        const key = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).trim();
        if (!val) {
            continue;
        }
        switch (key.toLowerCase()) {
            case 'endpoint': {
                const hp = splitHostPort(val);
                if (hp) {
                    meta.host = hp.host;
                    meta.port = hp.port;
                    meta.inner.hostName = hp.host;
                    meta.inner.port = hp.port;
                }
                break;
            }
            case 'dns': {
                const parts = splitList(val);
                meta.dns1 = parts[0] ?? '';
                meta.dns2 = parts[1] ?? '';
                break;
            }
            case 'privatekey':
                meta.inner.client_priv_key = val;
                break;
            case 'address':
                meta.inner.client_ip = val;
                break;
            case 'publickey':
                meta.inner.server_pub_key = val;
                break;
            case 'presharedkey':
                meta.inner.psk_key = val;
                break;
            case 'mtu':
                meta.inner.mtu = val;
                break;
            case 'persistentkeepalive':
                meta.inner.persistent_keep_alive = val;
                break;
            case 'allowedips':
                meta.inner.allowed_ips = splitList(val);
                break;
            default: {
                const mapped = CONF_KEYS[key.toLowerCase()];
                if (mapped) {
                    meta.inner[mapped] = val;
                }
            }
        }
    }
    return meta;
}

/**
 * What the Amnezia app uses to pick the client generation: without it older
 * builds treat the config as version 1 and a newer server's handshake dies.
 */
export function awgProtocolVersion(inner: Record<string, unknown>): string {
    const set = (key: string) => typeof inner[key] === 'string' && String(inner[key]).trim() !== '';
    for (const key of [
        'HeaderProtectionKey',
        'ContentPaddingAddition',
        'RekeyAfterTime',
        'RekeyTimeout',
        'RejectAfterTime',
        'KeepaliveTimeout',
        'MaxHandshakeAttempts',
    ]) {
        if (set(key)) {
            return '3';
        }
    }
    for (const key of ['S3', 'S4']) {
        if (Number(String(inner[key] ?? '').trim()) > 0) {
            return '2';
        }
    }
    for (const key of ['H1', 'H2', 'H3', 'H4']) {
        if (typeof inner[key] === 'string' && String(inner[key]).includes('-')) {
            return '2';
        }
    }
    if (set('I1')) {
        return '2';
    }
    return '';
}

/**
 * Encodes a client .conf as the Amnezia app's vpn:// link (3s-ui VpnURI):
 * "vpn://" + base64url(qCompress(JSON)), where qCompress is Qt's wrapper (a
 * 4-byte big-endian length, then a zlib stream) and the JSON is Amnezia's
 * container description with the config in last_config.
 */
export function buildAwgVpnUri(conf: string): string {
    const meta = parseConf(conf);
    if (!meta.inner.client_priv_key || !meta.host) {
        throw new Error('config has no key or endpoint');
    }
    const awg: Record<string, unknown> = {
        last_config: JSON.stringify(meta.inner),
        isThirdPartyConfig: true,
        transport_proto: 'udp',
    };
    if (meta.port > 0) {
        awg.port = String(meta.port);
    }
    const protocolVersion = awgProtocolVersion(meta.inner);
    if (protocolVersion) {
        awg.protocol_version = protocolVersion;
    }
    const env: Record<string, unknown> = {
        defaultContainer: 'amnezia-awg',
        containers: [{ container: 'amnezia-awg', awg }],
        hostName: meta.host,
    };
    if (meta.desc) {
        env.description = meta.desc;
    }
    if (meta.dns1) {
        env.dns1 = meta.dns1;
    }
    if (meta.dns2) {
        env.dns2 = meta.dns2;
    }
    const payload = Buffer.from(JSON.stringify(env), 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32BE(payload.length, 0);
    const packed = Buffer.concat([size, deflateSync(payload)]);
    return `vpn://${packed.toString('base64url')}`;
}

/** Reverses buildAwgVpnUri; for tests and diagnostics. */
export function decodeAwgVpnUri(uri: string): Record<string, unknown> {
    const raw = Buffer.from(uri.trim().replace(/^vpn:\/\//, ''), 'base64url');
    if (raw.length < 4) {
        throw new Error('truncated');
    }
    return JSON.parse(inflateSync(raw.subarray(4)).toString('utf8')) as Record<string, unknown>;
}

export type TAwgEndpointSource = 'host' | 'instance' | 'node';

export interface IAwgHostEndpointInput {
    hostAddress: string;
    hostPort: number;
    instanceEndpoint: string;
    nodeAddress: string | null | undefined;
    listenPort: number;
}

/**
 * Endpoint for an AWG host, mirroring resolveQwdttHostPeer:
 * 1. the host's own address (port = host port, or the instance listen port);
 * 2. the instance's explicit endpoint;
 * 3. the public address of the bound node.
 * Private / loopback / ULA addresses are never written into a client config;
 * `isPrivate` is injected so this file stays free of qwdtt imports in tests.
 */
export function resolveAwgHostEndpoint(
    input: IAwgHostEndpointInput,
    isPrivate: (host: string) => boolean,
): { endpoint: string; source: TAwgEndpointSource } | null {
    const port = input.hostPort > 0 ? input.hostPort : input.listenPort;
    const hostAddress = input.hostAddress.trim();
    if (hostAddress) {
        const endpoint = awgHostPort(hostAddress, port);
        return endpoint && !isPrivate(endpoint) ? { endpoint, source: 'host' } : null;
    }
    const instanceEndpoint = input.instanceEndpoint.trim();
    if (instanceEndpoint) {
        const endpoint = awgHostPort(instanceEndpoint, input.listenPort);
        if (endpoint && !isPrivate(endpoint)) {
            return { endpoint, source: 'instance' };
        }
    }
    const nodeAddress = (input.nodeAddress ?? '').trim();
    if (nodeAddress && !isPrivate(nodeAddress)) {
        const endpoint = awgHostPort(nodeAddress, input.listenPort);
        if (endpoint && !isPrivate(endpoint)) {
            return { endpoint, source: 'node' };
        }
    }
    return null;
}

/*
 * Subscription output, mirroring attachQwdttToRenderedSubscription.
 */

const AWG_FORMAT_NOTE =
    'AmneziaWG has no native outbound in this client. Import the vpn:// links with AmneziaVPN or an AWG-aware client, or download the .conf from /awg.';

export function appendAwgLinesToBase64Subscription(body: string, links: string[]): string {
    const clean = links.map((item) => item.trim()).filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const trimmed = body.trim();
    let decoded = trimmed;
    try {
        const asBuf = Buffer.from(trimmed, 'base64');
        const roundTrip = asBuf.toString('base64').replace(/=+$/, '');
        if (roundTrip === trimmed.replace(/=+$/, '') && !trimmed.startsWith('vpn://')) {
            decoded = asBuf.toString('utf8');
        }
    } catch {
        decoded = trimmed;
    }
    const lines = decoded
        .split(/\r?\n/)
        .filter((line) => line.length > 0 && !line.startsWith('vpn://'));
    lines.push(...clean);
    return Buffer.from(lines.join('\n')).toString('base64');
}

export function attachAwgToJsonConfig(body: string, links: string[]): string {
    const clean = links.map((item) => item.trim()).filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const payload = { note: AWG_FORMAT_NOTE, links: clean };
    const trimmed = body.trim();
    if (!trimmed) {
        return JSON.stringify({ awg: payload }, null, 2);
    }
    try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return body;
        }
        (parsed as Record<string, unknown>).awg = payload;
        return JSON.stringify(parsed, null, 2);
    } catch {
        return body;
    }
}

export function attachAwgToYamlConfig(body: string, links: string[]): string {
    const clean = links.map((item) => item.trim()).filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    const lines = [
        '# Remnawave X: AmneziaWG is not a native Clash/mihomo/stash proxy type here.',
        '# Official clients ignore the awg key; import the vpn:// links with AmneziaVPN.',
        'awg:',
        '  note: ' + JSON.stringify(AWG_FORMAT_NOTE),
        '  links:',
        ...clean.map((link) => '    - ' + JSON.stringify(link)),
    ];
    const block = lines.join('\n');
    const trimmed = body.replace(/\s+$/, '');
    return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export function attachAwgToRenderedSubscription(
    responseType: string,
    body: string,
    links: string[],
): string {
    const clean = links.map((item) => item.trim()).filter(Boolean);
    if (clean.length === 0) {
        return body;
    }
    switch (responseType) {
        case 'XRAY_BASE64':
            return appendAwgLinesToBase64Subscription(body, clean);
        case 'SINGBOX':
        case 'XRAY_JSON':
            return attachAwgToJsonConfig(body, clean);
        case 'MIHOMO':
        case 'CLASH':
        case 'STASH':
            return attachAwgToYamlConfig(body, clean);
        default:
            return body;
    }
}

/** Masks a client private key / PSK in a .conf for admin previews. */
export function maskAwgConf(conf: string): string {
    return conf
        .replace(/^(PrivateKey = ).*$/m, '$1••••')
        .replace(/^(PresharedKey = ).*$/m, '$1••••');
}
