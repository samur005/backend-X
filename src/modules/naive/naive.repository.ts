import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { NaiveInstances, NaiveSettings, NaiveUsers, Users } from '@prisma/client';

import { Injectable } from '@nestjs/common';

const SETTINGS_ID = 1;

export type NaiveUserWithProfile = NaiveUsers & {
    user: Users;
};

export type NaiveInstanceWithNode = NaiveInstances & {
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
export class NaiveRepository {
    constructor(private readonly prisma: TransactionHost<TransactionalAdapterPrisma>) {}

    public async getOrCreateSettings(): Promise<NaiveSettings> {
        const existing = await this.prisma.tx.naiveSettings.findUnique({
            where: { id: SETTINGS_ID },
        });
        if (existing) {
            return existing;
        }
        return this.prisma.tx.naiveSettings.create({
            data: { id: SETTINGS_ID },
        });
    }

    public async updateSettings(data: Partial<NaiveSettings>): Promise<NaiveSettings> {
        await this.getOrCreateSettings();
        return this.prisma.tx.naiveSettings.update({
            where: { id: SETTINGS_ID },
            data,
        });
    }

    public async listInstances(): Promise<NaiveInstanceWithNode[]> {
        return this.prisma.tx.naiveInstances.findMany({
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

    public async findInstanceByNodeUuid(nodeUuid: string): Promise<NaiveInstanceWithNode | null> {
        return this.prisma.tx.naiveInstances.findUnique({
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

    /** cert_source=auto: remember the certificate domain node-X reported ('' = none). */
    public async setAutoCertDomain(nodeUuid: string, domain: string): Promise<void> {
        await this.prisma.tx.naiveInstances.updateMany({
            where: { nodeUuid, autoCertDomain: { not: domain } },
            data: { autoCertDomain: domain },
        });
    }

    public async upsertInstance(
        nodeUuid: string,
        data: Omit<Partial<NaiveInstances>, 'uuid' | 'nodeUuid' | 'createdAt' | 'updatedAt'>,
    ): Promise<NaiveInstanceWithNode> {
        return this.prisma.tx.naiveInstances.upsert({
            where: { nodeUuid },
            create: {
                nodeUuid,
                listen: data.listen ?? '0.0.0.0',
                listenPort: data.listenPort ?? 56012,
                network: data.network ?? '',
                quicCongestionControl: data.quicCongestionControl ?? '',
                linkSelect: data.linkSelect ?? '',
                includeLegacyLink: data.includeLegacyLink ?? '',
                sni: data.sni ?? '',
                alpn: data.alpn ?? '',
                insecure: data.insecure ?? false,
                certSource: data.certSource ?? 'auto',
                certificatePem: data.certificatePem ?? '',
                keyPem: data.keyPem ?? '',
                certificatePath: data.certificatePath ?? '',
                keyPath: data.keyPath ?? '',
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
        await this.prisma.tx.naiveInstances.delete({ where: { nodeUuid } }).catch(() => undefined);
    }

    public async countUsers(): Promise<number> {
        return this.prisma.tx.naiveUsers.count();
    }

    public async listUsers(): Promise<NaiveUserWithProfile[]> {
        return this.prisma.tx.naiveUsers.findMany({
            include: { user: true },
            orderBy: { userId: 'asc' },
        });
    }

    public async listEnabledUsers(): Promise<NaiveUserWithProfile[]> {
        return this.prisma.tx.naiveUsers.findMany({
            // Only users who may connect now: a LIMITED (traffic), EXPIRED or
            // DISABLED panel user is left out of the node config.
            where: { enabled: true, user: { status: 'ACTIVE' } },
            include: { user: true },
            orderBy: { userId: 'asc' },
        });
    }

    public async findUser(userId: bigint): Promise<NaiveUserWithProfile | null> {
        return this.prisma.tx.naiveUsers.findUnique({
            where: { userId },
            include: { user: true },
        });
    }

    public async upsertUser(
        userId: bigint,
        data: { name: string; password: string; enabled: boolean; grantedManually?: boolean },
    ) {
        return this.prisma.tx.naiveUsers.upsert({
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
        await this.prisma.tx.naiveUsers.delete({ where: { userId } }).catch(() => undefined);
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

    public async listUserIdsInNaiveSquads(): Promise<bigint[]> {
        const rows = await this.prisma.tx.internalSquadMembers.findMany({
            where: {
                internalSquad: {
                    includeNaive: true,
                },
            },
            select: { userId: true },
            distinct: ['userId'],
        });
        return rows.map((row) => row.userId);
    }

    public async listAutoGrantedUsers(): Promise<NaiveUserWithProfile[]> {
        return this.prisma.tx.naiveUsers.findMany({
            where: { grantedManually: false },
            include: { user: true },
        });
    }

    public async listNaiveHosts() {
        return this.prisma.tx.hosts.findMany({
            where: { isNaive: true },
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
                        includeNaive: true,
                    },
                },
            },
        });
    }
}
