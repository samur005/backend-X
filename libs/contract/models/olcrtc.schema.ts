import { z } from 'zod';

/**
 * Remnawave X olcRTC panel models (ghostlane-project/olcrtc v0.15.1 sidecar,
 * Apache-2.0). Combined work is AGPL-3.0-only.
 *
 * The VK organizer token is never part of these models: it is only accepted
 * as a transient request field of the generate-room command.
 */

export const OLCRTC_PROVIDER_VALUES = [
    'jitsi',
    'telemost',
    'wbstream',
    'salutejazz',
    'vkcalls',
    'mtslink',
    'max',
] as const;

export const OLCRTC_TRANSPORT_VALUES = [
    'datachannel',
    'vp8channel',
    'seichannel',
    'videochannel',
] as const;

export const OlcrtcTransportOptionsSchema = z.object({
    vp8: z
        .object({
            fps: z.number().int().positive().optional(),
            batchSize: z.number().int().positive().optional(),
        })
        .optional(),
    sei: z
        .object({
            fps: z.number().int().positive().optional(),
            batchSize: z.number().int().positive().optional(),
            fragmentSize: z.number().int().positive().optional(),
            ackTimeoutMs: z.number().int().positive().optional(),
        })
        .optional(),
    video: z
        .object({
            width: z.number().int().positive().optional(),
            height: z.number().int().positive().optional(),
            fps: z.number().int().positive().optional(),
            codec: z.enum(['qrcode', 'tile']).optional(),
            qrSize: z.number().int().positive().optional(),
            qrRecovery: z.enum(['low', 'medium', 'high', 'highest']).optional(),
            tileModule: z.number().int().positive().optional(),
            tileRs: z.number().int().positive().optional(),
        })
        .optional(),
});

export const OlcrtcSettingsSchema = z.object({
    enabled: z.boolean(),
    remark: z.string(),
    defaultProvider: z.enum(OLCRTC_PROVIDER_VALUES),
    defaultTransport: z.string(),
    autoGenerateRooms: z.boolean(),
    defaultJitsiInstance: z.string(),
    dns: z.string(),
    maxSessionDuration: z.string(),
});

export const OlcrtcServerSchema = z.object({
    uuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    nodeAddress: z.string(),
    isNodeDisabled: z.boolean(),
    enabled: z.boolean(),
    provider: z.enum(OLCRTC_PROVIDER_VALUES),
    transport: z.string(),
    effectiveTransport: z.string(),
    roomId: z.string(),
    autoGenerateRoom: z.boolean(),
    jitsiInstance: z.string(),
    hasAuthToken: z.boolean(),
    dns: z.string(),
    maxSessionDuration: z.string(),
    dtlsProfile: z.string(),
    statsPort: z.number().int(),
    transportOptions: OlcrtcTransportOptionsSchema,
    debug: z.boolean(),
    createdAt: z.iso.datetime().transform((str) => new Date(str)),
    updatedAt: z.iso.datetime().transform((str) => new Date(str)),
});

export const OlcrtcProviderInfoSchema = z.object({
    provider: z.enum(OLCRTC_PROVIDER_VALUES),
    transports: z.array(z.enum(OLCRTC_TRANSPORT_VALUES)),
    defaultTransport: z.enum(OLCRTC_TRANSPORT_VALUES),
    canGenerateRoom: z.boolean(),
});

export const OlcrtcViewSchema = z.object({
    settings: OlcrtcSettingsSchema,
    servers: z.array(OlcrtcServerSchema),
    providers: z.array(OlcrtcProviderInfoSchema),
    stats: z.object({
        servers: z.number().int(),
        keys: z.number().int(),
        activeKeys: z.number().int(),
    }),
});

export const OlcrtcServerStatusSchema = z.object({
    serverUuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    unreachable: z.boolean(),
    supported: z.boolean().optional(),
    enabled: z.boolean().optional(),
    running: z.boolean().optional(),
    uptime: z.number().optional(),
    binaryFound: z.boolean().optional(),
    version: z.string().optional(),
    provider: z.string().optional(),
    transport: z.string().optional(),
    roomId: z.string().optional(),
    roomGenerated: z.boolean().optional(),
    link: z.string().optional(),
    keys: z.number().int().optional(),
    egress: z.string().optional(),
    error: z.string().optional(),
    lastExit: z.string().optional(),
    logs: z.array(z.string()).optional(),
});

export const OlcrtcUserSchema = z.object({
    userId: z.number().int(),
    username: z.string(),
    shortUuid: z.string(),
    status: z.string(),
    enabled: z.boolean(),
    key: z.string(),
    keyId: z.string(),
    reportedUpBytes: z.number().int(),
    reportedDownBytes: z.number().int(),
});

export const OlcrtcUserLinkSchema = z.object({
    serverUuid: z.uuid(),
    hostUuid: z.string(),
    nodeUuid: z.uuid(),
    remark: z.string(),
    provider: z.string(),
    transport: z.string(),
    roomId: z.string(),
    uri: z.string(),
});
