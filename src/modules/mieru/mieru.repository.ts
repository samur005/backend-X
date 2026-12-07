import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { MieruInstances, MieruSettings, MieruUsers, Users } from '@prisma/client';

import { Injectable } from '@nestjs/common';

import { MIERU_DEFAULT_LISTEN_PORT } from './mieru-config';

const SETTINGS_ID = 1;

export type MieruUserWithProfile = MieruUsers & {
    user: Users;
};

export type MieruInstanceWithNode = MieruInstances & {
    node: {
        uuid: string;
        name: string;
        address: string;
        port: number | null;
        proxyUrl: string | null;
        isDisabled: boolean;
        id: bigint;
    };
};

@Injectable()
export class MieruRepository {
    constructor(private readonly prisma: TransactionHost<TransactionalAdapterPrisma>) {}

    public async getOrCreateSettings(): Promise<MieruSettings> {
        const existing = await this.prisma.tx.mieruSettings.findUnique({
            where: { id: SETTINGS_ID },
        });
        if (existing) {
            return existing;
        }
        return this.prisma.tx.mieruSettings.create({
            data: {
                id: SETTINGS_ID,
            },
        });
    }

    public async updateSettings(data: Partial<MieruSettings>): Promise<MieruSettings> {
        await this.getOrCreateSettings();
        return this.prisma.tx.mieruSettings.update({
            where: { id: SETTINGS_ID },
            data,
        });
    }

    public async listInstances(): Promise<MieruInstanceWithNode[]> {
        return this.prisma.tx.mieruInstances.findMany({
            include: {
                node: {
                    select: {
                        uuid: true,
                        name: true,
                        address: true,
                        port: true,
                        proxyUrl: true,
                        isDisabled: true,
                        id: true,
                    },
                },
            },
            orderBy: { createdAt: 'asc' },
        });
    }

    public async findInstanceByNodeUuid(nodeUuid: string): Promise<MieruInstanceWithNode | null> {
        return this.prisma.tx.mieruInstances.findUnique({
            where: { nodeUuid },
            include: {
                node: {
                    select: {
                        uuid: true,
                        name: true,
                        address: true,
                        port: true,
                        proxyUrl: true,
                        isDisabled: true,
                        id: true,
                    },
                },
            },
        });
    }

    public async findNode(nodeUuid: string) {
        return this.prisma.tx.nodes.findUnique({
            where: { uuid: nodeUuid },
            select: {
                uuid: true,
                name: true,
                address: true,
                port: true,
                proxyUrl: true,
                isDisabled: true,
                id: true,
            },
        });
    }

    public async upsertInstance(
        nodeUuid: string,
        data: Omit<Partial<MieruInstances>, 'uuid' | 'nodeUuid' | 'createdAt' | 'updatedAt'>,
    ): Promise<MieruInstanceWithNode> {
        return this.prisma.tx.mieruInstances.upsert({
            where: { nodeUuid },
            create: {
                nodeUuid,
                listen: data.listen ?? '0.0.0.0',
                listenPort: data.listenPort ?? MIERU_DEFAULT_LISTEN_PORT,
                transport: data.transport ?? 'TCP',
                trafficPatternSeed: data.trafficPatternSeed ?? null,
                trafficPatternUnlockAll: data.trafficPatternUnlockAll ?? false,
                endpoint: data.endpoint ?? '',
            },
            update: data,
            include: {
                node: {
                    select: {
                        uuid: true,
                        name: true,
                        address: true,
                        port: true,
                        proxyUrl: true,
                        isDisabled: true,
                        id: true,
                    },
                },
            },
        });
    }

    public async deleteInstance(nodeUuid: string): Promise<void> {
        await this.prisma.tx.mieruInstances.delete({ where: { nodeUuid } }).catch(() => undefined);
    }

    public async countUsers(): Promise<number> {
        return this.prisma.tx.mieruUsers.count();
    }

    public async listUsers(): Promise<MieruUserWithProfile[]> {
        return this.prisma.tx.mieruUsers.findMany({
            include: { user: true },
            orderBy: { userId: 'asc' },
        });
    }

    public async listEnabledUsers(): Promise<MieruUserWithProfile[]> {
        return this.prisma.tx.mieruUsers.findMany({
            // Only users who may connect now: a LIMITED (traffic), EXPIRED or
            // DISABLED panel user is left out of the node config.
            where: { enabled: true, user: { status: 'ACTIVE' } },
            include: { user: true },
            orderBy: { userId: 'asc' },
        });
    }

    public async findUser(userId: bigint): Promise<MieruUserWithProfile | null> {
        return this.prisma.tx.mieruUsers.findUnique({
            where: { userId },
            include: { user: true },
        });
    }

    public async upsertUser(
        userId: bigint,
        data: { name: string; password: string; enabled: boolean; grantedManually?: boolean },
    ) {
        return this.prisma.tx.mieruUsers.upsert({
            where: { userId },
            create: {
                userId,
                name: data.name,
                password: data.password,
                enabled: data.enabled,
                grantedManually: data.grantedManually ?? true,
            },
            update: {
                name: data.name,
                password: data.password,
                enabled: data.enabled,
                ...(data.grantedManually !== undefined
                    ? { grantedManually: data.grantedManually }
                    : {}),
            },
            include: { user: true },
        });
    }

    public async deleteUser(userId: bigint): Promise<void> {
        await this.prisma.tx.mieruUsers.delete({ where: { userId } }).catch(() => undefined);
    }

    public async findPanelUser(opts: { userId?: number; username?: string }) {
        if (opts.userId !== undefined) {
            return this.prisma.tx.users.findUnique({ where: { id: BigInt(opts.userId) } });
        }
        if (opts.username) {
            return this.prisma.tx.users.findUnique({ where: { username: opts.username } });
        }
        return null;
    }

    public async findPanelUserIdByShortUuid(shortUuid: string): Promise<bigint | null> {
        const user = await this.prisma.tx.users.findUnique({
            where: { shortUuid },
            select: { id: true },
        });
        return user?.id ?? null;
    }

    public async listUserIdsInMieruSquads(): Promise<bigint[]> {
        const rows = await this.prisma.tx.internalSquadMembers.findMany({
            where: {
                internalSquad: {
                    includeMieru: true,
                },
            },
            select: { userId: true },
            distinct: ['userId'],
        });
        return rows.map((row) => row.userId);
    }

    public async listAutoGrantedUsers(): Promise<MieruUserWithProfile[]> {
        return this.prisma.tx.mieruUsers.findMany({
            where: { grantedManually: false },
            include: { user: true },
        });
    }

    public async listMieruHosts() {
        return this.prisma.tx.hosts.findMany({
            where: { isMieru: true },
            include: {
                nodes: {
                    include: {
                        node: {
                            select: {
                                uuid: true,
                                name: true,
                                address: true,
                                isDisabled: true,
                            },
                        },
                    },
                },
                internalSquads: true,
            },
            orderBy: { viewPosition: 'asc' },
        });
    }

    public async listUserSquads(userId: bigint) {
        return this.prisma.tx.internalSquadMembers.findMany({
            where: { userId },
            select: {
                internalSquadUuid: true,
                internalSquad: {
                    select: {
                        uuid: true,
                        includeMieru: true,
                    },
                },
            },
        });
    }
}
