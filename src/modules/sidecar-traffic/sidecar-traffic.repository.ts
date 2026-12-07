import type { ISidecarTrafficBaseline, TSidecarTrafficProtocol } from './sidecar-traffic';

import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Prisma } from '@prisma/client';

import { Injectable } from '@nestjs/common';

const SETTINGS_ID = 1;

const NODE_SELECT = {
    id: true,
    uuid: true,
    name: true,
    address: true,
    port: true,
    proxyUrl: true,
    isDisabled: true,
} as const;

export type SidecarNodeRef = Prisma.NodesGetPayload<{ select: typeof NODE_SELECT }>;

/**
 * Traffic baselines per (protocol, user, node) plus the user / node usage
 * counters they feed. Mirrors the traffic part of OlcrtcRepository.
 * Combined Remnawave X work is AGPL-3.0-only.
 */
@Injectable()
export class SidecarTrafficRepository {
    constructor(private readonly prisma: TransactionHost<TransactionalAdapterPrisma>) {}

    /** Whether AnyTLS / naive / mieru is switched on (no settings row = off). */
    public async enabledProtocols(): Promise<Record<TSidecarTrafficProtocol, boolean>> {
        const [anytls, naive, mieru] = await Promise.all([
            this.prisma.tx.anyTlsSettings.findUnique({
                where: { id: SETTINGS_ID },
                select: { enabled: true },
            }),
            this.prisma.tx.naiveSettings.findUnique({
                where: { id: SETTINGS_ID },
                select: { enabled: true },
            }),
            this.prisma.tx.mieruSettings.findUnique({
                where: { id: SETTINGS_ID },
                select: { enabled: true },
            }),
        ]);
        return {
            anytls: Boolean(anytls?.enabled),
            naive: Boolean(naive?.enabled),
            mieru: Boolean(mieru?.enabled),
        };
    }

    /** Nodes running the sing-box sidecar (an AnyTLS instance or a naive inbound). */
    public async listSingboxNodes(): Promise<SidecarNodeRef[]> {
        return this.prisma.tx.nodes.findMany({
            where: {
                OR: [{ anytlsInstance: { isNot: null } }, { naiveInstance: { isNot: null } }],
            },
            select: NODE_SELECT,
            orderBy: { id: 'asc' },
        });
    }

    public async listMieruNodes(): Promise<SidecarNodeRef[]> {
        return this.prisma.tx.nodes.findMany({
            where: { mieruInstance: { isNot: null } },
            select: NODE_SELECT,
            orderBy: { id: 'asc' },
        });
    }

    /** Panel user id per sidecar user name (AnyTlsUsers / NaiveUsers / MieruUsers.name). */
    public async userIdsByName(
        protocol: TSidecarTrafficProtocol,
        names: string[],
    ): Promise<Map<string, bigint>> {
        const unique = [...new Set(names)].filter((name) => name.length > 0);
        if (unique.length === 0) {
            return new Map();
        }
        const select = { userId: true, name: true } as const;
        const where = { name: { in: unique } };
        let rows: { userId: bigint; name: string }[];
        if (protocol === 'anytls') {
            rows = await this.prisma.tx.anyTlsUsers.findMany({ where, select });
        } else if (protocol === 'naive') {
            rows = await this.prisma.tx.naiveUsers.findMany({ where, select });
        } else {
            rows = await this.prisma.tx.mieruUsers.findMany({ where, select });
        }
        return new Map(rows.map((row) => [row.name, row.userId]));
    }

    public async listBaselines(
        protocol: TSidecarTrafficProtocol,
        nodeId: bigint,
    ): Promise<ISidecarTrafficBaseline[]> {
        return this.prisma.tx.sidecarUserNodeTraffic.findMany({
            where: { protocol, nodeId },
            select: { userId: true, lastUpBytes: true, lastDownBytes: true },
        });
    }

    public async setBaseline(data: {
        protocol: TSidecarTrafficProtocol;
        userId: bigint;
        nodeId: bigint;
        lastUpBytes: bigint;
        lastDownBytes: bigint;
        addUp: bigint;
        addDown: bigint;
    }): Promise<void> {
        await this.prisma.tx.sidecarUserNodeTraffic.upsert({
            where: {
                protocol_userId_nodeId: {
                    protocol: data.protocol,
                    userId: data.userId,
                    nodeId: data.nodeId,
                },
            },
            create: {
                protocol: data.protocol,
                userId: data.userId,
                nodeId: data.nodeId,
                lastUpBytes: data.lastUpBytes,
                lastDownBytes: data.lastDownBytes,
                reportedUpBytes: data.addUp,
                reportedDownBytes: data.addDown,
            },
            update: {
                lastUpBytes: data.lastUpBytes,
                lastDownBytes: data.lastDownBytes,
                reportedUpBytes: { increment: data.addUp },
                reportedDownBytes: { increment: data.addDown },
            },
        });
    }

    public async addUserTraffic(userId: bigint, delta: bigint, nodeUuid?: string | null) {
        if (delta <= 0n) {
            return;
        }
        await this.prisma.tx.userTraffic.upsert({
            where: { id: userId },
            create: {
                id: userId,
                usedTrafficBytes: delta,
                lifetimeUsedTrafficBytes: delta,
                lastConnectedNodeUuid: nodeUuid ?? undefined,
                onlineAt: new Date(),
            },
            update: {
                usedTrafficBytes: { increment: delta },
                lifetimeUsedTrafficBytes: { increment: delta },
                lastConnectedNodeUuid: nodeUuid ?? undefined,
                onlineAt: new Date(),
            },
        });
    }

    public async addNodeUserUsage(nodeId: bigint, userId: bigint, delta: bigint) {
        if (delta <= 0n) {
            return;
        }
        const day = new Date();
        day.setUTCHours(0, 0, 0, 0);
        await this.prisma.tx.nodesUserUsageHistory.upsert({
            where: { nodeId_createdAt_userId: { nodeId, createdAt: day, userId } },
            create: { nodeId, userId, createdAt: day, totalBytes: delta },
            update: { totalBytes: { increment: delta } },
        });
    }
}
