/**
 * mieru settings validation and defaults.
 * Combined Remnawave X work is AGPL-3.0-only.
 *
 * Limits follow the official enfein/mieru mita server (GPL-3.0): one
 * port binding per listener, user name and password up to 64 bytes,
 * MTU 1280-1500. The transport rule is samur005/3s-ui MieruTransport.
 */

import {
    MIERU_DEFAULT_LISTEN_PORT,
    MIERU_TRANSPORT_VALUES,
    type TMieruTransport,
} from '@common/axios/mieru-node.contract';

export { MIERU_DEFAULT_LISTEN_PORT, MIERU_TRANSPORT_VALUES, type TMieruTransport };

export const DEFAULT_MIERU_LISTEN = '0.0.0.0';

export const DEFAULT_MIERU_REMARK = 'mieru';

/** Xray already binds this on node-X. The mieru listener must not. */
export const MIERU_FORBIDDEN_LISTEN_PORTS: readonly number[] = [443];

export const MIERU_MULTIPLEXING_VALUES = [
    '',
    'MULTIPLEXING_OFF',
    'MULTIPLEXING_LOW',
    'MULTIPLEXING_MIDDLE',
    'MULTIPLEXING_HIGH',
] as const;

export const MIERU_MAX_NAME_BYTES = 64;
export const MIERU_MAX_PASSWORD_BYTES = 64;
export const MIERU_MTU_MIN = 1280;
export const MIERU_MTU_MAX = 1500;
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/** Same rule as 3s-ui MieruTransport: UDP when it says so, TCP otherwise. */
export function mieruTransport(value: unknown): TMieruTransport {
    return typeof value === 'string' && value.toUpperCase() === 'UDP' ? 'UDP' : 'TCP';
}

export function validateListenPort(port: number): string | null {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return `listen port ${port} is out of range`;
    }
    if (MIERU_FORBIDDEN_LISTEN_PORTS.includes(port)) {
        return `listen port ${port} is reserved for Xray and cannot be used for mieru`;
    }
    return null;
}

export function validateListen(listen: string): string | null {
    if (!listen.trim()) {
        return 'listen address is required';
    }
    return null;
}

export function validateTransport(value: string): string | null {
    if (!(MIERU_TRANSPORT_VALUES as readonly string[]).includes(value)) {
        return `transport must be one of ${MIERU_TRANSPORT_VALUES.join(', ')}`;
    }
    return null;
}

export function validateMtu(mtu: number | null): string | null {
    if (mtu === null) {
        return null;
    }
    if (!Number.isInteger(mtu) || mtu < MIERU_MTU_MIN || mtu > MIERU_MTU_MAX) {
        return `MTU ${mtu} is out of range [${MIERU_MTU_MIN}, ${MIERU_MTU_MAX}]`;
    }
    return null;
}

export function validateTrafficPatternSeed(seed: number | null): string | null {
    if (seed === null) {
        return null;
    }
    if (!Number.isInteger(seed) || seed < INT32_MIN || seed > INT32_MAX) {
        return 'traffic pattern seed must be a 32-bit integer';
    }
    return null;
}

export function validateMieruCredentials(name: string, password: string): string | null {
    if (!name || Buffer.byteLength(name, 'utf8') > MIERU_MAX_NAME_BYTES) {
        return `mieru user name must be 1-${MIERU_MAX_NAME_BYTES} bytes`;
    }
    if (!password || Buffer.byteLength(password, 'utf8') > MIERU_MAX_PASSWORD_BYTES) {
        return `mieru password must be 1-${MIERU_MAX_PASSWORD_BYTES} bytes`;
    }
    return null;
}

/** A random 32-bit seed for a new listener's traffic pattern. */
export function randomTrafficPatternSeed(): number {
    const buf = new Int32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] ?? 0;
}

export interface IMieruSettingsInput {
    defaultListenPort?: number;
    defaultTransport?: string;
    multiplexing?: string;
    mtu?: number | null;
}

export function validateMieruSettings(input: IMieruSettingsInput): string | null {
    if (input.defaultListenPort !== undefined) {
        const portError = validateListenPort(input.defaultListenPort);
        if (portError) {
            return portError;
        }
    }
    if (input.defaultTransport !== undefined) {
        const transportError = validateTransport(input.defaultTransport);
        if (transportError) {
            return transportError;
        }
    }
    if (
        input.multiplexing !== undefined &&
        !(MIERU_MULTIPLEXING_VALUES as readonly string[]).includes(input.multiplexing)
    ) {
        return `multiplexing must be empty or one of ${MIERU_MULTIPLEXING_VALUES.filter(Boolean).join(', ')}`;
    }
    if (input.mtu !== undefined) {
        return validateMtu(input.mtu);
    }
    return null;
}

export interface IMieruInstanceInput {
    listen?: string;
    listenPort?: number;
    transport?: string;
    trafficPatternSeed?: number | null;
    endpoint?: string;
}

export function validateMieruInstance(input: IMieruInstanceInput): string | null {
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
    if (input.transport !== undefined) {
        const transportError = validateTransport(input.transport);
        if (transportError) {
            return transportError;
        }
    }
    if (input.trafficPatternSeed !== undefined) {
        return validateTrafficPatternSeed(input.trafficPatternSeed);
    }
    return null;
}
