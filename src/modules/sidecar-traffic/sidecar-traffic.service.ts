import { Injectable, Logger } from '@nestjs/common';

import type { INodeConnectionOpts } from '@common/axios/axios.interfaces';
import { AxiosService } from '@common/axios/axios.service';

import {
    type ISidecarTrafficEntry,
    planSidecarTraffic,
    type TSidecarTrafficProtocol,
} from './sidecar-traffic';
import { type SidecarNodeRef, SidecarTrafficRepository } from './sidecar-traffic.repository';

/**
 * Cron side of AnyTLS / naive / mieru traffic: poll GET /node/singbox/traffic
 * and GET /node/mieru/traffic, charge positive per-(user, node) deltas to the
 * user's usedTrafficBytes (so traffic limits apply) and to the per-node user
 * usage history. Mirrors OlcrtcService.collectTraffic.
 * Combined Remnawave X work is AGPL-3.0-only.
 */
@Injectable()
export class SidecarTrafficService {
    private readonly logger = new Logger(SidecarTrafficService.name);
    private readonly warnedNoStats = new Set<string>();

    constructor(
        private readonly repository: SidecarTrafficRepository,
        private readonly axios: AxiosService,
    ) {}

    public async collectTraffic(): Promise<void> {
        const enabled = await this.repository.enabledProtocols();
        if (enabled.anytls || enabled.naive) {
            await this.collectSingbox(enabled.anytls, enabled.naive);
        }
        if (enabled.mieru) {
            await this.collectMieru();
        }
    }

    private async collectSingbox(anytls: boolean, naive: boolean): Promise<void> {
        const nodes = await this.repository.listSingboxNodes();
        for (const node of nodes) {
            if (node.isDisabled) {
                continue;
            }
            const result = await this.axios.getSingboxTraffic(this.opts(node));
            if (!result.isOk) {
                this.logger.debug(
                    `sing-box: traffic from ${node.name}: ${result.message ?? 'failed'}`,
                );
                continue;
            }
            if (result.response.statsSupported === false) {
                if (!this.warnedNoStats.has(node.uuid)) {
                    this.warnedNoStats.add(node.uuid);
                    this.logger.warn(
                        `sing-box on ${node.name} has no V2Ray API stats (with_v2ray_api): AnyTLS/naive traffic is not counted there`,
                    );
                }
                continue;
            }
            this.warnedNoStats.delete(node.uuid);
            const users = result.response.users ?? [];
            if (anytls) {
                await this.charge(
                    'anytls',
                    node,
                    users.filter((entry) => entry.protocol === 'anytls'),
                );
            }
            if (naive) {
                await this.charge(
                    'naive',
                    node,
                    users.filter((entry) => entry.protocol === 'naive'),
                );
            }
        }
    }

    private async collectMieru(): Promise<void> {
        const nodes = await this.repository.listMieruNodes();
        for (const node of nodes) {
            if (node.isDisabled) {
                continue;
            }
            const result = await this.axios.getMieruTraffic(this.opts(node));
            if (!result.isOk) {
                this.logger.debug(
                    `mieru: traffic from ${node.name}: ${result.message ?? 'failed'}`,
                );
                continue;
            }
            await this.charge('mieru', node, result.response.users ?? []);
        }
    }

    private async charge(
        protocol: TSidecarTrafficProtocol,
        node: SidecarNodeRef,
        entries: ISidecarTrafficEntry[],
    ): Promise<void> {
        if (entries.length === 0) {
            return;
        }
        const userIdByName = await this.repository.userIdsByName(
            protocol,
            entries.map((entry) => entry.name),
        );
        if (userIdByName.size === 0) {
            return;
        }
        const baselines = await this.repository.listBaselines(protocol, node.id);
        const plan = planSidecarTraffic({ entries, userIdByName, baselines });
        for (const item of plan) {
            if (item.total > 0n) {
                await this.repository.addUserTraffic(item.userId, item.total, node.uuid);
                await this.repository.addNodeUserUsage(node.id, item.userId, item.total);
            }
            await this.repository.setBaseline({
                protocol,
                userId: item.userId,
                nodeId: node.id,
                lastUpBytes: item.curUp,
                lastDownBytes: item.curDown,
                addUp: item.addUp,
                addDown: item.addDown,
            });
        }
    }

    private opts(node: {
        address: string;
        port: number | null;
        proxyUrl: string | null;
    }): INodeConnectionOpts {
        return {
            address: node.address,
            port: node.port ?? 0,
            proxyUrl: node.proxyUrl,
        };
    }
}
