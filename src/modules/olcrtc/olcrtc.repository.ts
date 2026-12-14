import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import {
    OlcrtcPeers,
    OlcrtcServers,
    OlcrtcSettings,
    OlcrtcUserNodeTraffic,
    Prisma,
} from '@prisma/client';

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

const USER_SELECT = {
    id: true,
    username: true,
    shortUuid: true,
    status: true,
} as const;

export type OlcrtcNodeRef = Prisma.NodesGetPayload<{ select: typeof NODE_SELECT }>;
export type OlcrtcUserRef = Prisma.UsersGetPayload<{ select: typeof USER_SELECT }>;

export type OlcrtcServerWithNode = OlcrtcServers & { node: OlcrtcNodeRef };
export type OlcrtcPeerWithUser = OlcrtcPeers & { user: OlcrtcUserRef };

/**
 * One settings row, one server per node, one key per user, one traffic
 * baseline per (user, node). Mirrors AwgRepository.
 */
@Injectable()
export class OlcrtcRepository {
    constructor(private readonly prisma: TransactionHost<TransactionalAdapterPrisma>) {}

    public async getOrCreateSettings(): Promise<OlcrtcSettings> {
        const existing = await this.prisma.tx.olcrtcSettings.findUnique({
            where: { id: SETTINGS_ID },
        });
        if (existing) {
            return existing;
        }
        return this.prisma.tx.olcrtcSettings.upsert({
            where: { id: SETTINGS_ID },
            create: { id: SETTINGS_ID },
            update: {},
        });
    }

    public async updateSettings(data: Prisma.OlcrtcSettingsUpdateInput): Promise<OlcrtcSettings> {
        await this.getOrCreateSettings();
        return this.prisma.tx.olcrtcSettings.update({ where: { id: SETTINGS_ID }, data });
    }

    /*
     * Servers
     */

    public async listServers(): Promise<OlcrtcServerWithNode[]> {
        return this.prisma.tx.olcrtcServers.findMany({
            include: { node: { select: NODE_SELECT } },
            orderBy: { createdAt: 'asc' },
        });
    }

    public async findServerByUuid(uuid: string): Promise<OlcrtcServerWithNode | null> {
        return this.prisma.tx.olcrtcServers.findUnique({
            where: { uuid },
            include: { node: { select: NODE_SELECT } },
        });
    }

    public async findServerByNodeUuid(nodeUuid: string): Promise<OlcrtcServerWithNode | null> {
        return this.prisma.tx.olcrtcServers.findUnique({
            where: { nodeUuid },
            include: { node: { select: NODE_SELECT } },
        });
    }

    public async createServer(
        data: Prisma.OlcrtcServersUncheckedCreateInput,
    ): Promise<OlcrtcServers> {
        return this.prisma.tx.olcrtcServers.create({ data });
    }

    public async updateServer(
        uuid: string,
        data: Prisma.OlcrtcServersUncheckedUpdateInput,
    ): Promise<OlcrtcServers> {
        return this.prisma.tx.olcrtcServers.update({ where: { uuid }, data });
    }

    public async deleteServer(uuid: string): Promise<void> {
        await this.prisma.tx.olcrtcServers.delete({ where: { uuid } });
    }

    public async findNodeByUuid(uuid: string): Promise<OlcrtcNodeRef | null> {
        return this.prisma.tx.nodes.findUnique({ where: { uuid }, select: NODE_SELECT });
    }

    /*
     * Keys (one per user)
     */

    /** Keys the nodes should accept: enabled key, ACTIVE user. */
    public async listLivePeers(): Promise<OlcrtcPeerWithUser[]> {
        return this.prisma.tx.olcrtcPeers.findMany({
            where: { enabled: true, user: { status: 'ACTIVE' } },
            include: { user: { select: USER_SELECT } },
            orderBy: { userId: 'asc' },
        });
    }

    public async findPeerByUserId(userId: bigint): Promise<OlcrtcPeerWithUser | null> {
        return this.prisma.tx.olcrtcPeers.findUnique({
            where: { userId },
            include: { user: { select: USER_SELECT } },
        });
    }

    public async listPeersPage(opts: {
        start: number;
        size: number;
        search?: string;
    }): Promise<{ total: number; peers: OlcrtcPeerWithUser[] }> {
        const search = opts.search?.trim();
        const where: Prisma.OlcrtcPeersWhereInput = search
            ? {
                  user: {
                      OR: [
                          { username: { contains: search, mode: 'insensitive' } },
                          { shortUuid: { contains: search } },
                      ],
                  },
              }
            : {};
        const [total, peers] = await Promise.all([
            this.prisma.tx.olcrtcPeers.count({ where }),
            this.prisma.tx.olcrtcPeers.findMany({
                where,
                include: { user: { select: USER_SELECT } },
                orderBy: { userId: 'asc' },
                skip: opts.start,
                take: opts.size,
            }),
        ]);
        return { total, peers };
    }

    public async countPeers(): Promise<{ total: number; live: number }> {
        const [total, live] = await Promise.all([
            this.prisma.tx.olcrtcPeers.count(),
            this.prisma.tx.olcrtcPeers.count({
                where: { enabled: true, user: { status: 'ACTIVE' } },
            }),
        ]);
        return { total, live };
    }

    /** User ids (any status) that have no key yet. */
    public async listUserIdsWithoutPeer(limit: number): Promise<bigint[]> {
        const rows = await this.prisma.tx.users.findMany({
            where: { olcrtcPeer: { is: null } },
            select: { id: true },
            orderBy: { id: 'asc' },
            take: limit,
        });
        return rows.map((row) => row.id);
    }

    public async createPeers(rows: { userId: bigint; key: string }[]): Promise<number> {
        if (rows.length === 0) {
            return 0;
        }
        const result = await this.prisma.tx.olcrtcPeers.createMany({
            data: rows,
            skipDuplicates: true,
        });
        return result.count;
    }

    public async updatePeer(
        userId: bigint,
        data: Prisma.OlcrtcPeersUncheckedUpdateInput,
    ): Promise<OlcrtcPeers> {
        return this.prisma.tx.olcrtcPeers.update({ where: { userId }, data });
    }

    public async listAllPeerUserIds(): Promise<bigint[]> {
        const rows = await this.prisma.tx.olcrtcPeers.findMany({
            select: { userId: true },
            orderBy: { userId: 'asc' },
        });
        return rows.map((row) => row.userId);
    }

    public async findUserById(userId: bigint): Promise<OlcrtcUserRef | null> {
        return this.prisma.tx.users.findUnique({ where: { id: userId }, select: USER_SELECT });
    }

    public async findUserByShortUuid(shortUuid: string) {
        return this.prisma.tx.users.findUnique({
            where: { shortUuid },
            select: {
                ...USER_SELECT,
                trafficLimitBytes: true,
                traffic: { select: { usedTrafficBytes: true } },
            },
        });
    }

    /*
     * Hosts / squads (subscription visibility, same rule as qWDTT / AWG)
     */

    public async listOlcrtcHosts() {
        return this.prisma.tx.hosts.findMany({
            where: { isOlcrtc: true },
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

    public async listUserSquadUuids(userId: bigint): Promise<string[]> {
        const rows = await this.prisma.tx.internalSquadMembers.findMany({
            where: { userId },
            select: { internalSquadUuid: true },
        });
        return rows.map((row) => row.internalSquadUuid);
    }

    public async listOlcrtcSquadUuids(): Promise<string[]> {
        const rows = await this.prisma.tx.internalSquads.findMany({
            where: { includeOlcrtc: true },
            select: { uuid: true },
        });
        return rows.map((row) => row.uuid);
    }

    /*
     * Traffic
     */

    public async listNodeTraffic(nodeId: bigint): Promise<OlcrtcUserNodeTraffic[]> {
        return this.prisma.tx.olcrtcUserNodeTraffic.findMany({ where: { nodeId } });
    }

    public async sumUserTraffic(userIds: bigint[]) {
        if (userIds.length === 0) {
            return [];
        }
        return this.prisma.tx.olcrtcUserNodeTraffic.groupBy({
            by: ['userId'],
            where: { userId: { in: userIds } },
            _sum: { reportedRxBytes: true, reportedTxBytes: true },
        });
    }

    public async setNodeTraffic(data: {
        userId: bigint;
        nodeId: bigint;
        lastRxBytes: bigint;
        lastTxBytes: bigint;
        addRx: bigint;
        addTx: bigint;
    }): Promise<void> {
        await this.prisma.tx.olcrtcUserNodeTraffic.upsert({
            where: { userId_nodeId: { userId: data.userId, nodeId: data.nodeId } },
            create: {
                userId: data.userId,
                nodeId: data.nodeId,
                lastRxBytes: data.lastRxBytes,
                lastTxBytes: data.lastTxBytes,
                reportedRxBytes: data.addRx,
                reportedTxBytes: data.addTx,
            },
            update: {
                lastRxBytes: data.lastRxBytes,
                lastTxBytes: data.lastTxBytes,
                reportedRxBytes: { increment: data.addRx },
                reportedTxBytes: { increment: data.addTx },
            },
        });
    }

    public async userExists(userId: bigint): Promise<boolean> {
        const row = await this.prisma.tx.users.findUnique({
            where: { id: userId },
            select: { id: true },
        });
        return row !== null;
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
