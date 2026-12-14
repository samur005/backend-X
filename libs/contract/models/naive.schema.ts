import { z } from 'zod';

/**
 * Remnawave X naive panel models. Combined work is AGPL-3.0-only.
 * Field names follow samur005/3s-ui naive inbound (GPL-3.0) and the
 * official sing-box naive inbound options.
 *
 * The inbound is served by the shared official sing-box sidecar on
 * node-X, in the same process as AnyTLS.
 */

/** auto = found on the node by node-X (certbot, acme.sh, Caddy, ...). */
export const NAIVE_CERT_SOURCE_VALUES = ['auto', 'pem', 'files', 'self-signed'] as const;

/** both = HTTP/2 (tcp) and HTTP/3 (udp, QUIC) on one port. */
export const NAIVE_NETWORK_VALUES = ['both', 'tcp', 'udp'] as const;

/** '' = sing-box default (bbr). */
export const NAIVE_QUIC_CONGESTION_VALUES = ['', 'bbr', 'cubic', 'reno'] as const;

/**
 * Which modern naive links a subscription gets: 'all' = naive+https (-h2) and
 * naive+quic (-h3), 'h2' = naive+https only, 'h3' = naive+quic only. Always
 * intersected with the listener network (tcp has no h3, udp has no h2).
 */
export const NAIVE_LINK_SELECT_VALUES = ['all', 'h2', 'h3'] as const;
export type TNaiveLinkSelect = (typeof NAIVE_LINK_SELECT_VALUES)[number];

/** Instance override of defaultIncludeLegacyLink: '' = inherit, 'on' | 'off'. */
export const NAIVE_LEGACY_LINK_VALUES = ['', 'on', 'off'] as const;
export type TNaiveLegacyLink = (typeof NAIVE_LEGACY_LINK_VALUES)[number];

export const NaiveSettingsSchema = z.object({
    enabled: z.boolean(),
    remark: z.string(),
    defaultListenPort: z.number().int(),
    defaultNetwork: z.enum(NAIVE_NETWORK_VALUES),
    defaultQuicCongestionControl: z.enum(NAIVE_QUIC_CONGESTION_VALUES),
    defaultSni: z.string(),
    defaultAlpn: z.string(),
    defaultInsecure: z.boolean(),
    // PEMs are omitted from GET responses that must not leak the key; the
    // update body may set them. hasDefaultCertificate is the public flag.
    hasDefaultCertificate: z.boolean(),
    defaultLinkSelect: z.enum(NAIVE_LINK_SELECT_VALUES),
    defaultIncludeLegacyLink: z.boolean(),
});

export const NaiveInstanceSchema = z.object({
    uuid: z.uuid(),
    nodeUuid: z.uuid(),
    nodeName: z.string(),
    nodeAddress: z.string(),
    listen: z.string(),
    listenPort: z.number().int(),
    // '' = follow the settings default.
    network: z.enum(['', ...NAIVE_NETWORK_VALUES]),
    quicCongestionControl: z.enum(NAIVE_QUIC_CONGESTION_VALUES),
    sni: z.string(),
    alpn: z.string(),
    insecure: z.boolean(),
    certSource: z.enum(NAIVE_CERT_SOURCE_VALUES),
    hasCertificate: z.boolean(),
    certificatePath: z.string(),
    keyPath: z.string(),
    // cert_source=auto: certificate domain node-X reported (used as SNI when SNI is empty)
    autoCertDomain: z.string().optional(),
    endpoint: z.string(),
    users: z.number().int(),
    // '' = follow the settings default.
    linkSelect: z.enum(['', ...NAIVE_LINK_SELECT_VALUES]),
    includeLegacyLink: z.enum(NAIVE_LEGACY_LINK_VALUES),
});

export const NaiveStatusSchema = z.object({
    instances: z.number().int(),
    users: z.number().int(),
    egress: z.literal('direct'),
});

export const NaiveViewSchema = z.object({
    config: NaiveSettingsSchema,
    status: NaiveStatusSchema,
    instances: z.array(NaiveInstanceSchema),
});

export const NaiveUserSchema = z.object({
    userId: z.number().int(),
    username: z.string(),
    enabled: z.boolean(),
    grantedManually: z.boolean(),
    name: z.string(),
    hasPassword: z.boolean(),
});

export const NaiveUserLinkSchema = z.object({
    remark: z.string(),
    server: z.string(),
    port: z.number().int(),
    uri: z.string(),
});

export const NaiveNodeStatusSchema = z.object({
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
            naive: z
                .object({
                    listenPort: z.number().int(),
                    network: z.enum(NAIVE_NETWORK_VALUES),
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
