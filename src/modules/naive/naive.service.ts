import { NaiveSettings } from '@prisma/client';

import { Injectable, Logger } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';

import type { INodeConnectionOpts } from '@common/axios/axios.interfaces';
import { AxiosService } from '@common/axios/axios.service';
import type {
    INodeSingboxNaiveInbound,
    INodeSingboxSyncRequest,
} from '@common/axios/singbox-node.contract';
import { SINGBOX_INTEGRATION_KEY } from '@common/axios/singbox-node.contract';
import { fail, ok, TResult } from '@common/types';
import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';
import {
    GetNaiveCommand,
    GetNaiveUserLinkCommand,
    GetNaiveUsersCommand,
    RestartNaiveCommand,
    UpdateNaiveCommand,
    UpsertNaiveInstanceCommand,
    UpsertNaiveUserCommand,
} from '@libs/contracts/commands';
import { ERRORS, INTERNAL_SQUADS_MODE } from '@libs/contracts/constants';

import { GetAnytlsNodePayloadQuery } from '@modules/anytls/queries/get-anytls-node-payload.query';
import { generatePassword, isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';
import { reportedAutoCertDomain, resolveLinkSni } from '@modules/sidecar-traffic/auto-cert-domain';

import {
    DEFAULT_NAIVE_LISTEN,
    DEFAULT_NAIVE_REMARK,
    formatAlpn,
    naiveAutoDomains,
    parseAlpn,
    resolveCertSource,
    resolveInstanceLinkSelectValue,
    resolveInstanceLegacyLinkValue,
    resolveNaiveIncludeLegacyLink,
    resolveNaiveLinkSelect,
    resolveNaiveNetwork,
    validateCredentials,
    validateNaiveInstance,
    validateNaiveSettings,
} from './naive-config';
import {
    renderNaiveLinks,
    renderNaiveLinkUris,
    shouldUseNaiveHost,
    type INaiveLinkInput,
    type INaiveRenderedLink,
} from './naive-links';
import { buildNaiveSection } from './naive-payload';
import { NaiveRepository, NaiveInstanceWithNode, NaiveUserWithProfile } from './naive.repository';

export { SINGBOX_INTEGRATION_KEY };

@Injectable()
export class NaiveService {
    private readonly logger = new Logger(NaiveService.name);

    constructor(
        private readonly repository: NaiveRepository,
        private readonly axios: AxiosService,
        private readonly queryBus: QueryBus,
    ) {}

    public async getView(): Promise<TResult<GetNaiveCommand.Response['response']>> {
        try {
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_NAIVE_ERROR);
        }
    }

    public async updateSettings(
        body: UpdateNaiveCommand.Request,
    ): Promise<TResult<GetNaiveCommand.Response['response']>> {
        try {
            const invalid = validateNaiveSettings(body);
            if (invalid) {
                return fail(ERRORS.NAIVE_INVALID_CONFIG.withMessage(invalid));
            }
            const { syncNodes, certSource: _certSource, ...rest } = body;
            const data: Record<string, unknown> = { ...rest };
            if (body.defaultAlpn !== undefined) {
                data.defaultAlpn = formatAlpn(parseAlpn(body.defaultAlpn));
            }
            await this.repository.updateSettings(data);
            if (syncNodes !== false) {
                await this.syncAssignedNodes();
            }
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_NAIVE_ERROR);
        }
    }

    public async listInstances() {
        try {
            const settings = await this.repository.getOrCreateSettings();
            const instances = await this.repository.listInstances();
            return ok(instances.map((instance) => this.toInstanceView(settings, instance)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_NAIVE_ERROR);
        }
    }

    public async upsertInstance(
        body: UpsertNaiveInstanceCommand.RequestBody,
    ): Promise<TResult<UpsertNaiveInstanceCommand.Response['response']>> {
        try {
            const node = await this.repository.findNode(body.nodeUuid);
            if (!node) {
                return fail(ERRORS.NAIVE_NODE_NOT_FOUND);
            }
            const invalid = validateNaiveInstance(body);
            if (invalid) {
                return fail(ERRORS.NAIVE_INVALID_CONFIG.withMessage(invalid));
            }
            const settings = await this.repository.getOrCreateSettings();
            const existing = await this.repository.findInstanceByNodeUuid(body.nodeUuid);
            const certSource = resolveCertSource({
                certSource: body.certSource ?? existing?.certSource,
                certificatePem: body.certificatePem ?? existing?.certificatePem,
                keyPem: body.keyPem ?? existing?.keyPem,
                certificatePath: body.certificatePath ?? existing?.certificatePath,
                keyPath: body.keyPath ?? existing?.keyPath,
            });
            const instance = await this.repository.upsertInstance(body.nodeUuid, {
                listen: body.listen ?? existing?.listen ?? DEFAULT_NAIVE_LISTEN,
                listenPort: body.listenPort ?? existing?.listenPort ?? settings.defaultListenPort,
                network: body.network ?? existing?.network ?? '',
                quicCongestionControl:
                    body.quicCongestionControl ?? existing?.quicCongestionControl ?? '',
                linkSelect: body.linkSelect ?? existing?.linkSelect ?? '',
                includeLegacyLink: body.includeLegacyLink ?? existing?.includeLegacyLink ?? '',
                sni: body.sni ?? existing?.sni ?? settings.defaultSni,
                alpn:
                    body.alpn !== undefined
                        ? formatAlpn(parseAlpn(body.alpn))
                        : (existing?.alpn ?? settings.defaultAlpn),
                insecure: body.insecure ?? existing?.insecure ?? settings.defaultInsecure,
                certSource,
                certificatePem: body.certificatePem ?? existing?.certificatePem,
                keyPem: body.keyPem ?? existing?.keyPem,
                certificatePath: body.certificatePath ?? existing?.certificatePath,
                keyPath: body.keyPath ?? existing?.keyPath,
                endpoint: body.endpoint ?? existing?.endpoint,
            });
            if (body.syncNode !== false) {
                await this.syncInstance(instance);
            }
            return ok(this.toInstanceView(settings, instance));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_NAIVE_ERROR);
        }
    }

    public async deleteInstance(nodeUuid: string): Promise<TResult<{ ok: boolean }>> {
        try {
            const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
            if (!instance) {
                return fail(ERRORS.NAIVE_INSTANCE_NOT_FOUND);
            }
            await this.repository.deleteInstance(nodeUuid);
            if (!instance.node.isDisabled) {
                // The node's sing-box may still serve AnyTLS: send what is left, not "off".
                const remaining = (await this.getNodePayload(instance.node.uuid)) ?? {
                    enabled: false,
                    anytls: null,
                };
                await this.axios.syncSingbox(remaining, this.opts(instance.node));
            }
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_NAIVE_ERROR);
        }
    }

    public async listUsers(): Promise<TResult<GetNaiveUsersCommand.Response['response']>> {
        try {
            const rows = await this.repository.listUsers();
            return ok(rows.map((row) => this.toUserView(row)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_NAIVE_ERROR);
        }
    }

    public async upsertUser(
        body: UpsertNaiveUserCommand.RequestBody,
    ): Promise<TResult<UpsertNaiveUserCommand.Response['response']>> {
        try {
            const panelUser = await this.repository.findPanelUser({
                userId: body.userId,
                username: body.username,
            });
            if (!panelUser) {
                return fail(ERRORS.NAIVE_USER_NOT_FOUND);
            }
            const existing = await this.repository.findUser(panelUser.id);
            const password = body.rotatePassword
                ? generatePassword(16)
                : body.password || existing?.password || generatePassword(16);
            const invalidCredentials = validateCredentials(panelUser.username, password);
            if (invalidCredentials) {
                return fail(ERRORS.NAIVE_INVALID_CONFIG.withMessage(invalidCredentials));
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
            return fail(ERRORS.UPDATE_NAIVE_ERROR);
        }
    }

    public async deleteUser(userId: number): Promise<TResult<{ ok: boolean }>> {
        try {
            await this.repository.deleteUser(BigInt(userId));
            await this.syncAssignedNodes();
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_NAIVE_ERROR);
        }
    }

    public async getUserLink(
        userId: number,
    ): Promise<TResult<GetNaiveUserLinkCommand.Response['response']>> {
        try {
            const links = await this.getPublicLinkViewsForUser(BigInt(userId));
            return ok({ links });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_NAIVE_ERROR);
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
            remark: settings.remark || DEFAULT_NAIVE_REMARK,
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
            renderNaiveLinkUris(input)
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
                    for (const link of renderNaiveLinks(input)) {
                        profiles.push({
                            name: link.remark,
                            server: input.server,
                            port: input.port,
                            uri: this.maskUri(link.uri),
                        });
                    }
                }
            }
            return ok({
                document: JSON.stringify(
                    { remark: settings.remark || DEFAULT_NAIVE_REMARK, profiles },
                    null,
                    2,
                ),
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_NAIVE_ERROR);
        }
    }

    public async syncAccessFromSquads(requireNodeSuccess = false): Promise<void> {
        const squadUserIds = await this.repository.listUserIdsInNaiveSquads();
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
            throw new Error('naive synchronization failed on one or more enabled nodes');
        }
    }

    /** The naive section for one node (null: naive is off or has no inbound there). */
    public async getNodeInbound(nodeUuid: string): Promise<INodeSingboxNaiveInbound | null> {
        const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
        if (!instance) {
            return null;
        }
        const settings = await this.repository.getOrCreateSettings();
        const users = await this.repository.listEnabledUsers();
        const autoDomains =
            resolveCertSource(instance) === 'auto' ? await this.autoDomainsFor(instance) : [];
        return buildNaiveSection({ settings, instance, users, autoDomains });
    }

    /**
     * cert_source=auto: the names a certificate on the node may be issued
     * for: naive hosts bound to this node, the listener endpoint, then the
     * node address (IP literals are dropped; node-X matches SNI first).
     */
    private async autoDomainsFor(instance: NaiveInstanceWithNode): Promise<string[]> {
        const hosts = await this.repository.listNaiveHosts();
        const fromHosts = hosts
            .filter(
                (host) =>
                    !host.isDisabled &&
                    host.nodes.length === 1 &&
                    host.nodes[0]?.nodeUuid === instance.nodeUuid,
            )
            .map((host) => host.address);
        return naiveAutoDomains([...fromHosts, instance.endpoint, instance.node.address]);
    }

    /**
     * The whole sing-box payload of the node. AnyTLS owns the merge (it asks
     * for this module's section), so both modules always send the same thing.
     */
    public async getNodePayload(nodeUuid: string): Promise<INodeSingboxSyncRequest | null> {
        return this.queryBus.execute(new GetAnytlsNodePayloadQuery(nodeUuid));
    }

    public async restartAndStatus(): Promise<TResult<RestartNaiveCommand.Response['response']>> {
        try {
            const view = await this.buildView();
            const nodes = await this.syncAssignedNodes();
            return ok({ ...view, nodes });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_NAIVE_ERROR);
        }
    }

    public async nodeStatuses() {
        try {
            return ok(await this.collectNodeStatuses());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_NAIVE_ERROR);
        }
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
            const result = await this.axios.getSingboxStatus(this.opts(node));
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
            await this.rememberAutoCertDomain(
                node.uuid,
                reportedAutoCertDomain(result.response.inbounds?.naive),
            );
        }
        return out;
    }

    private async rememberAutoCertDomain(nodeUuid: string, domain: string): Promise<void> {
        try {
            await this.repository.setAutoCertDomain(nodeUuid, domain);
        } catch (error) {
            this.logger.debug(`naive: storing the auto certificate domain failed: ${error}`);
        }
    }

    /**
     * Cron (once a minute): read the sing-box status of nodes with a naive
     * listener on cert_source=auto and remember the certificate domain node-X
     * picked, so links can use it as the SNI (peer) when the listener SNI is empty.
     */
    public async refreshAutoCertDomains(): Promise<void> {
        const instances = await this.repository.listInstances();
        for (const instance of instances) {
            if (instance.node.isDisabled || resolveCertSource(instance) !== 'auto') {
                continue;
            }
            const result = await this.axios.getSingboxStatus(this.opts(instance.node));
            if (!result.isOk) {
                // Unreachable: keep the last reported domain.
                continue;
            }
            await this.rememberAutoCertDomain(
                instance.node.uuid,
                reportedAutoCertDomain(result.response.inbounds?.naive),
            );
        }
    }

    private async syncInstance(instance: NaiveInstanceWithNode) {
        const node = instance.node;
        if (node.isDisabled) {
            return {
                nodeUuid: node.uuid,
                nodeName: node.name,
                error: 'node is disabled',
                unreachable: true,
            };
        }
        // No payload = naive is off or has no user and AnyTLS has nothing here:
        // tell the node to stop rather than leave an old config running.
        const payload = (await this.getNodePayload(node.uuid)) ?? {
            enabled: false,
            anytls: null,
        };
        const result = await this.axios.syncSingbox(payload, this.opts(node));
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
        return inputs.flatMap((input) =>
            renderNaiveLinks(input).map((link: INaiveRenderedLink) => ({
                remark: link.remark || settings.remark || DEFAULT_NAIVE_REMARK,
                server: input.server,
                port: input.port,
                uri: link.uri,
            })),
        );
    }

    private async ensureSubscriptionAccess(
        userId: bigint,
        existing?: NaiveUserWithProfile | null,
    ): Promise<NaiveUserWithProfile | null> {
        const row = existing ?? (await this.repository.findUser(userId));
        const inSquad = await this.userIsInNaiveSquad(userId);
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

    private async userIsInNaiveSquad(userId: bigint): Promise<boolean> {
        const ids = await this.repository.listUserIdsInNaiveSquads();
        return ids.some((id) => id === userId);
    }

    private async buildUserLinkInputs(
        settings: NaiveSettings,
        row: NaiveUserWithProfile,
    ): Promise<INaiveLinkInput[]> {
        const hosts = await this.repository.listNaiveHosts();
        const instances = await this.repository.listInstances();
        const byNode = new Map(instances.map((item) => [item.nodeUuid, item]));
        const userSquads = await this.repository.listUserSquads(row.userId);
        const squadUuids = new Set(userSquads.map((item) => item.internalSquad.uuid));
        const fromHosts: INaiveLinkInput[] = [];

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
            if (!server || !shouldUseNaiveHost(server, port) || !row.password) {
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

        const fallback: INaiveLinkInput[] = [];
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
        settings: NaiveSettings,
        instance: NaiveInstanceWithNode,
        row: NaiveUserWithProfile,
        server: string,
        port: number,
        remark: string,
    ): INaiveLinkInput {
        // Manual SNI (listener, then settings default) wins. cert_source=auto with
        // no manual SNI: use the domain of the certificate node-X picked on this
        // node (last status). The address stays as is; only the SNI changes.
        const sni = resolveLinkSni({
            instanceSni: instance.sni,
            defaultSni: settings.defaultSni,
            certSource: resolveCertSource(instance),
            autoCertDomain: instance.autoCertDomain,
        });
        const alpn = instance.alpn.trim() || settings.defaultAlpn;
        const insecure = instance.insecure || settings.defaultInsecure;
        const source = resolveCertSource(instance);
        return {
            name: row.name,
            password: row.password,
            network: resolveNaiveNetwork(instance.network, settings.defaultNetwork),
            server,
            port,
            remark: remark || instance.node.name || settings.remark || DEFAULT_NAIVE_REMARK,
            tls: {
                sni,
                alpn: parseAlpn(alpn),
                insecure: insecure || source === 'self-signed',
            },
            linkSelect: resolveNaiveLinkSelect(instance.linkSelect, settings.defaultLinkSelect),
            includeLegacyLink: resolveNaiveIncludeLegacyLink(
                instance.includeLegacyLink,
                settings.defaultIncludeLegacyLink,
            ),
        };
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

    private userIsActive(row: NaiveUserWithProfile): boolean {
        return row.enabled && row.user.status === 'ACTIVE';
    }

    private toUserView(row: NaiveUserWithProfile) {
        return {
            userId: Number(row.userId),
            username: row.user.username,
            enabled: row.enabled,
            grantedManually: row.grantedManually,
            name: row.name,
            hasPassword: Boolean(row.password),
        };
    }

    private toInstanceView(settings: NaiveSettings, instance: NaiveInstanceWithNode) {
        const source = resolveCertSource(instance);
        const hasCertificate =
            source === 'files' ||
            Boolean(instance.certificatePem.trim() || settings.defaultCertificatePem.trim());
        return {
            uuid: instance.uuid,
            nodeUuid: instance.nodeUuid,
            nodeName: instance.node.name,
            nodeAddress: instance.node.address,
            listen: instance.listen,
            listenPort: instance.listenPort,
            network: resolveInstanceNetworkValue(instance.network),
            quicCongestionControl: resolveCongestionValue(instance.quicCongestionControl),
            sni: instance.sni,
            alpn: instance.alpn,
            insecure: instance.insecure,
            certSource: source,
            hasCertificate,
            certificatePath: instance.certificatePath,
            keyPath: instance.keyPath,
            autoCertDomain: instance.autoCertDomain,
            endpoint: instance.endpoint,
            users: 0,
            linkSelect: resolveInstanceLinkSelectValue(instance.linkSelect),
            includeLegacyLink: resolveInstanceLegacyLinkValue(instance.includeLegacyLink),
        };
    }

    private async buildView(): Promise<GetNaiveCommand.Response['response']> {
        const settings = await this.repository.getOrCreateSettings();
        const instances = await this.repository.listInstances();
        const users = await this.repository.countUsers();
        return {
            config: {
                enabled: settings.enabled,
                remark: settings.remark,
                defaultListenPort: settings.defaultListenPort,
                defaultNetwork: resolveNaiveNetwork(settings.defaultNetwork),
                defaultQuicCongestionControl: resolveCongestionValue(
                    settings.defaultQuicCongestionControl,
                ),
                defaultSni: settings.defaultSni,
                defaultAlpn: settings.defaultAlpn,
                defaultInsecure: settings.defaultInsecure,
                hasDefaultCertificate: Boolean(settings.defaultCertificatePem.trim()),
                defaultLinkSelect: resolveNaiveLinkSelect(settings.defaultLinkSelect),
                defaultIncludeLegacyLink: settings.defaultIncludeLegacyLink,
            },
            status: {
                instances: instances.length,
                users,
                egress: 'direct' as const,
            },
            instances: instances.map((instance) => this.toInstanceView(settings, instance)),
        };
    }

    private maskUri(uri: string): string {
        // http2:// carries the credentials as base64, naive+https:// and
        // naive+quic:// as userinfo. Hide both.
        return uri
            .replace(/^(naive\+(?:https|quic):\/\/)[^@]+@/, '$1****@')
            .replace(/^(http2:\/\/)[^?#]+/, '$1****');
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

function resolveInstanceNetworkValue(value: string): '' | 'both' | 'tcp' | 'udp' {
    return value === 'both' || value === 'tcp' || value === 'udp' ? value : '';
}

function resolveCongestionValue(value: string): '' | 'bbr' | 'cubic' | 'reno' {
    return value === 'bbr' || value === 'cubic' || value === 'reno' ? value : '';
}
