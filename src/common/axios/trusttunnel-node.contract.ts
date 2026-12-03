/**
 * Panel side of the node-X TrustTunnel contract
 * (internals.integrations.trusttunnel, POST /node/trusttunnel/sync,
 * GET /node/trusttunnel/status). node-X runs the official
 * TrustTunnel/TrustTunnel trusttunnel_endpoint binary (Apache-2.0) as its own
 * sidecar. Combined Remnawave X work is AGPL-3.0-only.
 */

export const TRUSTTUNNEL_INTEGRATION_KEY = 'trusttunnel' as const;

export const NODE_TRUSTTUNNEL_ROUTES = {
    SYNC: '/node/trusttunnel/sync',
    STATUS: '/node/trusttunnel/status',
} as const;

/** Default endpoint port. 443 is reserved for Xray and is rejected. */
export const TRUSTTUNNEL_DEFAULT_LISTEN_PORT = 56013;

/** both = HTTP/2 (TCP) and HTTP/3 (QUIC, UDP) on one port. */
export const TRUSTTUNNEL_PROTOCOL_VALUES = ['both', 'http2', 'http3'] as const;
export type TTrustTunnelProtocols = (typeof TRUSTTUNNEL_PROTOCOL_VALUES)[number];

/** The endpoint's TLS host name when nothing else is set (self-signed only). */
export const TRUSTTUNNEL_DEFAULT_HOSTNAME = 'trusttunnel.remnawave';

export interface INodeTrustTunnelUser {
    name: string;
    password: string;
}

export interface INodeTrustTunnelTls {
    certificate?: string;
    key?: string;
    certificatePath?: string;
    keyPath?: string;
}

export interface INodeTrustTunnelSyncRequest {
    enabled: boolean;
    listen: string;
    listenPort: number;
    hostname: string;
    protocols: TTrustTunnelProtocols;
    users: INodeTrustTunnelUser[];
    ipv6Available?: boolean;
    /** {} = node-X generates and keeps a self-signed certificate for hostname. */
    tls?: INodeTrustTunnelTls;
}

export interface INodeTrustTunnelSyncResponse {
    error: string | null;
    running: boolean;
    pid: number;
}

export interface INodeTrustTunnelStatusResponse {
    supported: boolean;
    enabled: boolean;
    running: boolean;
    pid: number;
    uptime: number;
    binary: string;
    binaryFound: boolean;
    version?: string;
    egress: 'direct';
    listenPort: number;
    protocols: TTrustTunnelProtocols;
    hostname: string;
    users: number;
    selfSigned: boolean;
    error?: string;
    lastExit?: string;
    logs: string[];
}

export function disabledTrustTunnelSyncRequest(): INodeTrustTunnelSyncRequest {
    return {
        enabled: false,
        listen: '',
        listenPort: TRUSTTUNNEL_DEFAULT_LISTEN_PORT,
        hostname: TRUSTTUNNEL_DEFAULT_HOSTNAME,
        protocols: 'both',
        users: [],
    };
}
