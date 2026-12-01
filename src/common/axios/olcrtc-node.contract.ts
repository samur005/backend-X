/**
 * olcRTC node contract, a typed copy of node-X/libs/contract/commands/olcrtc
 * (node-X PR #3, same pattern as awg-node.contract.ts). Keep it in sync.
 *
 * StartXray internals.integrations.olcrtc carries INodeOlcrtcSyncRequest;
 * POST /node/olcrtc/sync takes the same body without an Xray restart.
 * Keys are per-user 64-hex secrets; the VK organizerToken is only ever sent
 * to POST /node/olcrtc/generate-room (or a sync that must create a room) and
 * is never stored by the panel.
 *
 * Combined Remnawave X work is AGPL-3.0-only. Field meanings follow
 * ghostlane-project/olcrtc v0.15.1 docs/settings.md (Apache-2.0).
 */

export const NODE_OLCRTC_ROUTES = {
    SYNC: '/node/olcrtc/sync',
    STATUS: '/node/olcrtc/status',
    TRAFFIC: '/node/olcrtc/traffic',
    GENERATE_ROOM: '/node/olcrtc/generate-room',
} as const;

export const OLCRTC_INTEGRATION_KEY = 'olcrtc' as const;

export const OLCRTC_PROVIDER_VALUES = [
    'jitsi',
    'telemost',
    'wbstream',
    'salutejazz',
    'vkcalls',
    'mtslink',
    'max',
] as const;
export type TOlcrtcProvider = (typeof OLCRTC_PROVIDER_VALUES)[number];

export const OLCRTC_TRANSPORT_VALUES = [
    'datachannel',
    'vp8channel',
    'seichannel',
    'videochannel',
] as const;
export type TOlcrtcTransport = (typeof OLCRTC_TRANSPORT_VALUES)[number];

export interface INodeOlcrtcVp8 {
    fps?: number;
    batchSize?: number;
}

export interface INodeOlcrtcSei {
    fps?: number;
    batchSize?: number;
    fragmentSize?: number;
    ackTimeoutMs?: number;
}

export interface INodeOlcrtcVideo {
    width?: number;
    height?: number;
    fps?: number;
    codec?: 'qrcode' | 'tile';
    qrSize?: number;
    qrRecovery?: 'low' | 'medium' | 'high' | 'highest';
    tileModule?: number;
    tileRs?: number;
}

export interface INodeOlcrtcInstance {
    provider: TOlcrtcProvider;
    transport?: TOlcrtcTransport;
    roomId?: string;
    autoGenerateRoom?: boolean;
    jitsiInstance?: string;
    organizerToken?: string;
    authToken?: string;
    dns?: string;
    maxSessionDuration?: string;
    dtlsProfile?: string;
    statsPort?: number;
    socksProxy?: { addr: string; port: number; user?: string; pass?: string } | null;
    vp8?: INodeOlcrtcVp8;
    sei?: INodeOlcrtcSei;
    video?: INodeOlcrtcVideo;
    debug?: boolean;
}

export interface INodeOlcrtcKeyEntry {
    id: string;
    key: string;
    enabled?: boolean;
}

export interface INodeOlcrtcSyncRequest {
    enabled: boolean;
    instance: INodeOlcrtcInstance | null;
    keys: INodeOlcrtcKeyEntry[];
}

export interface INodeOlcrtcSyncResponse {
    error: string | null;
    running: boolean;
    provider: TOlcrtcProvider | null;
    transport: TOlcrtcTransport | null;
    roomId: string | null;
    roomGenerated: boolean;
    keys: number;
}

export type TOlcrtcLinkState = 'connecting' | 'up' | 'down' | 'unknown';

export interface INodeOlcrtcStatusResponse {
    supported: boolean;
    enabled: boolean;
    running: boolean;
    pid: number;
    uptime: number;
    binary: string;
    binaryFound: boolean;
    version?: string;
    provider?: TOlcrtcProvider;
    roomId?: string;
    roomGenerated: boolean;
    transport?: TOlcrtcTransport;
    link: TOlcrtcLinkState;
    keys: number;
    egress: 'direct';
    error?: string;
    lastExit?: string;
    logs: string[];
}

export interface INodeOlcrtcTrafficEntry {
    id: string;
    keyId: string;
    rxBytes: number;
    txBytes: number;
}

export interface INodeOlcrtcTrafficResponse {
    peers: INodeOlcrtcTrafficEntry[];
}

export interface INodeOlcrtcGenerateRoomRequest {
    provider: TOlcrtcProvider;
    jitsiInstance?: string;
    organizerToken?: string;
    dns?: string;
}

export interface INodeOlcrtcGenerateRoomResponse {
    provider: TOlcrtcProvider;
    roomId: string | null;
    error: string | null;
}
