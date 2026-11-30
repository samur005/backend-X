import { z } from 'zod';

/**
 * Remnawave X AmneziaWG (AWG) panel models. Combined work is AGPL-3.0-only.
 * Field names follow samur005/3s-ui wgserver (GPL-3.0).
 *
 * Server private keys and client private keys never appear in these
 * schemas, except in the per-user link response (.conf / vpn://), which is
 * the client's own config.
 */

export const AWG_VERSION_VALUES = ['1.0', '1.5', '2.0', '2.5', '3.0', '3.1'] as const;

export const AwgObfuscationSchema = z.object({
    jc: z.number().int(),
    jmin: z.number().int(),
    jmax: z.number().int(),
    s1: z.number().int(),
    s2: z.number().int(),
    s3: z.number().int(),
    s4: z.number().int(),
    h1: z.string(),
    h2: z.string(),
    h3: z.string(),
    h4: z.string(),
    i1: z.string(),
    i2: z.string(),
    i3: z.string(),
    i4: z.string(),
    i5: z.string(),
    headerProtectionKey: z.string(),
    contentPaddingAddition: z.string(),
    rekeyAfterTime: z.string(),
    rekeyTimeout: z.string(),
    rejectAfterTime: z.string(),
    keepaliveTimeout: z.string(),
    maxHandshakeAttempts: z.string(),
    randomTrailers: z.boolean(),
    disableCookies: z.boolean(),
});

export const AwgSettingsSchema = z.object({
    enabled: z.boolean(),
    remark: z.string(),
    defaultVersion: z.string(),
    dns: z.string(),
    keepalive: z.number().int(),
    allowedIps: z.string(),
    mtu: z.number().int(),
});

export const AwgInstanceSchema = z.object({
    uuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    nodeAddress: z.string(),
    listenPort: z.number().int(),
    subnet: z.string(),
    serverAddress: z.string(),
    publicKey: z.string(),
    mtu: z.number().int(),
    effectiveMtu: z.number().int(),
    dns: z.string(),
    keepalive: z.number().int(),
    allowedIps: z.string(),
    endpoint: z.string(),
    version: z.string(),
    obfuscation: AwgObfuscationSchema,
    peers: z.number().int(),
});

export const AwgStatusSchema = z.object({
    instances: z.number().int(),
    peers: z.number().int(),
    egress: z.literal('sidecar-nat'),
});

export const AwgViewSchema = z.object({
    config: AwgSettingsSchema,
    status: AwgStatusSchema,
    instances: z.array(AwgInstanceSchema),
    versions: z.array(z.string()),
});

export const AwgUserPeerSchema = z.object({
    instanceUuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    address: z.string(),
    publicKey: z.string(),
    enabled: z.boolean(),
    bound: z.boolean(),
    reportedRxBytes: z.number().int(),
    reportedTxBytes: z.number().int(),
});

export const AwgUserAccessSchema = z.object({
    userId: z.number().int(),
    username: z.string(),
    shortUuid: z.string(),
    enabled: z.boolean(),
    grantedManually: z.boolean(),
    status: z.string(),
    peers: z.array(AwgUserPeerSchema),
    reportedUpBytes: z.number().int(),
    reportedDownBytes: z.number().int(),
});

export const AwgClientConfigSchema = z.object({
    hostUuid: z.string(),
    remark: z.string(),
    nodeUuid: z.uuid(),
    endpoint: z.string(),
    filename: z.string(),
    conf: z.string(),
    vpn: z.string(),
});

export const AwgNodeStatusSchema = z.object({
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    supported: z.boolean().optional(),
    enabled: z.boolean().optional(),
    running: z.boolean().optional(),
    iface: z.string().optional(),
    peers: z.number().int().optional(),
    online: z.number().int().optional(),
    version: z.string().optional(),
    egress: z.string().optional(),
    error: z.string().optional(),
    lastExit: z.string().optional(),
    unreachable: z.boolean().optional(),
});
