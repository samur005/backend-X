/**
 * Pure helpers for the AWG node payload, access and traffic, kept free of
 * Nest/Prisma so they are unit-tested directly. Combined Remnawave X work is
 * AGPL-3.0-only.
 */

import { createHash } from 'node:crypto';

import type { INodeAwgPeerEntry, INodeAwgSyncRequest } from '@common/axios/awg-node.contract';

import { qwdttCounterDelta } from '../qwdtt/qwdtt-traffic';
import { IAwgObfuscation, pruneObfuscation } from './awg-version';

export interface IAwgInstanceRow extends IAwgObfuscation {
    listenPort: number;
    listen: string;
    privateKey: string;
    publicKey: string;
    subnet: string;
    mtu: number;
    dns: string;
    keepalive: number;
    allowedIps: string;
    endpoint: string;
    version: string;
}

export interface IAwgPeerRow {
    publicKey: string;
    presharedKey: string;
    address: string;
    enabled: boolean;
    bound: boolean;
    user: { status: string };
}

export function obfuscationOf(row: IAwgObfuscation): IAwgObfuscation {
    return {
        jc: row.jc,
        jmin: row.jmin,
        jmax: row.jmax,
        s1: row.s1,
        s2: row.s2,
        s3: row.s3,
        s4: row.s4,
        h1: row.h1,
        h2: row.h2,
        h3: row.h3,
        h4: row.h4,
        i1: row.i1,
        i2: row.i2,
        i3: row.i3,
        i4: row.i4,
        i5: row.i5,
        headerProtectionKey: row.headerProtectionKey,
        contentPaddingAddition: row.contentPaddingAddition,
        rekeyAfterTime: row.rekeyAfterTime,
        rekeyTimeout: row.rekeyTimeout,
        rejectAfterTime: row.rejectAfterTime,
        keepaliveTimeout: row.keepaliveTimeout,
        maxHandshakeAttempts: row.maxHandshakeAttempts,
        randomTrailers: row.randomTrailers,
        disableCookies: row.disableCookies,
    };
}

/** A peer the node should accept: bound to the instance, enabled, user ACTIVE. */
export function awgPeerIsLive(peer: IAwgPeerRow): boolean {
    return peer.bound && peer.enabled && peer.user.status === 'ACTIVE';
}

/**
 * StartXray internals.integrations.awg and POST /node/awg/sync body. Carries
 * the server private key and peer public keys + PSK + /32 only: client
 * private keys never leave the panel.
 */
export function buildAwgNodePayload(input: {
    enabled: boolean;
    nodeDisabled: boolean;
    instance: IAwgInstanceRow;
    peers: IAwgPeerRow[];
}): INodeAwgSyncRequest {
    const { instance } = input;
    const peers: INodeAwgPeerEntry[] = input.peers.filter(awgPeerIsLive).map((peer) => ({
        publicKey: peer.publicKey,
        ...(peer.presharedKey ? { presharedKey: peer.presharedKey } : {}),
        address: peer.address.trim().replace(/\/32$/, ''),
        enabled: true,
    }));
    const obfuscation = pruneObfuscation(obfuscationOf(instance), instance.version);
    return {
        enabled: input.enabled && !input.nodeDisabled,
        instance: {
            listenPort: instance.listenPort,
            ...(instance.listen ? { listen: instance.listen } : {}),
            privateKey: instance.privateKey,
            publicKey: instance.publicKey,
            subnet: instance.subnet,
            mtu: instance.mtu,
            dns: instance.dns,
            keepalive: instance.keepalive,
            allowedIps: instance.allowedIps,
            ...(instance.endpoint ? { endpoint: instance.endpoint } : {}),
            version: instance.version,
            obfuscation,
        },
        peers,
    };
}

/** Stable fingerprint of a payload, so the cron only re-syncs on change. */
export function awgPayloadFingerprint(payload: INodeAwgSyncRequest): string {
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** Same squad visibility rule as qWDTT hosts (QwdttService.hostVisibleToUser). */
export function awgHostVisibleToUser(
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

export interface IAwgCounterInput {
    lastRxBytes: bigint | null;
    lastTxBytes: bigint | null;
}

/**
 * Bytes to charge for one peer (one user on one node). Same rule as qWDTT
 * per-node traffic: first sighting counts nothing, a counter that went down
 * was reset and counts from zero. rx = client upload, tx = client download.
 */
export function awgCounterDelta(
    prev: IAwgCounterInput,
    cur: { rxBytes: number; txBytes: number },
): { rx: bigint; tx: bigint; total: bigint } {
    const curRx = BigInt(Math.max(0, Math.floor(cur.rxBytes)));
    const curTx = BigInt(Math.max(0, Math.floor(cur.txBytes)));
    if (prev.lastRxBytes === null || prev.lastTxBytes === null) {
        return { rx: 0n, tx: 0n, total: 0n };
    }
    const rx = qwdttCounterDelta({ up: prev.lastRxBytes, down: 0n }, { up: curRx, down: 0n });
    const tx = qwdttCounterDelta({ up: 0n, down: prev.lastTxBytes }, { up: 0n, down: curTx });
    return { rx, tx, total: rx + tx };
}
