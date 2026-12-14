/**
 * Typed copy of the Remnawave X sing-box routes added to node-X/libs/contract.
 * Keep this file in sync with node-X.
 *
 * AnyTLS and naive share ONE official sing-box sidecar
 * (GPL-3.0-or-later). StartXray internals.integrations.singbox carries
 * INodeSingboxSyncRequest; POST /node/singbox/sync takes the same body
 * without an Xray restart. GET /node/singbox/status reports the process
 * and each inbound section.
 *
 * mieru (official mita) and TrustTunnel are separate official binaries,
 * not sections on this object.
 *
 * Combined Remnawave X work is AGPL-3.0-only. Field names follow
 * samur005/3s-ui anytls inbound / sing-box option.AnyTLSInboundOptions
 * (GPL-3.0).
 */

export const NODE_SINGBOX_ROUTES = {
    SYNC: '/node/singbox/sync',
    STATUS: '/node/singbox/status',
    TRAFFIC: '/node/singbox/traffic',
} as const;

/**
 * GET /node/singbox/traffic (node-X libs/contract/commands/singbox/traffic).
 * Per-user AnyTLS / naive bytes from the official sing-box V2Ray API stats,
 * cumulative since the node process started (sing-box restarts do not reset
 * them). upBytes = from the client, downBytes = to the client. name is the
 * AnyTLS user name or the naive username exactly as the panel sent it.
 */
export type TSingboxTrafficProtocol = 'anytls' | 'naive';

export interface INodeSingboxTrafficEntry {
    protocol: TSingboxTrafficProtocol;
    name: string;
    upBytes: number;
    downBytes: number;
}

export interface INodeSingboxTrafficResponse {
    /** false when the node's sing-box was built without with_v2ray_api. */
    statsSupported: boolean;
    users: INodeSingboxTrafficEntry[];
}

export const SINGBOX_INTEGRATION_KEY = 'singbox' as const;

/** Default AnyTLS TCP listen port. 443 is reserved for Xray and is rejected. */
export const ANYTLS_DEFAULT_LISTEN_PORT = 56010;

/** Default naive listen port (TCP for HTTP/2 and UDP for HTTP/3). 443 is rejected. */
export const NAIVE_DEFAULT_LISTEN_PORT = 56012;

/** Ports reserved for the inbounds and sidecars next to Xray. */
export const SINGBOX_RESERVED_LISTEN_PORTS = {
    anytls: 56010,
    mieru: 56011,
    naive: 56012,
} as const;

/** auto = found on the node by node-X (certbot, acme.sh, Caddy, ...). */
export const ANYTLS_CERT_SOURCE_VALUES = ['auto', 'pem', 'files', 'self-signed'] as const;
export type TAnytlsCertSource = (typeof ANYTLS_CERT_SOURCE_VALUES)[number];

export interface INodeSingboxAnytlsUser {
    name: string;
    password: string;
}

export interface INodeSingboxAnytlsTls {
    enabled: true;
    serverName?: string;
    alpn?: string[];
    // Panel-provided PEM, written to node files by the supervisor.
    certificate?: string;
    key?: string;
    // Node-local paths, used as-is when cert_source is 'files'.
    certificatePath?: string;
    keyPath?: string;
    // cert_source 'auto' (naive and AnyTLS): node-X finds a certificate on the node for
    // serverName / autoDomains and never falls back to self-signed.
    auto?: boolean;
    autoDomains?: string[];
}

export interface INodeSingboxAnytlsInbound {
    listen: string;
    listenPort: number;
    users: INodeSingboxAnytlsUser[];
    paddingScheme?: string[];
    tls: INodeSingboxAnytlsTls;
}

export const NAIVE_NETWORK_VALUES = ['both', 'tcp', 'udp'] as const;
export type TNaiveNetwork = (typeof NAIVE_NETWORK_VALUES)[number];

export interface INodeSingboxNaiveUser {
    name: string;
    password: string;
}

export interface INodeSingboxNaiveInbound {
    listen: string;
    listenPort: number;
    /** both = HTTP/2 (tcp) and HTTP/3 (udp, QUIC) on one port. */
    network: TNaiveNetwork;
    users: INodeSingboxNaiveUser[];
    quicCongestionControl?: 'bbr' | 'cubic' | 'reno';
    tls: INodeSingboxAnytlsTls;
}

export interface INodeSingboxSyncRequest {
    enabled: boolean;
    anytls: INodeSingboxAnytlsInbound | null;
    /** Optional: a node-X that predates naive ignores it. */
    naive?: INodeSingboxNaiveInbound | null;
}

export interface INodeSingboxSyncResponse {
    error: string | null;
    running: boolean;
    pid: number;
}

export interface INodeSingboxAnytlsInboundStatus {
    listenPort: number;
    users: number;
    tls: boolean;
    certificate?: {
        source: 'auto';
        certificatePath: string;
        keyPath: string;
        domain: string;
        wildcard: boolean;
        // node-X >= the AnyTLS/naive auto-SNI change; older nodes omit it.
        selectedBy?: 'sni' | 'autoDomains' | 'fallback';
        notAfter: string;
        subject: string;
        issuer: string;
    };
    error?: string;
}

export interface INodeSingboxNaiveInboundStatus {
    listenPort: number;
    network: TNaiveNetwork;
    users: number;
    tls: boolean;
    certificate?: {
        source: 'auto';
        certificatePath: string;
        keyPath: string;
        domain: string;
        wildcard: boolean;
        // node-X >= the AnyTLS/naive auto-SNI change; older nodes omit it.
        selectedBy?: 'sni' | 'autoDomains' | 'fallback';
        notAfter: string;
        subject: string;
        issuer: string;
    };
    error?: string;
}

export interface INodeSingboxStatusResponse {
    supported: boolean;
    enabled: boolean;
    running: boolean;
    pid: number;
    uptime: number;
    binary: string;
    binaryFound: boolean;
    version?: string;
    egress: 'direct';
    inbounds: {
        anytls?: INodeSingboxAnytlsInboundStatus;
        naive?: INodeSingboxNaiveInboundStatus;
    };
    error?: string;
    lastExit?: string;
    logs: string[];
}
