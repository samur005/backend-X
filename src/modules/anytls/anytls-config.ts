/**
 * AnyTLS settings validation and defaults.
 * Combined Remnawave X work is AGPL-3.0-only.
 *
 * Padding scheme and user shape follow samur005/3s-ui anytls inbound
 * (GPL-3.0) / sing-box option.AnyTLSInboundOptions.
 */

import {
    ANYTLS_CERT_SOURCE_VALUES,
    ANYTLS_DEFAULT_LISTEN_PORT,
    type TAnytlsCertSource,
} from './node-singbox.contract';

/** Default sing-box / 3s-ui padding_scheme, one rule per line. */
export const DEFAULT_ANYTLS_PADDING_SCHEME: readonly string[] = [
    'stop=8',
    '0=30-30',
    '1=100-400',
    '2=400-500,c,500-1000,c,500-1000,c,500-1000,c,500-1000',
    '3=9-9,500-1000',
    '4=500-1000',
    '5=500-1000',
    '6=500-1000',
    '7=500-1000',
];

export const DEFAULT_ANYTLS_ALPN: readonly string[] = ['h2', 'http/1.1'];

export const DEFAULT_ANYTLS_LISTEN = '0.0.0.0';

export const DEFAULT_ANYTLS_REMARK = 'AnyTLS';

export const DEFAULT_SELF_SIGNED_SNI = 'anytls.remnawave';

/** Xray already binds this on node-X. The AnyTLS listener must not. */
export const ANYTLS_FORBIDDEN_LISTEN_PORTS: readonly number[] = [443];

export { ANYTLS_CERT_SOURCE_VALUES, ANYTLS_DEFAULT_LISTEN_PORT, type TAnytlsCertSource };

export function parsePaddingScheme(value: string | string[] | undefined | null): string[] {
    if (value === undefined || value === null || value === '') {
        return [...DEFAULT_ANYTLS_PADDING_SCHEME];
    }
    const lines = Array.isArray(value) ? value : value.split(/\r?\n/);
    return lines.map((line) => line.trimEnd()).filter((line) => line.trim().length > 0);
}

export function formatPaddingScheme(lines: string[]): string {
    return parsePaddingScheme(lines).join('\n');
}

export function parseAlpn(value: string | string[] | undefined | null): string[] {
    if (value === undefined || value === null || value === '') {
        return [...DEFAULT_ANYTLS_ALPN];
    }
    const parts = Array.isArray(value)
        ? value
        : value
              .split(',')
              .map((part) => part.trim())
              .filter(Boolean);
    return parts.length > 0 ? parts : [...DEFAULT_ANYTLS_ALPN];
}

export function formatAlpn(value: string[]): string {
    return parseAlpn(value).join(',');
}

export function isForbiddenListenPort(port: number): boolean {
    return ANYTLS_FORBIDDEN_LISTEN_PORTS.includes(port);
}

export function validateListenPort(port: number): string | null {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return `listen port ${port} is out of range`;
    }
    if (isForbiddenListenPort(port)) {
        return `listen port ${port} is reserved for Xray and cannot be used for AnyTLS`;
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

export function validateCertSource(
    source: string,
    options: {
        certificatePem?: string;
        keyPem?: string;
        certificatePath?: string;
        keyPath?: string;
    },
): string | null {
    if (!(ANYTLS_CERT_SOURCE_VALUES as readonly string[]).includes(source)) {
        return `cert source must be one of ${ANYTLS_CERT_SOURCE_VALUES.join(', ')}`;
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
}): TAnytlsCertSource {
    if (
        options.certSource &&
        (ANYTLS_CERT_SOURCE_VALUES as readonly string[]).includes(options.certSource)
    ) {
        return options.certSource as TAnytlsCertSource;
    }
    if (options.certificatePem?.trim() && options.keyPem?.trim()) {
        return 'pem';
    }
    if (options.certificatePath?.trim() && options.keyPath?.trim()) {
        return 'files';
    }
    return 'self-signed';
}

export interface IAnytlsSettingsInput {
    defaultListenPort?: number;
    paddingScheme?: string | string[];
    defaultSni?: string;
    defaultAlpn?: string | string[];
    defaultInsecure?: boolean;
    defaultCertificatePem?: string;
    defaultKeyPem?: string;
    certSource?: string;
}

export function validateAnytlsSettings(input: IAnytlsSettingsInput): string | null {
    if (input.defaultListenPort !== undefined) {
        const portError = validateListenPort(input.defaultListenPort);
        if (portError) {
            return portError;
        }
    }
    if (input.paddingScheme !== undefined) {
        const lines = parsePaddingScheme(input.paddingScheme);
        if (lines.length === 0) {
            return 'padding scheme must not be empty';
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

export interface IAnytlsInstanceInput {
    listen?: string;
    listenPort?: number;
    sni?: string;
    alpn?: string | string[];
    insecure?: boolean;
    certSource?: string;
    certificatePem?: string;
    keyPem?: string;
    certificatePath?: string;
    keyPath?: string;
    paddingScheme?: string | string[];
    endpoint?: string;
}

/**
 * Certificate material already stored for the instance, or the panel-wide
 * default PEM. Lets an admin pick cert_source=pem (or keep files) without
 * pasting the same PEM again; the node payload uses the same fallback.
 */
export interface IAnytlsStoredCertificate {
    certificatePem?: string;
    keyPem?: string;
    certificatePath?: string;
    keyPath?: string;
}

export function validateAnytlsInstance(
    input: IAnytlsInstanceInput,
    stored: IAnytlsStoredCertificate = {},
): string | null {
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
    if (input.certSource) {
        const certError = validateCertSource(input.certSource, {
            certificatePem: input.certificatePem?.trim()
                ? input.certificatePem
                : stored.certificatePem,
            keyPem: input.keyPem?.trim() ? input.keyPem : stored.keyPem,
            certificatePath: input.certificatePath?.trim()
                ? input.certificatePath
                : stored.certificatePath,
            keyPath: input.keyPath?.trim() ? input.keyPath : stored.keyPath,
        });
        if (certError) {
            return certError;
        }
    }
    if (input.paddingScheme !== undefined && input.paddingScheme !== '') {
        const lines = parsePaddingScheme(input.paddingScheme);
        if (lines.length === 0) {
            return 'padding scheme must not be empty';
        }
    }
    return null;
}

/**
 * Host names node-X may match a discovered certificate against (cert_source=auto):
 * domains only (no IP literals, no ports), lower-case, de-duplicated, in the
 * given order. Same rules as naive.
 */
export function anytlsAutoDomains(candidates: (string | null | undefined)[]): string[] {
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
