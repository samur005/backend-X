import { InboundConfig, XrayConfig } from 'xray-typed';

/**
 * Extra structural checks for config profiles on create/update.
 *
 * backend-X does not use the Xray WASM module or xtls-sdk: the base validation lives in
 * XRayConfig (JSON shape, allowed protocols/networks, unique tags, Shadowsocks methods and
 * SS2022 key length). These checks add what Xray itself requires for REALITY / TLS inbounds
 * and a basic port check. They are intentionally NOT run from the XRayConfig constructor,
 * because that constructor is also used when profiles are read and when node configs are built.
 */

const ALLOWED_SECURITIES = new Set(['none', 'reality', 'tls']);
const SHORT_ID_RE = /^([0-9a-fA-F]{2}){0,8}$/;
const BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;

const decodedLength = (value: string): number => {
    const trimmed = value.trim();
    if (!BASE64_RE.test(trimmed)) return -1;
    return Buffer.from(trimmed, 'base64url').length;
};

const isNonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '';

const validateReality = (inbound: InboundConfig): void => {
    const reality = inbound.streamSettings?.realitySettings;
    const tag = inbound.tag ?? '';

    if (!reality) {
        throw new Error('Inbound "' + tag + '": REALITY requires streamSettings.realitySettings.');
    }

    if (!isNonEmptyString(reality.privateKey)) {
        throw new Error('Inbound "' + tag + '": REALITY requires privateKey.');
    }
    if (decodedLength(reality.privateKey) !== 32) {
        throw new Error(
            'Inbound "' +
                tag +
                '": REALITY privateKey must be a base64url-encoded X25519 key (32 bytes).',
        );
    }

    const shortIds = reality.shortIds;
    if (!Array.isArray(shortIds) || shortIds.length === 0) {
        throw new Error(
            'Inbound "' + tag + '": REALITY requires at least one shortId in shortIds.',
        );
    }
    for (const shortId of shortIds) {
        if (typeof shortId !== 'string' || !SHORT_ID_RE.test(shortId)) {
            throw new Error(
                'Inbound "' +
                    tag +
                    '": REALITY shortId "' +
                    String(shortId) +
                    '" must be a hex string of even length, up to 16 characters.',
            );
        }
    }

    const serverNames = reality.serverNames;
    if (!Array.isArray(serverNames) || !serverNames.some((name) => isNonEmptyString(name))) {
        throw new Error(
            'Inbound "' + tag + '": REALITY requires at least one serverName in serverNames.',
        );
    }

    const target = reality.target ?? reality.dest;
    if (!isNonEmptyString(target) && typeof target !== 'number') {
        throw new Error('Inbound "' + tag + '": REALITY requires target (dest).');
    }
};

const validatePort = (inbound: InboundConfig): void => {
    const port = inbound.port as unknown;
    if (port === undefined || port === null) return;

    const isValidNumber = (value: number) =>
        Number.isInteger(value) && value >= 1 && value <= 65535;

    if (typeof port === 'number') {
        if (!isValidNumber(port)) {
            throw new Error(
                'Inbound "' + (inbound.tag ?? '') + '": port must be an integer from 1 to 65535.',
            );
        }
        return;
    }

    if (typeof port === 'string') {
        const parts = port.split(',').map((part) => part.trim());
        const ok =
            parts.length > 0 &&
            parts.every((part) => {
                const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
                if (!match) return false;
                const from = Number(match[1]);
                const to = match[2] === undefined ? from : Number(match[2]);
                return isValidNumber(from) && isValidNumber(to) && from <= to;
            });
        if (ok) return;
    }

    throw new Error(
        'Inbound "' +
            (inbound.tag ?? '') +
            '": invalid port "' +
            String(port) +
            '". Expected a number, "a-b" range or a comma-separated list (1-65535).',
    );
};

export const validateConfigProfileInbounds = (config: XrayConfig): void => {
    for (const inbound of config.inbounds ?? []) {
        const security = inbound.streamSettings?.security as string | undefined;

        if (security !== undefined && !ALLOWED_SECURITIES.has(security)) {
            throw new Error(
                'Invalid security "' +
                    security +
                    '" in inbound "' +
                    (inbound.tag ?? '') +
                    '". Allowed values are: ' +
                    [...ALLOWED_SECURITIES].join(', ') +
                    '.',
            );
        }

        validatePort(inbound);

        if (security === 'reality') {
            validateReality(inbound);
        }
    }
};
