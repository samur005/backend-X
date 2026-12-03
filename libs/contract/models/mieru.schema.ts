import { z } from 'zod';

/**
 * Remnawave X mieru panel models. Combined work is AGPL-3.0-only.
 * Field meanings follow samur005/3s-ui mieru inbound (GPL-3.0) and the
 * official enfein/mieru mita ServerConfig (GPL-3.0).
 *
 * The listener is the official mita binary, run by node-X as its own
 * sidecar (internals.integrations.mieru), not a sing-box inbound.
 */

export const MIERU_TRANSPORT_VALUES = ['TCP', 'UDP'] as const;

/** Client-side multiplexing levels carried in mierus:// links ('' = client default). */
export const MIERU_MULTIPLEXING_VALUES = [
    '',
    'MULTIPLEXING_OFF',
    'MULTIPLEXING_LOW',
    'MULTIPLEXING_MIDDLE',
    'MULTIPLEXING_HIGH',
] as const;

export const MieruSettingsSchema = z.object({
    enabled: z.boolean(),
    remark: z.string(),
    defaultListenPort: z.number().int(),
    defaultTransport: z.enum(MIERU_TRANSPORT_VALUES),
    multiplexing: z.enum(MIERU_MULTIPLEXING_VALUES),
    mtu: z.number().int().nullable(),
    userHintIsMandatory: z.boolean(),
});

export const MieruInstanceSchema = z.object({
    uuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    nodeAddress: z.string(),
    listen: z.string(),
    listenPort: z.number().int(),
    transport: z.enum(MIERU_TRANSPORT_VALUES),
    trafficPatternSeed: z.number().int().nullable(),
    trafficPatternUnlockAll: z.boolean(),
    endpoint: z.string(),
    users: z.number().int(),
});

export const MieruStatusSchema = z.object({
    instances: z.number().int(),
    users: z.number().int(),
    egress: z.literal('direct'),
});

export const MieruViewSchema = z.object({
    config: MieruSettingsSchema,
    status: MieruStatusSchema,
    instances: z.array(MieruInstanceSchema),
});

export const MieruUserSchema = z.object({
    userId: z.number().int(),
    username: z.string(),
    enabled: z.boolean(),
    grantedManually: z.boolean(),
    name: z.string(),
    hasPassword: z.boolean(),
});

export const MieruUserLinkSchema = z.object({
    remark: z.string(),
    server: z.string(),
    port: z.number().int(),
    uri: z.string(),
});

export const MieruNodeStatusSchema = z.object({
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    unreachable: z.boolean().optional(),
    supported: z.boolean().optional(),
    enabled: z.boolean().optional(),
    running: z.boolean().optional(),
    pid: z.number().int().optional(),
    uptime: z.number().int().optional(),
    binary: z.string().optional(),
    binaryFound: z.boolean().optional(),
    version: z.string().optional(),
    egress: z.literal('direct').optional(),
    listenPort: z.number().int().optional(),
    transport: z.enum(MIERU_TRANSPORT_VALUES).optional(),
    users: z.number().int().optional(),
    error: z.string().optional(),
    lastExit: z.string().optional(),
});
