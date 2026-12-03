/**
 * Panel side of the node-X mieru contract (internals.integrations.mieru,
 * POST /node/mieru/sync, GET /node/mieru/status). node-X runs the official
 * enfein/mieru mita binary (GPL-3.0) as its own sidecar.
 * Combined Remnawave X work is AGPL-3.0-only.
 */

export const MIERU_INTEGRATION_KEY = 'mieru' as const;

export const NODE_MIERU_ROUTES = {
    SYNC: '/node/mieru/sync',
    STATUS: '/node/mieru/status',
} as const;

/** Default mita listen port. 443 is reserved for Xray and is rejected. */
export const MIERU_DEFAULT_LISTEN_PORT = 56011;

export const MIERU_TRANSPORT_VALUES = ['TCP', 'UDP'] as const;
export type TMieruTransport = (typeof MIERU_TRANSPORT_VALUES)[number];

export interface INodeMieruUser {
    name: string;
    password: string;
}

export interface INodeMieruTrafficPattern {
    seed: number;
    unlockAll?: boolean;
}

export interface INodeMieruSyncRequest {
    enabled: boolean;
    listen: string;
    listenPort: number;
    transport: TMieruTransport;
    users: INodeMieruUser[];
    mtu?: number;
    userHintIsMandatory?: boolean;
    trafficPattern?: INodeMieruTrafficPattern;
}

export interface INodeMieruSyncResponse {
    error: string | null;
    running: boolean;
    pid: number;
}

export interface INodeMieruStatusResponse {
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
    transport: TMieruTransport;
    users: number;
    error?: string;
    lastExit?: string;
    logs: string[];
}

export function disabledMieruSyncRequest(): INodeMieruSyncRequest {
    return {
        enabled: false,
        listen: '',
        listenPort: MIERU_DEFAULT_LISTEN_PORT,
        transport: 'TCP',
        users: [],
    };
}
