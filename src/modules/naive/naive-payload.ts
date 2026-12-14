/**
 * Build the naive section of internals.integrations.singbox from panel rows,
 * and merge it with the AnyTLS section of the same node.
 * Combined Remnawave X work is AGPL-3.0-only.
 */

import type {
    INodeSingboxNaiveInbound,
    INodeSingboxSyncRequest,
} from '@common/axios/singbox-node.contract';

import {
    DEFAULT_NAIVE_LISTEN,
    DEFAULT_SELF_SIGNED_SNI,
    naiveAutoDomains,
    parseAlpn,
    resolveCertSource,
    resolveNaiveNetwork,
    resolveQuicCongestion,
    validateCredentials,
} from './naive-config';

export interface INaivePayloadUser {
    name: string;
    password: string;
    enabled?: boolean;
}

export interface INaivePayloadSettings {
    enabled: boolean;
    defaultNetwork: string;
    defaultQuicCongestionControl: string;
    defaultSni: string;
    defaultAlpn: string;
    defaultInsecure: boolean;
    defaultCertificatePem: string;
    defaultKeyPem: string;
}

export interface INaivePayloadInstance {
    listen: string;
    listenPort: number;
    network: string;
    quicCongestionControl: string;
    sni: string;
    alpn: string;
    insecure: boolean;
    certSource: string;
    certificatePem: string;
    keyPem: string;
    certificatePath: string;
    keyPath: string;
}

/** The naive section for one node, or null when naive is off, has no listener there or has no valid user. */
export function buildNaiveSection(options: {
    settings: INaivePayloadSettings;
    instance: INaivePayloadInstance | null;
    users: INaivePayloadUser[];
    /** cert_source=auto: public host names of this node (hosts, endpoint, node address). */
    autoDomains?: string[];
}): INodeSingboxNaiveInbound | null {
    if (!options.settings.enabled || !options.instance) {
        return null;
    }
    const inbound = buildNaiveInbound(
        options.settings,
        options.instance,
        options.users,
        options.autoDomains,
    );
    // sing-box (and node-X) refuse a naive inbound without users, and one bad
    // section would also stop AnyTLS on the same node: no users, no inbound.
    return inbound.users.length > 0 ? inbound : null;
}

export function buildNaiveInbound(
    settings: INaivePayloadSettings,
    instance: INaivePayloadInstance,
    users: INaivePayloadUser[],
    autoDomains: string[] = [],
): INodeSingboxNaiveInbound {
    const alpn = parseAlpn(instance.alpn.trim() || settings.defaultAlpn);
    const sni = instance.sni.trim() || settings.defaultSni.trim();
    const source = resolveCertSource({
        certSource: instance.certSource,
        certificatePem: instance.certificatePem || settings.defaultCertificatePem,
        keyPem: instance.keyPem || settings.defaultKeyPem,
        certificatePath: instance.certificatePath,
        keyPath: instance.keyPath,
    });

    const seen = new Set<string>();
    const inbound: INodeSingboxNaiveInbound = {
        listen: instance.listen.trim() || DEFAULT_NAIVE_LISTEN,
        listenPort: instance.listenPort,
        network: resolveNaiveNetwork(instance.network, settings.defaultNetwork),
        users: users
            .filter((user) => {
                if (user.enabled === false || validateCredentials(user.name, user.password)) {
                    return false;
                }
                if (seen.has(user.name)) {
                    return false;
                }
                seen.add(user.name);
                return true;
            })
            .map((user) => ({ name: user.name, password: user.password })),
        tls: { enabled: true },
    };
    const congestion = resolveQuicCongestion(
        instance.quicCongestionControl,
        settings.defaultQuicCongestionControl,
    );
    if (congestion) {
        inbound.quicCongestionControl = congestion;
    }
    if (sni) {
        inbound.tls.serverName = sni;
    } else if (source === 'self-signed') {
        inbound.tls.serverName = DEFAULT_SELF_SIGNED_SNI;
    }
    if (alpn.length > 0) {
        inbound.tls.alpn = alpn;
    }
    if (source === 'files') {
        inbound.tls.certificatePath = instance.certificatePath;
        inbound.tls.keyPath = instance.keyPath;
    } else if (source === 'pem') {
        inbound.tls.certificate = instance.certificatePem || settings.defaultCertificatePem;
        inbound.tls.key = instance.keyPem || settings.defaultKeyPem;
    } else if (source === 'auto') {
        inbound.tls.auto = true;
        const domains = naiveAutoDomains([sni, ...autoDomains]).filter(
            (domain) => domain !== inbound.tls.serverName,
        );
        if (domains.length > 0) {
            inbound.tls.autoDomains = domains;
        }
    }
    // self-signed: no PEM or paths; the node supervisor generates a cert.
    return inbound;
}

/**
 * One node, one sing-box, one payload: the AnyTLS and naive sections are sent
 * together, otherwise either module's sync would switch the other one off.
 * `enabled` follows "is there any inbound to run".
 */
export function mergeSingboxPayload(
    anytls: INodeSingboxSyncRequest | null,
    naive: INodeSingboxNaiveInbound | null,
): INodeSingboxSyncRequest | null {
    if (!anytls && !naive) {
        return null;
    }
    const anytlsInbound = anytls?.anytls ?? null;
    const enabled = Boolean((anytls?.enabled && anytlsInbound) || naive);
    return {
        enabled,
        anytls: enabled ? anytlsInbound : null,
        // Omitted (not null) when absent, so a node-X without naive support still accepts it.
        ...(naive ? { naive } : {}),
    };
}
