import type { NextFunction, Request, Response } from 'express';
import { type ClientRequest, type IncomingMessage, request, type RequestOptions } from 'node:http';

import { ROLE } from '../../../libs/contract/constants/roles/role';

export const MAINTENANCE_SOCKET = '/run/remnawave-maintenance/ops.sock';
export const MAINTENANCE_BODY_LIMIT = 16 * 1024;
const MAX_JSON_RESPONSE = 1024 * 1024;
const MAX_BACKUP_BYTES = 4 * 1024 * 1024 * 1024;
const JSON_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 600_000;
const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000;

const ACTIONS = [
    'capabilities',
    'components.status',
    'components.restart',
    'backup.status',
    'backup.list',
    'backup.create',
    'backup.prune',
    'checker.status',
    'checker.check',
    'netbird.status',
    'netbird.check',
    'netbird.join',
    'netbird.migrate',
    'ipv6.status',
    'certificates.status',
    'certificates.renew',
    'updates.status',
    'updates.check',
    'updates.apply',
    'automation.status',
    'automation.update',
    'job.status',
    'bridge.catalog',
    'bridge.plan',
    'bridge.apply',
    'bridge.recover',
    'nodeinstall.catalog',
    'nodeinstall.plan',
    'nodeinstall.apply',
    'nodeinstall.recover',
    'ssh.enrollment.status',
    'ssh.enrollment.inspect',
    'ssh.enrollment.apply',
] as const;

export type MaintenanceAction = (typeof ACTIONS)[number];
const ALLOWED_ACTIONS = new Set<string>(ACTIONS);

const CONFIRM_ACTIONS = new Set<MaintenanceAction>([
    'components.restart',
    'backup.create',
    'backup.prune',
    'checker.check',
    'netbird.join',
    'netbird.migrate',
    'certificates.renew',
    'updates.apply',
    'automation.update',
    'bridge.apply',
    'bridge.recover',
    'ssh.enrollment.apply',
    'nodeinstall.apply',
    'nodeinstall.recover',
]);

export const VALID_BACKUP_ID = /^rwx-\d{8}T\d{6}Z-[a-f0-9]{12}\.tar\.gz$(?![\s\S])/;

type JsonRecord = Record<string, unknown>;

export interface MaintenanceRequest {
    action: MaintenanceAction;
    payload: JsonRecord;
    confirm: boolean;
}

export type MaintenanceResponse = { ok: true; result?: unknown } | { ok: false; error: string };

export class MaintenanceInputError extends Error {}
export class MaintenanceTransportError extends Error {}

// Express's JSON parser can attach malformed raw request bodies (including a
// one-time credential) to its Error object. Keep it out of global logging and
// return only a fixed response. Four parameters register an error middleware.
export function maintenanceParseError(error: unknown, _req: Request, res: Response, next: NextFunction) {
    if (!error) return next();
    const status = typeof error === 'object' && error !== null && 'status' in error && error.status === 413 ? 413 : 400;
    res.setHeader('Cache-Control', 'no-store');
    return res.status(status).json({ ok: false, error: 'Invalid maintenance request' });
}


type Requester = (
    options: RequestOptions,
    callback: (response: IncomingMessage) => void,
) => ClientRequest;

function isRecord(value: unknown): value is JsonRecord {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

export function isMaintenanceAdmin(value: unknown): boolean {
    return (
        isRecord(value) &&
        value.role === ROLE.ADMIN &&
        typeof value.uuid === 'string' &&
        value.uuid.length > 0 &&
        typeof value.username === 'string' &&
        value.username.length > 0
    );
}

export function validateBackupId(id: unknown): string {
    if (typeof id !== 'string' || !VALID_BACKUP_ID.test(id)) {
        throw new MaintenanceInputError('Invalid backup ID');
    }
    return id;
}

const SSH_ACTIONS = new Set<MaintenanceAction>(['ssh.enrollment.status', 'ssh.enrollment.inspect', 'ssh.enrollment.apply']);
const SSH_NODE_UUID = /^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/;
const SSH_FINGERPRINT = /^SHA256:[a-zA-Z0-9+/]{43}$/;
function validateSshEnrollment(action: MaintenanceAction, payload: JsonRecord): void {
    if (!SSH_ACTIONS.has(action)) return;
    const apply = action === 'ssh.enrollment.apply';
    const inspect = action === 'ssh.enrollment.inspect';
    const fields = apply
        ? ['nodeUuid', 'port', 'resolvedIpv4', 'fingerprint', 'method', 'credential']
        : inspect ? ['nodeUuid', 'port'] : ['nodeUuid'];
    if (Object.keys(payload).length !== fields.length || Object.keys(payload).some((key) => !fields.includes(key)))
        throw new MaintenanceInputError('Invalid SSH enrollment fields');
    if (typeof payload.nodeUuid !== 'string' || !SSH_NODE_UUID.test(payload.nodeUuid))
        throw new MaintenanceInputError('Invalid SSH enrollment node');
    if ((apply || inspect) && (typeof payload.port !== 'number' || !Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535))
        throw new MaintenanceInputError('Invalid SSH enrollment port');
    if (!apply) return;
    if (typeof payload.resolvedIpv4 !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(payload.resolvedIpv4) ||
        typeof payload.fingerprint !== 'string' || !SSH_FINGERPRINT.test(payload.fingerprint) ||
        (payload.method !== 'password' && payload.method !== 'key') || typeof payload.credential !== 'string' ||
        !payload.credential || payload.credential.includes('\0') || Buffer.byteLength(payload.credential, 'utf8') > (payload.method === 'password' ? 1024 : 12288) ||
        (payload.method === 'password' && /[\r\n]/.test(payload.credential)))
        throw new MaintenanceInputError('Invalid SSH enrollment credentials or fingerprint');
}

export function validateMaintenanceRequest(input: unknown): MaintenanceRequest {
    if (!isRecord(input)) throw new MaintenanceInputError('Invalid maintenance request');
    if (Object.keys(input).some((key) => !['action', 'payload', 'confirm'].includes(key))) {
        throw new MaintenanceInputError('Unexpected maintenance request field');
    }
    if (typeof input.action !== 'string' || !ALLOWED_ACTIONS.has(input.action)) {
        throw new MaintenanceInputError('Unsupported maintenance action');
    }
    if (input.payload !== undefined && !isRecord(input.payload)) {
        throw new MaintenanceInputError('Invalid action payload');
    }
    if (input.confirm !== undefined && typeof input.confirm !== 'boolean') {
        throw new MaintenanceInputError('Invalid confirmation');
    }

    const action = input.action as MaintenanceAction;
    if (CONFIRM_ACTIONS.has(action) && input.confirm !== true) {
        throw new MaintenanceInputError('Explicit confirmation required');
    }
    const normalized = {
        action,
        payload: (input.payload ?? {}) as JsonRecord,
        confirm: input.confirm === true,
    };
    validateSshEnrollment(action, normalized.payload);
    let encoded: string;
    try {
        encoded = JSON.stringify(normalized);
    } catch {
        throw new MaintenanceInputError('Invalid maintenance payload');
    }
    if (Buffer.byteLength(encoded, 'utf8') > MAINTENANCE_BODY_LIMIT) {
        throw new MaintenanceInputError('Maintenance request too large');
    }
    return normalized;
}

function safeReply(message: unknown, status: number): MaintenanceResponse {
    if (!isRecord(message) || typeof message.ok !== 'boolean') {
        throw new MaintenanceTransportError('Invalid maintenance response');
    }
    if (message.ok && status >= 200 && status < 300) {
        return {
            ok: true,
            ...(Object.hasOwn(message, 'result') ? { result: message.result } : {}),
        };
    }
    if (!message.ok && typeof message.error === 'string') {
        // The local daemon exposes user-facing, redacted errors only. Do not copy
        // arbitrary host HTTP bodies, headers, stack traces or request details.
        const error = message.error
            .replace(/[\u0000-\u001f\u007f]+/g, ' ')
            .trim()
            .slice(0, 512);
        return { ok: false, error: error || 'Maintenance operation failed' };
    }
    throw new MaintenanceTransportError('Invalid maintenance response');
}

function declaredLength(response: IncomingMessage): number | undefined {
    const raw = response.headers['content-length'];
    if (raw === undefined) return undefined;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
        throw new MaintenanceTransportError('Invalid maintenance response length');
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new MaintenanceTransportError('Invalid maintenance response length');
    }
    return value;
}

function verifyUnencoded(response: IncomingMessage): void {
    const value = response.headers['content-encoding'];
    if (value !== undefined && value !== 'identity') {
        throw new MaintenanceTransportError('Unsupported maintenance response encoding');
    }
}

export interface MaintenanceDownload {
    stream: IncomingMessage;
    filename: string;
    byteLength: number;
}

export class MaintenanceTransport {
    constructor(private readonly requestImpl: Requester = request) {}

    private async open(
        method: 'GET' | 'POST',
        path: string,
        body: string | undefined,
        timeoutMs: number,
        idleTimeoutMs: number,
    ): Promise<IncomingMessage> {
        return new Promise<IncomingMessage>((resolve, reject) => {
            try {
                const req = this.requestImpl(
                    {
                        socketPath: MAINTENANCE_SOCKET,
                        method,
                        path,
                        agent: false,
                        signal: AbortSignal.timeout(timeoutMs),
                        headers: {
                            Accept: method === 'POST' ? 'application/json' : 'application/gzip',
                            ...(body !== undefined
                                ? {
                                      'Content-Type': 'application/json',
                                      'Content-Length': Buffer.byteLength(body, 'utf8'),
                                  }
                                : {}),
                        },
                    },
                    (response) => {
                        // Hand off a stream that has an error listener even when
                        // it aborts between the headers and caller attaching.
                        response.on('error', () => undefined);
                        response.setTimeout(idleTimeoutMs, () =>
                            response.destroy(
                                new MaintenanceTransportError('Maintenance request timed out'),
                            ),
                        );
                        resolve(response);
                    },
                );
                req.on('error', () =>
                    reject(new MaintenanceTransportError('Maintenance service unavailable')),
                );
                req.setTimeout(idleTimeoutMs, () => req.destroy());
                req.end(body);
            } catch {
                reject(new MaintenanceTransportError('Maintenance service unavailable'));
            }
        });
    }

    async execute(input: unknown): Promise<MaintenanceResponse> {
        const payload = validateMaintenanceRequest(input);
        const response = await this.open(
            'POST',
            '/execute',
            JSON.stringify(payload),
            JSON_TIMEOUT_MS,
            JSON_TIMEOUT_MS,
        );
        try {
            verifyUnencoded(response);
            const length = declaredLength(response);
            if (
                !/^application\/json(?:\s*;|$)/i.test(
                    String(response.headers['content-type'] ?? ''),
                ) ||
                (length !== undefined && length > MAX_JSON_RESPONSE)
            ) {
                throw new MaintenanceTransportError('Invalid maintenance response');
            }
            const chunks: Buffer[] = [];
            let bytes = 0;
            for await (const chunk of response) {
                const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                bytes += data.length;
                if (bytes > MAX_JSON_RESPONSE) {
                    throw new MaintenanceTransportError('Maintenance response too large');
                }
                chunks.push(data);
            }
            if (length !== undefined && bytes !== length) {
                throw new MaintenanceTransportError('Incomplete maintenance response');
            }
            return safeReply(
                JSON.parse(Buffer.concat(chunks).toString('utf8')),
                response.statusCode ?? 0,
            );
        } catch (error) {
            response.destroy();
            if (error instanceof MaintenanceTransportError) throw error;
            throw new MaintenanceTransportError('Invalid maintenance response');
        }
    }

    async download(input: unknown): Promise<MaintenanceDownload> {
        const id = validateBackupId(input);
        const response = await this.open(
            'GET',
            '/download/' + id,
            undefined,
            DOWNLOAD_TIMEOUT_MS,
            DOWNLOAD_IDLE_TIMEOUT_MS,
        );
        try {
            verifyUnencoded(response);
            if (response.statusCode === 404) throw new MaintenanceInputError('Backup not found');
            if (response.statusCode !== 200)
                throw new MaintenanceTransportError('Backup download failed');
            const byteLength = declaredLength(response);
            const disposition = response.headers['content-disposition'];
            const type = response.headers['content-type'];
            if (
                !byteLength ||
                byteLength > MAX_BACKUP_BYTES ||
                (type !== 'application/gzip' && type !== 'application/octet-stream') ||
                disposition !== 'attachment; filename="' + id + '"'
            ) {
                throw new MaintenanceTransportError('Invalid backup response');
            }
            return { stream: response, filename: id, byteLength };
        } catch (error) {
            response.destroy();
            throw error;
        }
    }
}
