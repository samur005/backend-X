import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { AnyTlsInstances, AnyTlsSettings, AnyTlsUsers, Users } from '@prisma/client';

import { Injectable } from '@nestjs/common';

import { DEFAULT_ANYTLS_PADDING_SCHEME, formatPaddingScheme } from './anytls-config';

const SETTINGS_ID = 1;

export type AnyTlsUserWithProfile = AnyTlsUsers & {
    user: Users;
};

export type AnyTlsInstanceWithNode = AnyTlsInstances & {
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
export class AnytlsRepository {
    constructor(private readonly prisma: TransactionHost<TransactionalAdapterPrisma>) {}

    public async getOrCreateSettings(): Promise<AnyTlsSettings> {
        const existing = await this.prisma.tx.anyTlsSettings.findUnique({
            where: { id: SETTINGS_ID },
        });
        if (existing) {
            return existing;
        }
        return this.prisma.tx.anyTlsSettings.create({
            data: {
                id: SETTINGS_ID,
                paddingScheme: formatPaddingScheme([...DEFAULT_ANYTLS_PADDING_SCHEME]),
            },
        });
    }

    public async updateSettings(data: Partial<AnyTlsSettings>): Promise<AnyTlsSettings> {
        await this.getOrCreateSettings();
        return this.prisma.tx.anyTlsSettings.update({
            where: { id: SETTINGS_ID },
            data,
        });
    }

    public async listInstances(): Promise<AnyTlsInstanceWithNode[]> {
        return this.prisma.tx.anyTlsInstances.findMany({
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

    public async findInstanceByNodeUuid(nodeUuid: string): Promise<AnyTlsInstanceWithNode | null> {
        return this.prisma.tx.anyTlsInstances.findUnique({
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
        await this.prisma.tx.anyTlsInstances.updateMany({
            where: { nodeUuid, autoCertDomain: { not: domain } },
            data: { autoCertDomain: domain },
        });
    }

    public async upsertInstance(
        nodeUuid: string,
        data: Omit<Partial<AnyTlsInstances>, 'uuid' | 'nodeUuid' | 'createdAt' | 'updatedAt'>,
    ): Promise<AnyTlsInstanceWithNode> {
        return this.prisma.tx.anyTlsInstances.upsert({
            where: { nodeUuid },
            create: {
                nodeUuid,
                listen: data.listen ?? '0.0.0.0',
                listenPort: data.listenPort ?? 56010,
                sni: data.sni ?? '',
                alpn: data.alpn ?? 'h2,http/1.1',
                insecure: data.insecure ?? false,
                certSource: data.certSource ?? 'self-signed',
                certificatePem: data.certificatePem ?? '',
                keyPem: data.keyPem ?? '',
                certificatePath: data.certificatePath ?? '',
                keyPath: data.keyPath ?? '',
                paddingScheme: data.paddingScheme ?? '',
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
        await this.prisma.tx.anyTlsInstances.delete({ where: { nodeUuid } }).catch(() => undefined);
    }

    public async countUsers(): Promise<number> {
        return this.prisma.tx.anyTlsUsers.count();
    }

    public async listUsers(): Promise<AnyTlsUserWithProfile[]> {
        return this.prisma.tx.anyTlsUsers.findMany({
            include: { user: true },
            orderBy: { userId: 'asc' },
        });
    }

    /** Nodes with an AnyTLS instance or a naive inbound (one sing-box sidecar each). */
    public async listSingboxNodes() {
        return this.prisma.tx.nodes.findMany({
            where: {
                OR: [{ anytlsInstance: { isNot: null } }, { naiveInstance: { isNot: null } }],
            },
            select: {
                id: true,
                uuid: true,
                name: true,
                address: true,
                port: true,
                proxyUrl: true,
                isDisabled: true,
            },
            orderBy: { id: 'asc' },
        });
    }

    public async listEnabledUsers(): Promise<AnyTlsUserWithProfile[]> {
        return this.prisma.tx.anyTlsUsers.findMany({
            // Only users who may connect now: a LIMITED (traffic), EXPIRED or
            // DISABLED panel user is left out of the node config.
            where: { enabled: true, user: { status: 'ACTIVE' } },
            include: { user: true },
            orderBy: { userId: 'asc' },
        });
    }

    public async findUser(userId: bigint): Promise<AnyTlsUserWithProfile | null> {
        return this.prisma.tx.anyTlsUsers.findUnique({
            where: { userId },
            include: { user: true },
        });
    }

    public async upsertUser(
        userId: bigint,
        data: { name: string; password: string; enabled: boolean; grantedManually?: boolean },
    ) {
        return this.prisma.tx.anyTlsUsers.upsert({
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
        await this.prisma.tx.anyTlsUsers.delete({ where: { userId } }).catch(() => undefined);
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

    public async listUserIdsInAnytlsSquads(): Promise<bigint[]> {
        const rows = await this.prisma.tx.internalSquadMembers.findMany({
            where: {
                internalSquad: {
                    includeAnytls: true,
                },
            },
            select: { userId: true },
            distinct: ['userId'],
        });
        return rows.map((row) => row.userId);
    }

    public async listAutoGrantedUsers(): Promise<AnyTlsUserWithProfile[]> {
        return this.prisma.tx.anyTlsUsers.findMany({
            where: { grantedManually: false },
            include: { user: true },
        });
    }

    public async listAnytlsHosts() {
        return this.prisma.tx.hosts.findMany({
            where: { isAnytls: true },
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
                        includeAnytls: true,
                    },
                },
            },
        });
    }
}
