/**
 * TrustTunnel settings validation and defaults.
 * Combined Remnawave X work is AGPL-3.0-only.
 *
 * Rules follow the official TrustTunnel endpoint configuration
 * (TrustTunnel/TrustTunnel CONFIGURATION.md, Apache-2.0): one listen address
 * for HTTP/2 (TCP) and HTTP/3 (QUIC, UDP), a TLS host name that must match
 * the certificate, and HTTP Basic credentials (so the user name has no ':').
 */

import {
    TRUSTTUNNEL_DEFAULT_HOSTNAME,
    TRUSTTUNNEL_DEFAULT_LISTEN_PORT,
    TRUSTTUNNEL_PROTOCOL_VALUES,
    type TTrustTunnelProtocols,
} from '@common/axios/trusttunnel-node.contract';

export {
    TRUSTTUNNEL_DEFAULT_HOSTNAME,
    TRUSTTUNNEL_DEFAULT_LISTEN_PORT,
    TRUSTTUNNEL_PROTOCOL_VALUES,
    type TTrustTunnelProtocols,
};

export const DEFAULT_TRUSTTUNNEL_LISTEN = '0.0.0.0';

export const DEFAULT_TRUSTTUNNEL_REMARK = 'TrustTunnel';

/** Xray already binds this on node-X. The TrustTunnel endpoint must not. */
export const TRUSTTUNNEL_FORBIDDEN_LISTEN_PORTS: readonly number[] = [443];

export const TRUSTTUNNEL_CERT_SOURCE_VALUES = ['self-signed', 'pem', 'files'] as const;
export type TTrustTunnelCertSource = (typeof TRUSTTUNNEL_CERT_SOURCE_VALUES)[number];

export const TRUSTTUNNEL_MAX_NAME_BYTES = 64;
export const TRUSTTUNNEL_MAX_PASSWORD_BYTES = 128;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export function trusttunnelProtocols(
    value: unknown,
    fallback: TTrustTunnelProtocols = 'both',
): TTrustTunnelProtocols {
    return (TRUSTTUNNEL_PROTOCOL_VALUES as readonly unknown[]).includes(value)
        ? (value as TTrustTunnelProtocols)
        : fallback;
}

/** Instance value '' means the settings default. */
export function effectiveProtocols(
    instanceValue: string,
    settingsDefault: string,
): TTrustTunnelProtocols {
    return trusttunnelProtocols(instanceValue, trusttunnelProtocols(settingsDefault));
}

export function trusttunnelCertSource(value: unknown): TTrustTunnelCertSource {
    return (TRUSTTUNNEL_CERT_SOURCE_VALUES as readonly unknown[]).includes(value)
        ? (value as TTrustTunnelCertSource)
        : 'self-signed';
}

export function validateListenPort(port: number): string | null {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return `listen port ${port} is out of range`;
    }
    if (TRUSTTUNNEL_FORBIDDEN_LISTEN_PORTS.includes(port)) {
        return `listen port ${port} is reserved for Xray and cannot be used for TrustTunnel`;
    }
    return null;
}

export function validateListen(listen: string): string | null {
    if (!listen.trim()) {
        return 'listen address is required';
    }
    return null;
}

export function validateProtocols(value: string, allowEmpty: boolean): string | null {
    if (allowEmpty && value === '') {
        return null;
    }
    if (!(TRUSTTUNNEL_PROTOCOL_VALUES as readonly string[]).includes(value)) {
        return `protocols must be one of ${TRUSTTUNNEL_PROTOCOL_VALUES.join(', ')}`;
    }
    return null;
}

/** Same rule node-X applies before writing hosts.toml. '' = derived. */
export function validateHostname(hostname: string): string | null {
    if (hostname === '') {
        return null;
    }
    if (hostname.length > 253 || !/^[A-Za-z0-9.-]+$/.test(hostname) || hostname.startsWith('.')) {
        return `hostname ${JSON.stringify(hostname)} is not a valid DNS name`;
    }
    return null;
}

export function normalizeHostname(hostname: string): string {
    return hostname.trim().toLowerCase().replace(/\.$/, '');
}

/** True when the value is an IP literal (v4 or v6), not a DNS name. */
export function isIpLiteral(value: string): boolean {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) || value.includes(':');
}

/**
 * The TLS host name the endpoint serves and links use as SNI.
 * Explicit hostname first; else the first DNS-name host address; else the
 * fixed self-signed default.
 */
export function effectiveHostname(hostname: string, candidates: readonly string[] = []): string {
    const explicit = normalizeHostname(hostname);
    if (explicit) {
        return explicit;
    }
    for (const candidate of candidates) {
        const value = normalizeHostname(candidate);
        if (value && !isIpLiteral(value) && !validateHostname(value)) {
            return value;
        }
    }
    return TRUSTTUNNEL_DEFAULT_HOSTNAME;
}

export function validateTrustTunnelCredentials(name: string, password: string): string | null {
    if (!name || Buffer.byteLength(name, 'utf8') > TRUSTTUNNEL_MAX_NAME_BYTES) {
        return `TrustTunnel user name must be 1-${TRUSTTUNNEL_MAX_NAME_BYTES} bytes`;
    }
    if (name.includes(':')) {
        return "TrustTunnel user name must not contain ':' (HTTP Basic auth)";
    }
    if (/\s/.test(name)) {
        return 'TrustTunnel user name must not contain whitespace';
    }
    if (!password || Buffer.byteLength(password, 'utf8') > TRUSTTUNNEL_MAX_PASSWORD_BYTES) {
        return `TrustTunnel password must be 1-${TRUSTTUNNEL_MAX_PASSWORD_BYTES} bytes`;
    }
    if (CONTROL.test(name) || CONTROL.test(password)) {
        return 'TrustTunnel credentials must not contain control characters';
    }
    return null;
}

/** Panel usernames may hold ':' or spaces; map them to a safe credential name. */
export function defaultTrustTunnelName(username: string): string {
    // eslint-disable-next-line no-control-regex
    const safe = username.replace(/[:\s\u0000-\u001f\u007f]/g, '_');
    return safe.slice(0, TRUSTTUNNEL_MAX_NAME_BYTES) || 'user';
}

export interface ITrustTunnelSettingsInput {
    defaultListenPort?: number;
    defaultProtocols?: string;
}

export function validateTrustTunnelSettings(input: ITrustTunnelSettingsInput): string | null {
    if (input.defaultListenPort !== undefined) {
        const portError = validateListenPort(input.defaultListenPort);
        if (portError) {
            return portError;
        }
    }
    if (input.defaultProtocols !== undefined) {
        return validateProtocols(input.defaultProtocols, false);
    }
    return null;
}

export interface ITrustTunnelInstanceInput {
    listen?: string;
    listenPort?: number;
    protocols?: string;
    hostname?: string;
    certSource?: string;
    certificatePem?: string;
    keyPem?: string;
    certificatePath?: string;
    keyPath?: string;
}

/** Validates the merged (stored + update) instance. */
export function validateTrustTunnelInstance(input: ITrustTunnelInstanceInput): string | null {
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
    if (input.protocols !== undefined) {
        const protocolsError = validateProtocols(input.protocols, true);
        if (protocolsError) {
            return protocolsError;
        }
    }
    if (input.hostname !== undefined) {
        const hostnameError = validateHostname(normalizeHostname(input.hostname));
        if (hostnameError) {
            return hostnameError;
        }
    }
    if (input.certSource !== undefined) {
        if (!(TRUSTTUNNEL_CERT_SOURCE_VALUES as readonly string[]).includes(input.certSource)) {
            return `certSource must be one of ${TRUSTTUNNEL_CERT_SOURCE_VALUES.join(', ')}`;
        }
        if (input.certSource === 'pem') {
            if (!input.certificatePem?.includes('-----BEGIN CERTIFICATE-----')) {
                return 'certSource pem needs a PEM certificate';
            }
            if (!input.keyPem?.includes('PRIVATE KEY-----')) {
                return 'certSource pem needs a PEM private key';
            }
        }
        if (input.certSource === 'files') {
            if (!input.certificatePath?.startsWith('/') || !input.keyPath?.startsWith('/')) {
                return 'certSource files needs absolute certificatePath and keyPath on the node';
            }
        }
        if (input.certSource !== 'self-signed' && !normalizeHostname(input.hostname ?? '')) {
            return 'a pem or files certificate needs hostname set to the name in the certificate';
        }
    }
    return null;
}
