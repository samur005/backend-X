import { MieruSettings } from '@prisma/client';

import { Injectable, Logger } from '@nestjs/common';

import type { INodeConnectionOpts } from '@common/axios/axios.interfaces';
import { AxiosService } from '@common/axios/axios.service';
import {
    disabledMieruSyncRequest,
    type INodeMieruSyncRequest,
    MIERU_INTEGRATION_KEY,
} from '@common/axios/mieru-node.contract';
import { fail, ok, TResult } from '@common/types';
import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';
import {
    GetMieruCommand,
    GetMieruUserLinkCommand,
    GetMieruUsersCommand,
    RestartMieruCommand,
    UpdateMieruCommand,
    UpsertMieruInstanceCommand,
    UpsertMieruUserCommand,
} from '@libs/contracts/commands';
import { ERRORS, INTERNAL_SQUADS_MODE } from '@libs/contracts/constants';

import { generatePassword, isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';
import { sidecarPayloadFingerprint } from '@modules/sidecar-traffic/sidecar-traffic';

import {
    DEFAULT_MIERU_LISTEN,
    DEFAULT_MIERU_REMARK,
    MIERU_MULTIPLEXING_VALUES,
    randomTrafficPatternSeed,
    validateMieruCredentials,
    validateMieruInstance,
    validateMieruSettings,
} from './mieru-config';
import {
    encodeTrafficPattern,
    renderMieruLink,
    shouldUseMieruHost,
    type IMieruLinkInput,
} from './mieru-links';
import { buildMieruSyncRequest } from './mieru-payload';
import { MieruRepository, MieruInstanceWithNode, MieruUserWithProfile } from './mieru.repository';

export { MIERU_INTEGRATION_KEY };

@Injectable()
export class MieruService {
    private readonly logger = new Logger(MieruService.name);

    /** mita payload fingerprint per node, last pushed by syncChangedNodes. */
    private readonly lastSynced = new Map<string, string>();

    constructor(
        private readonly repository: MieruRepository,
        private readonly axios: AxiosService,
    ) {}

    public async getView(): Promise<TResult<GetMieruCommand.Response['response']>> {
        try {
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_MIERU_ERROR);
        }
    }

    public async updateSettings(
        body: UpdateMieruCommand.Request,
    ): Promise<TResult<GetMieruCommand.Response['response']>> {
        try {
            const invalid = validateMieruSettings(body);
            if (invalid) {
                return fail(ERRORS.MIERU_INVALID_CONFIG.withMessage(invalid));
            }
            const { syncNodes, ...data } = body;
            await this.repository.updateSettings(data);
            if (syncNodes !== false) {
                await this.syncAssignedNodes();
            }
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_MIERU_ERROR);
        }
    }

    public async listInstances() {
        try {
            const instances = await this.repository.listInstances();
            return ok(instances.map((instance) => this.toInstanceView(instance)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_MIERU_ERROR);
        }
    }

    public async upsertInstance(
        body: UpsertMieruInstanceCommand.RequestBody,
    ): Promise<TResult<UpsertMieruInstanceCommand.Response['response']>> {
        try {
            const node = await this.repository.findNode(body.nodeUuid);
            if (!node) {
                return fail(ERRORS.MIERU_NODE_NOT_FOUND);
            }
            const invalid = validateMieruInstance(body);
            if (invalid) {
                return fail(ERRORS.MIERU_INVALID_CONFIG.withMessage(invalid));
            }
            const settings = await this.repository.getOrCreateSettings();
            const existing = await this.repository.findInstanceByNodeUuid(body.nodeUuid);
            const instance = await this.repository.upsertInstance(body.nodeUuid, {
                listen: body.listen ?? existing?.listen ?? DEFAULT_MIERU_LISTEN,
                listenPort: body.listenPort ?? existing?.listenPort ?? settings.defaultListenPort,
                transport: body.transport ?? existing?.transport ?? settings.defaultTransport,
                // A new listener gets its own random traffic pattern; null clears it.
                trafficPatternSeed:
                    body.trafficPatternSeed !== undefined
                        ? body.trafficPatternSeed
                        : existing
                          ? existing.trafficPatternSeed
                          : randomTrafficPatternSeed(),
                trafficPatternUnlockAll:
                    body.trafficPatternUnlockAll ?? existing?.trafficPatternUnlockAll ?? false,
                endpoint: body.endpoint ?? existing?.endpoint,
            });
            if (body.syncNode !== false) {
                await this.syncInstance(instance);
            }
            return ok(this.toInstanceView(instance));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_MIERU_ERROR);
        }
    }

    public async deleteInstance(nodeUuid: string): Promise<TResult<{ ok: boolean }>> {
        try {
            const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
            if (!instance) {
                return fail(ERRORS.MIERU_INSTANCE_NOT_FOUND);
            }
            await this.repository.deleteInstance(nodeUuid);
            if (!instance.node.isDisabled) {
                await this.axios.syncMieru(disabledMieruSyncRequest(), this.opts(instance.node));
            }
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_MIERU_ERROR);
        }
    }

    public async listUsers(): Promise<TResult<GetMieruUsersCommand.Response['response']>> {
        try {
            const rows = await this.repository.listUsers();
            return ok(rows.map((row) => this.toUserView(row)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_MIERU_ERROR);
        }
    }

    public async upsertUser(
        body: UpsertMieruUserCommand.RequestBody,
    ): Promise<TResult<UpsertMieruUserCommand.Response['response']>> {
        try {
            const panelUser = await this.repository.findPanelUser({
                userId: body.userId,
                username: body.username,
            });
            if (!panelUser) {
                return fail(ERRORS.MIERU_USER_NOT_FOUND);
            }
            const existing = await this.repository.findUser(panelUser.id);
            const password = body.rotatePassword
                ? generatePassword(16)
                : body.password || existing?.password || generatePassword(16);
            const invalid = validateMieruCredentials(panelUser.username, password);
            if (invalid) {
                return fail(ERRORS.MIERU_INVALID_CONFIG.withMessage(invalid));
            }
            const row = await this.repository.upsertUser(panelUser.id, {
                name: panelUser.username,
                password,
                enabled: body.enabled ?? existing?.enabled ?? true,
                grantedManually: true,
            });
            if (body.syncNodes !== false) {
                await this.syncAssignedNodes();
            }
            const links = await this.getPublicLinkViewsForUser(row.userId);
            return ok({ ...this.toUserView(row), links });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_MIERU_ERROR);
        }
    }

    public async deleteUser(userId: number): Promise<TResult<{ ok: boolean }>> {
        try {
            await this.repository.deleteUser(BigInt(userId));
            await this.syncAssignedNodes();
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_MIERU_ERROR);
        }
    }

    public async getUserLink(
        userId: number,
    ): Promise<TResult<GetMieruUserLinkCommand.Response['response']>> {
        try {
            const links = await this.getPublicLinkViewsForUser(BigInt(userId));
            return ok({ links });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_MIERU_ERROR);
        }
    }

    public async getPublicDocument(shortUuid: string): Promise<string | null> {
        const userId = await this.repository.findPanelUserIdByShortUuid(shortUuid);
        if (!userId) {
            return null;
        }
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return null;
        }
        const links = await this.getPublicLinkViewsForUser(userId);
        if (links.length === 0) {
            return null;
        }
        return JSON.stringify({
            remark: settings.remark || DEFAULT_MIERU_REMARK,
            profiles: links,
        });
    }

    public async getPublicLinksForUser(userId: bigint): Promise<string[]> {
        const views = await this.getPublicLinkViewsForUser(userId);
        return views.map((item) => item.uri);
    }

    /**
     * Same links as getPublicLinksForUser, each with the viewPosition of the panel
     * host it was built from (null for the raw-node fallback), so the subscription
     * can place them by viewPosition.
     */
    public async getPublicLinkEntriesForUser(userId: bigint): Promise<IOrderedSubscriptionEntry[]> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return [];
        }
        const row = await this.ensureSubscriptionAccess(userId);
        if (!row || !this.userIsActive(row)) {
            return [];
        }
        const inputs = await this.buildUserLinkInputs(settings, row);
        return inputs.flatMap((input) =>
            [renderMieruLink(input)]
                .map((link) => ({ link, viewPosition: input.viewPosition ?? null }))
                .filter((entry) => Boolean(entry.link)),
        );
    }

    public async getAdminSubscriptionPreview(): Promise<TResult<{ document: string }>> {
        try {
            const settings = await this.repository.getOrCreateSettings();
            const rows = await this.repository.listUsers();
            const profiles = [];
            for (const row of rows) {
                if (!this.userIsActive(row)) {
                    continue;
                }
                const links = await this.buildUserLinkInputs(settings, row);
                for (const input of links) {
                    profiles.push({
                        name: input.remark,
                        server: input.server,
                        port: input.port,
                        uri: this.maskUri(renderMieruLink(input)),
                    });
                }
            }
            return ok({
                document: JSON.stringify(
                    { remark: settings.remark || DEFAULT_MIERU_REMARK, profiles },
                    null,
                    2,
                ),
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_MIERU_ERROR);
        }
    }

    public async syncAccessFromSquads(requireNodeSuccess = false): Promise<void> {
        const squadUserIds = await this.repository.listUserIdsInMieruSquads();
        const squadSet = new Set(squadUserIds.map((id) => id.toString()));
        const autoGranted = await this.repository.listAutoGrantedUsers();

        for (const userId of squadUserIds) {
            const existing = await this.repository.findUser(userId);
            const panelUser =
                existing?.user ?? (await this.repository.findPanelUser({ userId: Number(userId) }));
            if (!panelUser) {
                continue;
            }
            if (!existing) {
                await this.repository.upsertUser(userId, {
                    name: panelUser.username,
                    password: generatePassword(16),
                    enabled: true,
                    grantedManually: false,
                });
                continue;
            }
            if (!existing.grantedManually && !existing.enabled) {
                await this.repository.upsertUser(userId, {
                    name: panelUser.username,
                    password: existing.password,
                    enabled: true,
                    grantedManually: false,
                });
            }
        }

        for (const row of autoGranted) {
            if (!squadSet.has(row.userId.toString()) && row.enabled) {
                await this.repository.upsertUser(row.userId, {
                    name: row.name,
                    password: row.password,
                    enabled: false,
                    grantedManually: false,
                });
            }
        }

        const results = await this.syncAssignedNodes();
        if (
            requireNodeSuccess &&
            results.some(
                (result) =>
                    result.error !== 'node is disabled' && (result.unreachable || result.error),
            )
        ) {
            throw new Error('mieru synchronization failed on one or more enabled nodes');
        }
    }

    public async getNodePayload(nodeUuid: string): Promise<INodeMieruSyncRequest | null> {
        const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
        if (!instance) {
            return null;
        }
        const settings = await this.repository.getOrCreateSettings();
        const users = await this.repository.listEnabledUsers();
        return buildMieruSyncRequest({ settings, instance, users });
    }

    public async restartAndStatus(): Promise<TResult<RestartMieruCommand.Response['response']>> {
        try {
            const view = await this.buildView();
            const nodes = await this.syncAssignedNodes();
            return ok({ ...view, nodes });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_MIERU_ERROR);
        }
    }

    public async nodeStatuses() {
        try {
            return ok(await this.collectNodeStatuses());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_MIERU_ERROR);
        }
    }

    /**
     * Cron (mirrors OlcrtcService.syncChangedNodes): push the mita payload to
     * every node whose payload changed since the last push, e.g. a user hit
     * the traffic limit or expired (LIMITED / EXPIRED users are not in the
     * payload) or was reset back to ACTIVE.
     */
    public async syncChangedNodes(): Promise<number> {
        const instances = await this.repository.listInstances();
        let pushed = 0;
        for (const instance of instances) {
            const node = instance.node;
            if (node.isDisabled) {
                continue;
            }
            const payload = (await this.getNodePayload(node.uuid)) ?? disabledMieruSyncRequest();
            const fingerprint = sidecarPayloadFingerprint(payload);
            if (this.lastSynced.get(node.uuid) === fingerprint) {
                continue;
            }
            const result = await this.axios.syncMieru(payload, this.opts(node));
            if (!result.isOk) {
                this.logger.debug(`mieru: sync ${node.name}: ${result.message ?? 'failed'}`);
                continue;
            }
            this.lastSynced.set(node.uuid, fingerprint);
            pushed++;
        }
        return pushed;
    }

    public async syncAssignedNodes() {
        const instances = await this.repository.listInstances();
        const results = [];
        for (const instance of instances) {
            results.push(await this.syncInstance(instance));
        }
        return results;
    }

    public async collectNodeStatuses() {
        const instances = await this.repository.listInstances();
        const out = [];
        for (const instance of instances) {
            const node = instance.node;
            const result = await this.axios.getMieruStatus(this.opts(node));
            if (!result.isOk) {
                out.push({
                    nodeUuid: node.uuid,
                    nodeName: node.name,
                    unreachable: true,
                    error: result.message ?? 'unreachable',
                });
                continue;
            }
            out.push({ nodeUuid: node.uuid, nodeName: node.name, ...result.response });
        }
        return out;
    }

    private async syncInstance(instance: MieruInstanceWithNode) {
        const node = instance.node;
        if (node.isDisabled) {
            return {
                nodeUuid: node.uuid,
                nodeName: node.name,
                error: 'node is disabled',
                unreachable: true,
            };
        }
        const payload = await this.getNodePayload(node.uuid);
        if (!payload) {
            return {
                nodeUuid: node.uuid,
                nodeName: node.name,
                error: 'no payload',
                unreachable: true,
            };
        }
        const result = await this.axios.syncMieru(payload, this.opts(node));
        if (!result.isOk) {
            return {
                nodeUuid: node.uuid,
                nodeName: node.name,
                error: result.message ?? 'sync failed',
                unreachable: true,
            };
        }
        return {
            nodeUuid: node.uuid,
            nodeName: node.name,
            running: result.response.running,
            pid: result.response.pid,
            error: result.response.error ?? undefined,
        };
    }

    private async getPublicLinkViewsForUser(userId: bigint) {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return [];
        }
        const row = await this.ensureSubscriptionAccess(userId);
        if (!row || !this.userIsActive(row)) {
            return [];
        }
        const inputs = await this.buildUserLinkInputs(settings, row);
        return inputs.map((input) => ({
            remark: input.remark ?? settings.remark ?? DEFAULT_MIERU_REMARK,
            server: input.server,
            port: input.port,
            uri: renderMieruLink(input),
        }));
    }

    private async ensureSubscriptionAccess(
        userId: bigint,
        existing?: MieruUserWithProfile | null,
    ): Promise<MieruUserWithProfile | null> {
        const row = existing ?? (await this.repository.findUser(userId));
        const inSquad = await this.userIsInMieruSquad(userId);
        if (!row) {
            if (!inSquad) {
                return null;
            }
            const panelUser = await this.repository.findPanelUser({ userId: Number(userId) });
            if (!panelUser) {
                return null;
            }
            return this.repository.upsertUser(userId, {
                name: panelUser.username,
                password: generatePassword(16),
                enabled: true,
                grantedManually: false,
            });
        }
        if (row.grantedManually) {
            return row;
        }
        if (inSquad) {
            if (!row.enabled) {
                return this.repository.upsertUser(userId, {
                    name: row.name,
                    password: row.password,
                    enabled: true,
                    grantedManually: false,
                });
            }
            return row;
        }
        return null;
    }

    private async userIsInMieruSquad(userId: bigint): Promise<boolean> {
        const ids = await this.repository.listUserIdsInMieruSquads();
        return ids.some((id) => id === userId);
    }

    private async buildUserLinkInputs(
        settings: MieruSettings,
        row: MieruUserWithProfile,
    ): Promise<IMieruLinkInput[]> {
        const hosts = await this.repository.listMieruHosts();
        const instances = await this.repository.listInstances();
        const byNode = new Map(instances.map((item) => [item.nodeUuid, item]));
        const userSquads = await this.repository.listUserSquads(row.userId);
        const squadUuids = new Set(userSquads.map((item) => item.internalSquad.uuid));
        const fromHosts: IMieruLinkInput[] = [];

        for (const host of hosts) {
            if (host.isDisabled || host.isHidden) {
                continue;
            }
            if (!this.hostVisibleToUser(host, squadUuids)) {
                continue;
            }
            if (host.nodes.length !== 1) {
                continue;
            }
            const bound = host.nodes[0];
            const instance = byNode.get(bound.nodeUuid);
            if (!instance || bound.node.isDisabled) {
                continue;
            }
            const server = this.resolveServer({
                hostAddress: host.address,
                endpoint: instance.endpoint,
                nodeAddress: bound.node.address,
            });
            const port = host.port || instance.listenPort;
            if (!server || !shouldUseMieruHost(server, port) || !row.password) {
                continue;
            }
            fromHosts.push({
                ...this.toLinkInput(settings, instance, row, server, port, host.remark),
                viewPosition: host.viewPosition,
            });
        }

        if (hosts.length > 0) {
            return fromHosts;
        }

        const fallback: IMieruLinkInput[] = [];
        for (const instance of instances) {
            if (instance.node.isDisabled) {
                continue;
            }
            const server = this.resolveServer({
                hostAddress: '',
                endpoint: instance.endpoint,
                nodeAddress: instance.node.address,
            });
            const port = instance.listenPort;
            if (!server || isPrivateOrLocalPeerHost(server) || !row.password) {
                continue;
            }
            fallback.push(
                this.toLinkInput(
                    settings,
                    instance,
                    row,
                    server,
                    port,
                    instance.node.name || settings.remark,
                ),
            );
        }
        return fallback;
    }

    private toLinkInput(
        settings: MieruSettings,
        instance: MieruInstanceWithNode,
        row: MieruUserWithProfile,
        server: string,
        port: number,
        remark: string,
    ): IMieruLinkInput {
        const input: IMieruLinkInput = {
            name: row.name,
            password: row.password,
            server,
            port,
            transport: instance.transport,
            remark: remark || instance.node.name || settings.remark || DEFAULT_MIERU_REMARK,
        };
        if (instance.trafficPatternSeed !== null) {
            input.trafficPattern = encodeTrafficPattern({
                seed: instance.trafficPatternSeed,
                unlockAll: instance.trafficPatternUnlockAll,
            });
        }
        if (settings.multiplexing) {
            input.multiplexing = settings.multiplexing;
        }
        return input;
    }

    private resolveServer(opts: {
        hostAddress: string;
        endpoint: string;
        nodeAddress: string;
    }): string {
        const host = opts.hostAddress.trim();
        if (host && !isPrivateOrLocalPeerHost(host)) {
            return host;
        }
        const endpoint = opts.endpoint.trim();
        if (endpoint && !isPrivateOrLocalPeerHost(endpoint)) {
            return endpoint;
        }
        const node = opts.nodeAddress.trim();
        if (node && !isPrivateOrLocalPeerHost(node)) {
            return node;
        }
        return '';
    }

    private hostVisibleToUser(
        host: {
            internalSquadsMode: string;
            internalSquads: { squadUuid: string }[];
        },
        squadUuids: Set<string>,
    ): boolean {
        const linked = host.internalSquads.map((item) => item.squadUuid);
        if (host.internalSquadsMode === INTERNAL_SQUADS_MODE.ALLOW_ONLY) {
            return linked.some((uuid) => squadUuids.has(uuid));
        }
        if (squadUuids.size === 0) {
            return true;
        }
        return [...squadUuids].some((uuid) => !linked.includes(uuid));
    }

    private userIsActive(row: MieruUserWithProfile): boolean {
        return row.enabled && row.user.status === 'ACTIVE';
    }

    private toUserView(row: MieruUserWithProfile) {
        return {
            userId: Number(row.userId),
            username: row.user.username,
            enabled: row.enabled,
            grantedManually: row.grantedManually,
            name: row.name,
            hasPassword: Boolean(row.password),
        };
    }

    private toInstanceView(instance: MieruInstanceWithNode) {
        return {
            uuid: instance.uuid,
            nodeUuid: instance.nodeUuid,
            nodeName: instance.node.name,
            nodeAddress: instance.node.address,
            listen: instance.listen,
            listenPort: instance.listenPort,
            transport: instance.transport === 'UDP' ? ('UDP' as const) : ('TCP' as const),
            trafficPatternSeed: instance.trafficPatternSeed,
            trafficPatternUnlockAll: instance.trafficPatternUnlockAll,
            endpoint: instance.endpoint,
            users: 0,
        };
    }

    private async buildView(): Promise<GetMieruCommand.Response['response']> {
        const settings = await this.repository.getOrCreateSettings();
        const instances = await this.repository.listInstances();
        const users = await this.repository.countUsers();
        return {
            config: {
                enabled: settings.enabled,
                remark: settings.remark,
                defaultListenPort: settings.defaultListenPort,
                defaultTransport:
                    settings.defaultTransport === 'UDP' ? ('UDP' as const) : ('TCP' as const),
                multiplexing: this.multiplexingView(settings.multiplexing),
                mtu: settings.mtu,
                userHintIsMandatory: settings.userHintIsMandatory,
            },
            status: {
                instances: instances.length,
                users,
                egress: 'direct' as const,
            },
            instances: instances.map((instance) => this.toInstanceView(instance)),
        };
    }

    private maskUri(uri: string): string {
        return uri.replace(/^(mierus:\/\/[^:@]*:)[^@]*@/, '$1****@');
    }

    private multiplexingView(value: string) {
        return (MIERU_MULTIPLEXING_VALUES as readonly string[]).includes(value)
            ? (value as (typeof MIERU_MULTIPLEXING_VALUES)[number])
            : ('' as const);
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
