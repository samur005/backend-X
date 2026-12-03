import { z } from 'zod';

/**
 * Remnawave X AnyTLS panel models. Combined work is AGPL-3.0-only.
 * Field names follow samur005/3s-ui anytls inbound (GPL-3.0) and
 * sing-box option.AnyTLSInboundOptions.
 *
 * The inbound is served by the shared official sing-box sidecar on
 * node-X. mieru and naive will be extra inbounds in that same process.
 */

export const ANYTLS_CERT_SOURCE_VALUES = ['pem', 'files', 'self-signed'] as const;

export const AnyTlsSettingsSchema = z.object({
    enabled: z.boolean(),
    remark: z.string(),
    defaultListenPort: z.number().int(),
    paddingScheme: z.string(),
    defaultSni: z.string(),
    defaultAlpn: z.string(),
    defaultInsecure: z.boolean(),
    // PEMs are omitted from GET responses that must not leak the key; the
    // update body may set them. hasDefaultCertificate is the public flag.
    hasDefaultCertificate: z.boolean(),
});

export const AnyTlsInstanceSchema = z.object({
    uuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    nodeAddress: z.string(),
    listen: z.string(),
    listenPort: z.number().int(),
    sni: z.string(),
    alpn: z.string(),
    insecure: z.boolean(),
    certSource: z.enum(ANYTLS_CERT_SOURCE_VALUES),
    hasCertificate: z.boolean(),
    certificatePath: z.string(),
    keyPath: z.string(),
    paddingScheme: z.string(),
    endpoint: z.string(),
    users: z.number().int(),
});

export const AnyTlsStatusSchema = z.object({
    instances: z.number().int(),
    users: z.number().int(),
    egress: z.literal('direct'),
});

export const AnyTlsViewSchema = z.object({
    config: AnyTlsSettingsSchema,
    status: AnyTlsStatusSchema,
    instances: z.array(AnyTlsInstanceSchema),
});

export const AnyTlsUserSchema = z.object({
    userId: z.number().int(),
    username: z.string(),
    enabled: z.boolean(),
    grantedManually: z.boolean(),
    name: z.string(),
    hasPassword: z.boolean(),
});

export const AnyTlsUserLinkSchema = z.object({
    remark: z.string(),
    server: z.string(),
    port: z.number().int(),
    uri: z.string(),
});
