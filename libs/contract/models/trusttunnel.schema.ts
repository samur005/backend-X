import { z } from 'zod';

/**
 * Remnawave X TrustTunnel panel models. Combined work is AGPL-3.0-only.
 * Field meanings follow the official TrustTunnel endpoint configuration
 * (TrustTunnel/TrustTunnel CONFIGURATION.md, Apache-2.0).
 *
 * The endpoint is the official trusttunnel_endpoint binary, run by node-X as
 * its own sidecar (internals.integrations.trusttunnel).
 */

/** both = HTTP/2 over TLS (TCP) and HTTP/3 (QUIC, UDP) on one port. */
export const TRUSTTUNNEL_PROTOCOL_VALUES = ['both', 'http2', 'http3'] as const;

/** self-signed = node-X generates one for the hostname; links set insecure=1. */
export const TRUSTTUNNEL_CERT_SOURCE_VALUES = ['self-signed', 'pem', 'files'] as const;

export const TrustTunnelSettingsSchema = z.object({
    enabled: z.boolean(),
    remark: z.string(),
    defaultListenPort: z.number().int(),
    defaultProtocols: z.enum(TRUSTTUNNEL_PROTOCOL_VALUES),
    ipv6Available: z.boolean(),
});

export const TrustTunnelInstanceSchema = z.object({
    uuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    nodeAddress: z.string(),
    listen: z.string(),
    listenPort: z.number().int(),
    // '' = settings default
    protocols: z.enum(['', ...TRUSTTUNNEL_PROTOCOL_VALUES]),
    effectiveProtocols: z.enum(TRUSTTUNNEL_PROTOCOL_VALUES),
    hostname: z.string(),
    effectiveHostname: z.string(),
    certSource: z.enum(TRUSTTUNNEL_CERT_SOURCE_VALUES),
    hasCertificatePem: z.boolean(),
    certificatePath: z.string(),
    keyPath: z.string(),
    insecure: z.boolean(),
    endpoint: z.string(),
    users: z.number().int(),
});

export const TrustTunnelStatusSchema = z.object({
    instances: z.number().int(),
    users: z.number().int(),
    egress: z.literal('direct'),
});

export const TrustTunnelViewSchema = z.object({
    config: TrustTunnelSettingsSchema,
    status: TrustTunnelStatusSchema,
    instances: z.array(TrustTunnelInstanceSchema),
});

export const TrustTunnelUserSchema = z.object({
    userId: z.number().int(),
    username: z.string(),
    enabled: z.boolean(),
    grantedManually: z.boolean(),
    name: z.string(),
    hasPassword: z.boolean(),
});

export const TrustTunnelUserLinkSchema = z.object({
    remark: z.string(),
    server: z.string(),
    port: z.number().int(),
    protocol: z.enum(['http2', 'http3']),
    /** trusttunnel://user:pass@host:port?sni=... (AntiBS2client, mihomo-based clients). */
    uri: z.string(),
    /** Official tt:// deep link (TrustTunnel apps and trusttunnel_client). */
    deepLink: z.string(),
});

export const TrustTunnelNodeStatusSchema = z.object({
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
    protocols: z.enum(TRUSTTUNNEL_PROTOCOL_VALUES).optional(),
    hostname: z.string().optional(),
    users: z.number().int().optional(),
    selfSigned: z.boolean().optional(),
    error: z.string().optional(),
    lastExit: z.string().optional(),
});
