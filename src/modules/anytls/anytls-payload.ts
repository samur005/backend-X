/**
 * Build internals.integrations.singbox from panel rows.
 * Combined Remnawave X work is AGPL-3.0-only.
 */

import type {
    INodeSingboxAnytlsInbound,
    INodeSingboxSyncRequest,
} from '@common/axios/singbox-node.contract';

import {
    DEFAULT_ANYTLS_LISTEN,
    DEFAULT_SELF_SIGNED_SNI,
    formatAlpn,
    formatPaddingScheme,
    parseAlpn,
    parsePaddingScheme,
    resolveCertSource,
} from './anytls-config';

export interface IAnytlsPayloadUser {
    name: string;
    password: string;
    enabled?: boolean;
}

export interface IAnytlsPayloadSettings {
    enabled: boolean;
    paddingScheme: string;
    defaultSni: string;
    defaultAlpn: string;
    defaultInsecure: boolean;
    defaultCertificatePem: string;
    defaultKeyPem: string;
}

export interface IAnytlsPayloadInstance {
    listen: string;
    listenPort: number;
    sni: string;
    alpn: string;
    insecure: boolean;
    certSource: string;
    certificatePem: string;
    keyPem: string;
    certificatePath: string;
    keyPath: string;
    paddingScheme: string;
}

export function buildSingboxSyncRequest(options: {
    settings: IAnytlsPayloadSettings;
    instance: IAnytlsPayloadInstance | null;
    users: IAnytlsPayloadUser[];
}): INodeSingboxSyncRequest {
    if (!options.settings.enabled || !options.instance) {
        return { enabled: false, anytls: null };
    }
    return {
        enabled: true,
        anytls: buildAnytlsInbound(options.settings, options.instance, options.users),
    };
}

export function buildAnytlsInbound(
    settings: IAnytlsPayloadSettings,
    instance: IAnytlsPayloadInstance,
    users: IAnytlsPayloadUser[],
): INodeSingboxAnytlsInbound {
    const padding = instance.paddingScheme.trim()
        ? parsePaddingScheme(instance.paddingScheme)
        : parsePaddingScheme(settings.paddingScheme);
    const alpn = parseAlpn(instance.alpn.trim() || settings.defaultAlpn);
    const sni = instance.sni.trim() || settings.defaultSni.trim();
    const source = resolveCertSource({
        certSource: instance.certSource,
        certificatePem: instance.certificatePem || settings.defaultCertificatePem,
        keyPem: instance.keyPem || settings.defaultKeyPem,
        certificatePath: instance.certificatePath,
        keyPath: instance.keyPath,
    });

    const inbound: INodeSingboxAnytlsInbound = {
        listen: instance.listen.trim() || DEFAULT_ANYTLS_LISTEN,
        listenPort: instance.listenPort,
        users: users
            .filter((user) => user.enabled !== false && user.name && user.password)
            .map((user) => ({ name: user.name, password: user.password })),
        paddingScheme: padding,
        tls: { enabled: true },
    };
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
    }
    // self-signed: no PEM or paths; the node supervisor generates a cert.
    return inbound;
}

export { formatAlpn, formatPaddingScheme };
