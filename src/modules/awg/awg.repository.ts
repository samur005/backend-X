import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { AwgInstances, AwgPeers, AwgSettings, Prisma, Users } from '@prisma/client';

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

export type AwgNodeRef = Prisma.NodesGetPayload<{ select: typeof NODE_SELECT }>;

export type AwgInstanceWithNode = AwgInstances & {
    node: AwgNodeRef;
    _count: { peers: number };
};

export type AwgPeerWithRefs = AwgPeers & {
    user: Users;
    instance: AwgInstances & { node: AwgNodeRef };
};

/**
 * Mirrors QwdttRepository. One settings row, one instance per node, one peer
 * per (user, instance).
 */
@Injectable()
export class AwgRepository {
    constructor(private readonly prisma: TransactionHost<TransactionalAdapterPrisma>) {}

    public async getOrCreateSettings(): Promise<AwgSettings> {
        const existing = await this.prisma.tx.awgSettings.findUnique({
            where: { id: SETTINGS_ID },
        });
        if (existing) {
            return existing;
        }
        return this.prisma.tx.awgSettings.create({ data: { id: SETTINGS_ID } });
    }

    public async updateSettings(data: Partial<AwgSettings>): Promise<AwgSettings> {
        await this.getOrCreateSettings();
        return this.prisma.tx.awgSettings.update({ where: { id: SETTINGS_ID }, data });
    }

    /*
     * Instances
     */

    public async listInstances(): Promise<AwgInstanceWithNode[]> {
        return this.prisma.tx.awgInstances.findMany({
            include: { node: { select: NODE_SELECT }, _count: { select: { peers: true } } },
            orderBy: { createdAt: 'asc' },
        });
    }

    public async findInstanceByNodeUuid(nodeUuid: string): Promise<AwgInstanceWithNode | null> {
        return this.prisma.tx.awgInstances.findUnique({
            where: { nodeUuid },
            include: { node: { select: NODE_SELECT }, _count: { select: { peers: true } } },
        });
    }

    public async createInstance(
        data: Prisma.AwgInstancesUncheckedCreateInput,
    ): Promise<AwgInstances> {
        return this.prisma.tx.awgInstances.create({ data });
    }

    public async updateInstance(
        uuid: string,
        data: Prisma.AwgInstancesUncheckedUpdateInput,
    ): Promise<AwgInstances> {
        return this.prisma.tx.awgInstances.update({ where: { uuid }, data });
    }

    public async deleteInstanceByNodeUuid(nodeUuid: string): Promise<void> {
        await this.prisma.tx.awgInstances.delete({ where: { nodeUuid } }).catch(() => undefined);
    }

    public async findNodeByUuid(uuid: string): Promise<AwgNodeRef | null> {
        return this.prisma.tx.nodes.findUnique({ where: { uuid }, select: NODE_SELECT });
    }

    /*
     * Peers
     */

    public async listPeers(): Promise<AwgPeerWithRefs[]> {
        return this.prisma.tx.awgPeers.findMany({
            include: { user: true, instance: { include: { node: { select: NODE_SELECT } } } },
            orderBy: [{ userId: 'asc' }, { createdAt: 'asc' }],
        });
    }

    public async listPeersByInstance(instanceUuid: string): Promise<AwgPeerWithRefs[]> {
        return this.prisma.tx.awgPeers.findMany({
            where: { instanceUuid },
            include: { user: true, instance: { include: { node: { select: NODE_SELECT } } } },
            orderBy: { address: 'asc' },
        });
    }

    public async listPeersByUser(userId: bigint): Promise<AwgPeerWithRefs[]> {
        return this.prisma.tx.awgPeers.findMany({
            where: { userId },
            include: { user: true, instance: { include: { node: { select: NODE_SELECT } } } },
            orderBy: { createdAt: 'asc' },
        });
    }

    public async listAddresses(instanceUuid: string): Promise<string[]> {
        const rows = await this.prisma.tx.awgPeers.findMany({
            where: { instanceUuid },
            select: { address: true },
        });
        return rows.map((row) => row.address);
    }

    public async createPeer(data: Prisma.AwgPeersUncheckedCreateInput): Promise<AwgPeers> {
        return this.prisma.tx.awgPeers.create({ data });
    }

    public async updatePeer(
        uuid: string,
        data: Prisma.AwgPeersUncheckedUpdateInput,
    ): Promise<AwgPeers> {
        return this.prisma.tx.awgPeers.update({ where: { uuid }, data });
    }

    public async updatePeersByUser(
        userId: bigint,
        data: Prisma.AwgPeersUncheckedUpdateManyInput,
    ): Promise<void> {
        await this.prisma.tx.awgPeers.updateMany({ where: { userId }, data });
    }

    public async deletePeersByUser(userId: bigint): Promise<void> {
        await this.prisma.tx.awgPeers.deleteMany({ where: { userId } });
    }

    /*
     * Access (mirrors qWDTT squads / manual grants)
     */

    public async listUserIdsInAwgSquads(): Promise<bigint[]> {
        const rows = await this.prisma.tx.internalSquadMembers.findMany({
            where: { internalSquad: { includeAwg: true } },
            select: { userId: true },
            distinct: ['userId'],
        });
        return rows.map((row) => row.userId);
    }

    public async listUserSquads(userId: bigint) {
        return this.prisma.tx.internalSquadMembers.findMany({
            where: { userId },
            select: {
                internalSquadUuid: true,
                internalSquad: { select: { uuid: true, includeAwg: true } },
            },
        });
    }

    public async listAwgHosts() {
        return this.prisma.tx.hosts.findMany({
            where: { isAwg: true },
            include: {
                nodes: {
                    include: {
                        node: {
                            select: { uuid: true, name: true, address: true, isDisabled: true },
                        },
                    },
                },
                internalSquads: true,
            },
            orderBy: { viewPosition: 'asc' },
        });
    }

    public async findPanelUserIdByShortUuid(shortUuid: string): Promise<bigint | null> {
        const user = await this.prisma.tx.users.findUnique({
            where: { shortUuid },
            select: { id: true },
        });
        return user?.id ?? null;
    }

    public async findUserById(userId: bigint): Promise<Users | null> {
        return this.prisma.tx.users.findUnique({ where: { id: userId } });
    }

    public async findUserByUsernameOrId(opts: {
        userId?: number;
        username?: string;
    }): Promise<Users | null> {
        if (opts.userId !== undefined) {
            return this.prisma.tx.users.findUnique({ where: { id: BigInt(opts.userId) } });
        }
        if (opts.username) {
            return this.prisma.tx.users.findUnique({ where: { username: opts.username } });
        }
        return null;
    }

    /*
     * Traffic (same tables qWDTT charges)
     */

    public async setPeerCounters(
        uuid: string,
        data: {
            lastRxBytes: bigint;
            lastTxBytes: bigint;
            addRx: bigint;
            addTx: bigint;
            lastHandshakeAt: Date | null;
        },
    ): Promise<void> {
        await this.prisma.tx.awgPeers.update({
            where: { uuid },
            data: {
                lastRxBytes: data.lastRxBytes,
                lastTxBytes: data.lastTxBytes,
                reportedRxBytes: { increment: data.addRx },
                reportedTxBytes: { increment: data.addTx },
                ...(data.lastHandshakeAt ? { lastHandshakeAt: data.lastHandshakeAt } : {}),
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
