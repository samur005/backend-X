import { z } from 'zod';

/**
 * Remnawave X AnyTLS panel models. Combined work is AGPL-3.0-only.
 * Field names follow samur005/3s-ui anytls inbound (GPL-3.0) and
 * sing-box option.AnyTLSInboundOptions.
 *
 * The inbound is served by the shared official sing-box sidecar on
 * node-X. mieru and naive will be extra inbounds in that same process.
 */

/** auto = found on the node by node-X (certbot, acme.sh, Caddy, ...). */
export const ANYTLS_CERT_SOURCE_VALUES = ['auto', 'pem', 'files', 'self-signed'] as const;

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
    // cert_source=auto: certificate domain node-X reported (used as SNI when SNI is empty)
    autoCertDomain: z.string().optional(),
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

export const AnyTlsNodeStatusSchema = z.object({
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
    inbounds: z
        .object({
            anytls: z
                .object({
                    listenPort: z.number().int(),
                    users: z.number().int(),
                    tls: z.boolean(),
                    // cert_source=auto: the file node-X picked (never key contents)
                    certificate: z
                        .object({
                            source: z.literal('auto'),
                            certificatePath: z.string(),
                            keyPath: z.string(),
                            domain: z.string(),
                            wildcard: z.boolean(),
                            selectedBy: z.enum(['sni', 'autoDomains', 'fallback']).optional(),
                            notAfter: z.string(),
                            subject: z.string(),
                            issuer: z.string(),
                        })
                        .optional(),
                    error: z.string().optional(),
                })
                .optional(),
        })
        .optional(),
    error: z.string().optional(),
    lastExit: z.string().optional(),
});
