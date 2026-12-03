/**
 * naive settings validation and defaults.
 * Combined Remnawave X work is AGPL-3.0-only.
 *
 * The user shape and network meaning follow samur005/3s-ui (GPL-3.0) and the
 * official sing-box naive inbound (network tcp = HTTP/2, udp = HTTP/3 over
 * QUIC, both when unset; quic_congestion_control bbr | cubic | reno).
 */

import {
    NAIVE_DEFAULT_LISTEN_PORT,
    NAIVE_NETWORK_VALUES,
    type TNaiveNetwork,
} from '@common/axios/singbox-node.contract';

/**
 * 'auto' = node-X looks for an existing certificate on the node (certbot,
 * acme.sh, Caddy, ...) for the SNI / public host names; no self-signed
 * fallback. It is the default for new listeners: naive clients validate the
 * certificate, so a self-signed one only works with insecure clients.
 */
export const NAIVE_CERT_SOURCE_VALUES = ['auto', 'pem', 'files', 'self-signed'] as const;
export type TNaiveCertSource = (typeof NAIVE_CERT_SOURCE_VALUES)[number];

export const NAIVE_QUIC_CONGESTION_VALUES = ['bbr', 'cubic', 'reno'] as const;
export type TNaiveQuicCongestion = (typeof NAIVE_QUIC_CONGESTION_VALUES)[number];

export const DEFAULT_NAIVE_LISTEN = '0.0.0.0';

export const DEFAULT_NAIVE_REMARK = 'naive';

export const DEFAULT_NAIVE_NETWORK: TNaiveNetwork = 'both';

export const DEFAULT_SELF_SIGNED_SNI = 'naive.remnawave';

/** Xray already binds this on node-X. The naive inbound must not. */
export const NAIVE_FORBIDDEN_LISTEN_PORTS: readonly number[] = [443];

/** A conservative upper bound of ours (header and URL sizes), not a sing-box limit. */
export const NAIVE_MAX_CREDENTIAL_BYTES = 255;

export { NAIVE_DEFAULT_LISTEN_PORT, NAIVE_NETWORK_VALUES, type TNaiveNetwork };

export function isNaiveNetwork(value: unknown): value is TNaiveNetwork {
    return (NAIVE_NETWORK_VALUES as readonly unknown[]).includes(value);
}

/** '' or unknown -> fallback. */
export function resolveNaiveNetwork(
    value: string | null | undefined,
    fallback: string | null | undefined = DEFAULT_NAIVE_NETWORK,
): TNaiveNetwork {
    if (isNaiveNetwork(value)) {
        return value;
    }
    return isNaiveNetwork(fallback) ? fallback : DEFAULT_NAIVE_NETWORK;
}

/** '' or unknown -> undefined (sing-box default, bbr). */
export function resolveQuicCongestion(
    value: string | null | undefined,
    fallback: string | null | undefined = '',
): TNaiveQuicCongestion | undefined {
    for (const candidate of [value, fallback]) {
        if ((NAIVE_QUIC_CONGESTION_VALUES as readonly unknown[]).includes(candidate)) {
            return candidate as TNaiveQuicCongestion;
        }
        if (candidate) {
            // An explicit but unknown value is not silently replaced by the fallback.
            return undefined;
        }
    }
    return undefined;
}

/** '' = no ALPN. Unlike AnyTLS, naive clients negotiate h2 / h3 by themselves. */
export function parseAlpn(value: string | string[] | undefined | null): string[] {
    if (value === undefined || value === null || value === '') {
        return [];
    }
    const parts = Array.isArray(value)
        ? value
        : value
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean);
    return parts.map((part) => part.trim()).filter(Boolean);
}

export function formatAlpn(value: string[]): string {
    return parseAlpn(value).join(',');
}

export function isForbiddenListenPort(port: number): boolean {
    return NAIVE_FORBIDDEN_LISTEN_PORTS.includes(port);
}

export function validateListenPort(port: number): string | null {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return `listen port ${port} is out of range`;
    }
    if (isForbiddenListenPort(port)) {
        return `listen port ${port} is reserved for Xray and cannot be used for naive`;
    }
    return null;
}

export function validateListen(listen: string): string | null {
    const value = listen.trim();
    if (!value) {
        return 'listen address is required';
    }
    return null;
}

export function validateNetwork(value: string, allowEmpty: boolean): string | null {
    if (value === '' && allowEmpty) {
        return null;
    }
    if (!isNaiveNetwork(value)) {
        return `network must be one of ${NAIVE_NETWORK_VALUES.join(', ')}`;
    }
    return null;
}

export function validateQuicCongestion(value: string): string | null {
    if (value === '' || (NAIVE_QUIC_CONGESTION_VALUES as readonly string[]).includes(value)) {
        return null;
    }
    return `quic congestion control must be empty or one of ${NAIVE_QUIC_CONGESTION_VALUES.join(', ')}`;
}

/**
 * Names and passwords go into a URL userinfo and the HTTP Proxy-Authorization
 * header. Anything with a control character or ':' in the name (the Basic
 * auth separator) cannot be authenticated reliably.
 */
export function validateCredentials(name: string, password: string): string | null {
    if (!name.trim() || !password) {
        return 'name and password are required';
    }
    if (name.includes(':')) {
        return "name must not contain ':' (HTTP Basic authentication separator)";
    }
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(name) || /[\u0000-\u001f\u007f]/.test(password)) {
        return 'name and password must not contain control characters';
    }
    if (
        Buffer.byteLength(name, 'utf8') > NAIVE_MAX_CREDENTIAL_BYTES ||
        Buffer.byteLength(password, 'utf8') > NAIVE_MAX_CREDENTIAL_BYTES
    ) {
        return `name and password must each be at most ${NAIVE_MAX_CREDENTIAL_BYTES} bytes`;
    }
    return null;
}

export function validateCertSource(
    source: string,
    options: {
        certificatePem?: string;
        keyPem?: string;
        certificatePath?: string;
        keyPath?: string;
    },
): string | null {
    if (!(NAIVE_CERT_SOURCE_VALUES as readonly string[]).includes(source)) {
        return `cert source must be one of ${NAIVE_CERT_SOURCE_VALUES.join(', ')}`;
    }
    if (source === 'pem') {
        if (!options.certificatePem?.trim() || !options.keyPem?.trim()) {
            return 'cert_source=pem requires both a certificate PEM and a key PEM';
        }
    }
    if (source === 'files') {
        if (!options.certificatePath?.trim() || !options.keyPath?.trim()) {
            return 'cert_source=files requires both a certificate path and a key path on the node';
        }
    }
    return null;
}

export function resolveCertSource(options: {
    certSource?: string | null;
    certificatePem?: string;
    keyPem?: string;
    certificatePath?: string;
    keyPath?: string;
}): TNaiveCertSource {
    if (
        options.certSource &&
        (NAIVE_CERT_SOURCE_VALUES as readonly string[]).includes(options.certSource)
    ) {
        return options.certSource as TNaiveCertSource;
    }
    if (options.certificatePem?.trim() && options.keyPem?.trim()) {
        return 'pem';
    }
    if (options.certificatePath?.trim() && options.keyPath?.trim()) {
        return 'files';
    }
    return 'auto';
}

/**
 * Host names node-X may match a discovered certificate against: domains only
 * (no IP literals, no ports), lower-case, de-duplicated, in the given order.
 */
export function naiveAutoDomains(candidates: (string | null | undefined)[]): string[] {
    const out: string[] = [];
    for (const candidate of candidates) {
        const host = (candidate ?? '').trim().toLowerCase().replace(/\.$/, '');
        if (!host || host.includes(':') || host.includes('/') || /^\d+(\.\d+){3}$/.test(host)) {
            continue;
        }
        if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
            continue;
        }
        if (!out.includes(host)) {
            out.push(host);
        }
    }
    return out;
}

export interface INaiveSettingsInput {
    defaultListenPort?: number;
    defaultNetwork?: string;
    defaultQuicCongestionControl?: string;
    defaultSni?: string;
    defaultAlpn?: string | string[];
    defaultInsecure?: boolean;
    defaultCertificatePem?: string;
    defaultKeyPem?: string;
    certSource?: string;
}

export function validateNaiveSettings(input: INaiveSettingsInput): string | null {
    if (input.defaultListenPort !== undefined) {
        const portError = validateListenPort(input.defaultListenPort);
        if (portError) {
            return portError;
        }
    }
    if (input.defaultNetwork !== undefined) {
        const error = validateNetwork(input.defaultNetwork, false);
        if (error) {
            return error;
        }
    }
    if (input.defaultQuicCongestionControl !== undefined) {
        const error = validateQuicCongestion(input.defaultQuicCongestionControl);
        if (error) {
            return error;
        }
    }
    if (input.certSource || input.defaultCertificatePem || input.defaultKeyPem) {
        const source = resolveCertSource({
            certSource: input.certSource,
            certificatePem: input.defaultCertificatePem,
            keyPem: input.defaultKeyPem,
        });
        // Global defaults may be empty when instances supply their own certs.
        if (source === 'pem' && input.certSource === 'pem') {
            return validateCertSource(source, {
                certificatePem: input.defaultCertificatePem,
                keyPem: input.defaultKeyPem,
            });
        }
    }
    return null;
}

export interface INaiveInstanceInput {
    listen?: string;
    listenPort?: number;
    network?: string;
    quicCongestionControl?: string;
    sni?: string;
    alpn?: string | string[];
    insecure?: boolean;
    certSource?: string;
    certificatePem?: string;
    keyPem?: string;
    certificatePath?: string;
    keyPath?: string;
    endpoint?: string;
}

export function validateNaiveInstance(input: INaiveInstanceInput): string | null {
    if (input.listen !== undefined) {
        const listenError = validateListen(input.listen);
        if (listenError) {
            return listenError;
        }
    }
    if (input.listenPort !== undefined) {
        const portError = validateListenPort(input.listenPort);
        if (portError) {
            return portError;
        }
    }
    if (input.network !== undefined) {
        const error = validateNetwork(input.network, true);
        if (error) {
            return error;
        }
    }
    if (input.quicCongestionControl !== undefined) {
        const error = validateQuicCongestion(input.quicCongestionControl);
        if (error) {
            return error;
        }
    }
    if (input.certSource) {
        const certError = validateCertSource(input.certSource, input);
        if (certError) {
            return certError;
        }
    }
    return null;
}
