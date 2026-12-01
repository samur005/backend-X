/**
 * Pure helpers for the olcRTC node payload and traffic. Combined Remnawave X
 * work is AGPL-3.0-only.
 */
import { createHash } from 'node:crypto';

import type {
    INodeOlcrtcInstance,
    INodeOlcrtcKeyEntry,
    INodeOlcrtcSyncRequest,
    TOlcrtcProvider,
} from '@common/axios/olcrtc-node.contract';

import { qwdttCounterDelta } from '../qwdtt/qwdtt-traffic';
import {
    isOlcrtcProvider,
    resolveOlcrtcTransport,
    sanitizeOlcrtcTransportOptions,
} from './olcrtc-links';

export interface IOlcrtcServerRow {
    enabled: boolean;
    provider: string;
    transport: string;
    roomId: string;
    autoGenerateRoom: boolean;
    jitsiInstance: string;
    authToken: string;
    dns: string;
    maxSessionDuration: string;
    dtlsProfile: string;
    statsPort: number;
    transportOptions: unknown;
    debug: boolean;
}

export interface IOlcrtcSettingsRow {
    enabled: boolean;
    defaultTransport: string;
    defaultJitsiInstance: string;
    dns: string;
    maxSessionDuration: string;
}

export interface IOlcrtcPeerRow {
    key: string;
    enabled: boolean;
    user: { id: bigint; status: string };
}

/** A key the node should accept: enabled and the user ACTIVE. */
/** Default Jitsi Meet host (meet.egovm.ru is gone: XMPP answers <host-unknown>). */
export const OLCRTC_DEFAULT_JITSI_INSTANCE = 'meet.mamba.group';
/** Known-dead hosts are ignored, so the node probes its live pool instead. */
export const OLCRTC_DEAD_JITSI_INSTANCES: readonly string[] = ['meet.egovm.ru'];

/**
 * The Jitsi host to send to the node: the server's own, else the global default,
 * skipping empty and known-dead hosts. Undefined lets the node pick from its pool.
 */
export function resolveOlcrtcJitsiInstance(
    serverInstance: string,
    defaultInstance: string,
): string | undefined {
    for (const raw of [serverInstance, defaultInstance]) {
        const host = raw.trim();
        if (host && !OLCRTC_DEAD_JITSI_INSTANCES.includes(host.toLowerCase())) {
            return host;
        }
    }
    return undefined;
}

export function olcrtcPeerIsLive(peer: IOlcrtcPeerRow): boolean {
    return peer.enabled && peer.user.status === 'ACTIVE';
}

/** Panel id sent to the node and echoed back by GET /node/olcrtc/traffic. */
export function olcrtcPeerId(userId: bigint): string {
    return userId.toString();
}

/**
 * StartXray internals.integrations.olcrtc and POST /node/olcrtc/sync body.
 * organizerToken is never part of it: only a one-off room generation call
 * carries that.
 */
export function buildOlcrtcNodePayload(input: {
    settings: IOlcrtcSettingsRow;
    nodeDisabled: boolean;
    server: IOlcrtcServerRow;
    peers: IOlcrtcPeerRow[];
}): INodeOlcrtcSyncRequest {
    const { settings, server } = input;
    const enabled = settings.enabled && server.enabled && !input.nodeDisabled;
    if (!enabled || !isOlcrtcProvider(server.provider)) {
        return { enabled: false, instance: null, keys: [] };
    }
    const provider: TOlcrtcProvider = server.provider;
    const { transport } = resolveOlcrtcTransport(
        provider,
        server.transport,
        settings.defaultTransport,
    );
    const options = sanitizeOlcrtcTransportOptions(server.transportOptions);
    const roomId = server.roomId.trim();
    const jitsiInstance = resolveOlcrtcJitsiInstance(
        server.jitsiInstance,
        settings.defaultJitsiInstance,
    );
    const maxSession = server.maxSessionDuration.trim() || settings.maxSessionDuration.trim();
    const dns = server.dns.trim() || settings.dns.trim();

    const instance: INodeOlcrtcInstance = {
        provider,
        ...(transport ? { transport } : {}),
        ...(roomId ? { roomId } : { autoGenerateRoom: server.autoGenerateRoom }),
        ...(provider === 'jitsi' && jitsiInstance ? { jitsiInstance } : {}),
        ...(server.authToken.trim() ? { authToken: server.authToken.trim() } : {}),
        ...(dns ? { dns } : {}),
        ...(maxSession ? { maxSessionDuration: maxSession } : {}),
        ...(server.dtlsProfile.trim() ? { dtlsProfile: server.dtlsProfile.trim() } : {}),
        statsPort: server.statsPort,
        ...(transport === 'vp8channel' && options.vp8 ? { vp8: options.vp8 } : {}),
        ...(transport === 'seichannel' && options.sei ? { sei: options.sei } : {}),
        ...(transport === 'videochannel' && options.video ? { video: options.video } : {}),
        ...(server.debug ? { debug: true } : {}),
    };

    const keys: INodeOlcrtcKeyEntry[] = input.peers
        .filter(olcrtcPeerIsLive)
        .map((peer) => ({ id: olcrtcPeerId(peer.user.id), key: peer.key }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    return { enabled: true, instance, keys };
}

/** Stable fingerprint of a payload, so the cron only re-syncs on change. */
export function olcrtcPayloadFingerprint(payload: INodeOlcrtcSyncRequest): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export interface IOlcrtcCounterInput {
    lastRxBytes: bigint | null;
    lastTxBytes: bigint | null;
}

/**
 * Bytes to charge for one (user, node). First sighting counts nothing (only
 * the baseline is stored); a counter that went down means olcrtc restarted on
 * that node and counts from zero. rx = client upload, tx = client download.
 */
export function olcrtcCounterDelta(
    prev: IOlcrtcCounterInput | null | undefined,
    cur: { rxBytes: number; txBytes: number },
): { rx: bigint; tx: bigint; total: bigint } {
    const curRx = BigInt(Math.max(0, Math.floor(cur.rxBytes)));
    const curTx = BigInt(Math.max(0, Math.floor(cur.txBytes)));
    if (!prev || prev.lastRxBytes === null || prev.lastTxBytes === null) {
        return { rx: 0n, tx: 0n, total: 0n };
    }
    const rx = qwdttCounterDelta({ up: prev.lastRxBytes, down: 0n }, { up: curRx, down: 0n });
    const tx = qwdttCounterDelta({ up: 0n, down: prev.lastTxBytes }, { up: 0n, down: curTx });
    return { rx, tx, total: rx + tx };
}

/** Same squad visibility rule as qWDTT / AWG hosts. */
export function olcrtcHostVisibleToUser(
    host: { internalSquadsMode: string; internalSquads: { squadUuid: string }[] },
    squadUuids: Set<string>,
): boolean {
    const linked = host.internalSquads.map((item) => item.squadUuid);
    if (host.internalSquadsMode === 'ALLOW_ONLY') {
        return linked.some((uuid) => squadUuids.has(uuid));
    }
    if (squadUuids.size === 0) {
        return true;
    }
    return [...squadUuids].some((uuid) => !linked.includes(uuid));
}
