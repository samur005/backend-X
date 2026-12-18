import { AnyTlsSettings } from '@prisma/client';

import { Injectable, Logger } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';

import type { INodeConnectionOpts } from '@common/axios/axios.interfaces';
import { AxiosService } from '@common/axios/axios.service';
import type { INodeSingboxSyncRequest } from '@common/axios/singbox-node.contract';
import { SINGBOX_INTEGRATION_KEY } from '@common/axios/singbox-node.contract';
import { fail, ok, TResult } from '@common/types';
import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';
import {
    GetAnytlsCommand,
    GetAnytlsUserLinkCommand,
    GetAnytlsUsersCommand,
    RestartAnytlsCommand,
    UpdateAnytlsCommand,
    UpsertAnytlsInstanceCommand,
    UpsertAnytlsUserCommand,
} from '@libs/contracts/commands';
import { ERRORS, INTERNAL_SQUADS_MODE } from '@libs/contracts/constants';

import { mergeSingboxPayload } from '@modules/naive/naive-payload';
import { GetNaiveInboundQuery } from '@modules/naive/queries/get-naive-inbound.query';
import { generatePassword, isPrivateOrLocalPeerHost } from '@modules/qwdtt/qwdtt-links';
import { reportedAutoCertDomain, resolveLinkSni } from '@modules/sidecar-traffic/auto-cert-domain';
import { sidecarPayloadFingerprint } from '@modules/sidecar-traffic/sidecar-traffic';

import {
    DEFAULT_ANYTLS_LISTEN,
    DEFAULT_ANYTLS_REMARK,
    formatAlpn,
    formatPaddingScheme,
    parseAlpn,
    parsePaddingScheme,
    resolveCertSource,
    anytlsAutoDomains,
    validateAnytlsInstance,
    validateAnytlsSettings,
} from './anytls-config';
import { renderAnytlsLink, shouldUseAnytlsHost, type IAnytlsLinkInput } from './anytls-links';
import { buildSingboxSyncRequest } from './anytls-payload';
import {
    AnytlsRepository,
    AnyTlsInstanceWithNode,
    AnyTlsUserWithProfile,
} from './anytls.repository';

export { SINGBOX_INTEGRATION_KEY };

@Injectable()
export class AnytlsService {
    private readonly logger = new Logger(AnytlsService.name);

    /** sing-box payload fingerprint per node, last pushed by syncChangedNodes. */
    private readonly lastSynced = new Map<string, string>();

    constructor(
        private readonly repository: AnytlsRepository,
        private readonly axios: AxiosService,
        private readonly queryBus: QueryBus,
    ) {}

    public async getView(): Promise<TResult<GetAnytlsCommand.Response['response']>> {
        try {
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ANYTLS_ERROR);
        }
    }

    public async updateSettings(
        body: UpdateAnytlsCommand.Request,
    ): Promise<TResult<GetAnytlsCommand.Response['response']>> {
        try {
            const invalid = validateAnytlsSettings(body);
            if (invalid) {
                return fail(ERRORS.ANYTLS_INVALID_CONFIG.withMessage(invalid));
            }
            const { syncNodes, certSource: _certSource, ...rest } = body;
            const data: Record<string, unknown> = { ...rest };
            if (body.paddingScheme !== undefined) {
                data.paddingScheme = formatPaddingScheme(parsePaddingScheme(body.paddingScheme));
            }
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
            return fail(ERRORS.UPDATE_ANYTLS_ERROR);
        }
    }

    public async listInstances() {
        try {
            const settings = await this.repository.getOrCreateSettings();
            const instances = await this.repository.listInstances();
            return ok(instances.map((instance) => this.toInstanceView(settings, instance)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ANYTLS_ERROR);
        }
    }

    public async upsertInstance(
        body: UpsertAnytlsInstanceCommand.RequestBody,
    ): Promise<TResult<UpsertAnytlsInstanceCommand.Response['response']>> {
        try {
            const node = await this.repository.findNode(body.nodeUuid);
            if (!node) {
                return fail(ERRORS.ANYTLS_NODE_NOT_FOUND);
            }
            const settings = await this.repository.getOrCreateSettings();
            const existing = await this.repository.findInstanceByNodeUuid(body.nodeUuid);
            // A stored instance PEM or the global default PEM satisfies cert_source=pem,
            // the same fallback the node payload uses.
            const invalid = validateAnytlsInstance(body, {
                certificatePem: existing?.certificatePem || settings.defaultCertificatePem,
                keyPem: existing?.keyPem || settings.defaultKeyPem,
                certificatePath: existing?.certificatePath,
                keyPath: existing?.keyPath,
            });
            if (invalid) {
                return fail(ERRORS.ANYTLS_INVALID_CONFIG.withMessage(invalid));
            }
            const certSource = resolveCertSource({
                certSource: body.certSource ?? existing?.certSource,
                certificatePem: body.certificatePem ?? existing?.certificatePem,
                keyPem: body.keyPem ?? existing?.keyPem,
                certificatePath: body.certificatePath ?? existing?.certificatePath,
                keyPath: body.keyPath ?? existing?.keyPath,
            });
            const instance = await this.repository.upsertInstance(body.nodeUuid, {
                listen: body.listen ?? existing?.listen ?? DEFAULT_ANYTLS_LISTEN,
                listenPort: body.listenPort ?? existing?.listenPort ?? settings.defaultListenPort,
                sni: body.sni ?? existing?.sni ?? settings.defaultSni,
                alpn: body.alpn ?? existing?.alpn ?? settings.defaultAlpn,
                insecure: body.insecure ?? existing?.insecure ?? settings.defaultInsecure,
                certSource,
                certificatePem: body.certificatePem ?? existing?.certificatePem,
                keyPem: body.keyPem ?? existing?.keyPem,
                certificatePath: body.certificatePath ?? existing?.certificatePath,
                keyPath: body.keyPath ?? existing?.keyPath,
                paddingScheme:
                    body.paddingScheme !== undefined
                        ? formatPaddingScheme(parsePaddingScheme(body.paddingScheme))
                        : existing?.paddingScheme,
                endpoint: body.endpoint ?? existing?.endpoint,
            });
            if (body.syncNode !== false) {
                await this.syncInstance(instance);
            }
            return ok(this.toInstanceView(settings, instance));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_ANYTLS_ERROR);
        }
    }

    public async deleteInstance(nodeUuid: string): Promise<TResult<{ ok: boolean }>> {
        try {
            const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
            if (!instance) {
                return fail(ERRORS.ANYTLS_INSTANCE_NOT_FOUND);
            }
            await this.repository.deleteInstance(nodeUuid);
            if (!instance.node.isDisabled) {
                // The node's sing-box may still serve naive: send what is left, not "off".
                const remaining = (await this.getNodePayload(instance.node.uuid)) ?? {
                    enabled: false,
                    anytls: null,
                };
                await this.axios.syncSingbox(remaining, this.opts(instance.node));
            }
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_ANYTLS_ERROR);
        }
    }

    public async listUsers(): Promise<TResult<GetAnytlsUsersCommand.Response['response']>> {
        try {
            const rows = await this.repository.listUsers();
            return ok(rows.map((row) => this.toUserView(row)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ANYTLS_ERROR);
        }
    }

    public async upsertUser(
        body: UpsertAnytlsUserCommand.RequestBody,
    ): Promise<TResult<UpsertAnytlsUserCommand.Response['response']>> {
        try {
            const panelUser = await this.repository.findPanelUser({
                userId: body.userId,
                username: body.username,
            });
            if (!panelUser) {
                return fail(ERRORS.ANYTLS_USER_NOT_FOUND);
            }
            const existing = await this.repository.findUser(panelUser.id);
            const password = body.rotatePassword
                ? generatePassword(16)
                : body.password || existing?.password || generatePassword(16);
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
            return fail(ERRORS.UPDATE_ANYTLS_ERROR);
        }
    }

    public async deleteUser(userId: number): Promise<TResult<{ ok: boolean }>> {
        try {
            await this.repository.deleteUser(BigInt(userId));
            await this.syncAssignedNodes();
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_ANYTLS_ERROR);
        }
    }

    public async getUserLink(
        userId: number,
    ): Promise<TResult<GetAnytlsUserLinkCommand.Response['response']>> {
        try {
            const links = await this.getPublicLinkViewsForUser(BigInt(userId));
            return ok({ links });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ANYTLS_ERROR);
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
            remark: settings.remark || DEFAULT_ANYTLS_REMARK,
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
            [renderAnytlsLink(input)]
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
                        uri: this.maskUri(renderAnytlsLink(input)),
                    });
                }
            }
            return ok({
                document: JSON.stringify(
                    { remark: settings.remark || DEFAULT_ANYTLS_REMARK, profiles },
                    null,
                    2,
                ),
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ANYTLS_ERROR);
        }
    }

    public async syncAccessFromSquads(requireNodeSuccess = false): Promise<void> {
        const squadUserIds = await this.repository.listUserIdsInAnytlsSquads();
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
            throw new Error('anytls synchronization failed on one or more enabled nodes');
        }
    }

    /**
     * cert_source=auto: the names a certificate on the node may be issued
     * for: AnyTLS hosts bound to this node, the listener endpoint, then the
     * node address (IP literals are dropped; node-X matches SNI first).
     */
    private async autoDomainsFor(instance: AnyTlsInstanceWithNode): Promise<string[]> {
        const hosts = await this.repository.listAnytlsHosts();
        const fromHosts = hosts
            .filter(
                (host) =>
                    !host.isDisabled &&
                    host.nodes.length === 1 &&
                    host.nodes[0]?.nodeUuid === instance.nodeUuid,
            )
            .map((host) => host.address);
        return anytlsAutoDomains([...fromHosts, instance.endpoint, instance.node.address]);
    }

    /**
     * The whole sing-box payload of a node: the AnyTLS section plus the naive
     * section of the same node (one sing-box process serves both). Null when
     * the node has neither an AnyTLS instance nor a naive inbound.
     */
    public async getNodePayload(nodeUuid: string): Promise<INodeSingboxSyncRequest | null> {
        const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
        let anytls: INodeSingboxSyncRequest | null = null;
        if (instance) {
            const settings = await this.repository.getOrCreateSettings();
            const users = await this.repository.listEnabledUsers();
            const autoDomains =
                resolveCertSource(instance) === 'auto' ? await this.autoDomainsFor(instance) : [];
            anytls = buildSingboxSyncRequest({ settings, instance, users, autoDomains });
        }
        const naive = await this.queryBus.execute(new GetNaiveInboundQuery(nodeUuid));
        return mergeSingboxPayload(anytls, naive);
    }

    public async restartAndStatus(): Promise<TResult<RestartAnytlsCommand.Response['response']>> {
        try {
            const view = await this.buildView();
            const nodes = await this.syncAssignedNodes();
            return ok({ ...view, nodes });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_ANYTLS_ERROR);
        }
    }

    public async nodeStatuses() {
        try {
            return ok(await this.collectNodeStatuses());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_ANYTLS_ERROR);
        }
    }

    /**
     * Cron (mirrors OlcrtcService.syncChangedNodes): push the sing-box payload
     * (AnyTLS + naive) to every node whose payload changed since the last
     * push, e.g. a user hit the traffic limit or expired (LIMITED / EXPIRED
     * users are not in the payload) or was reset back to ACTIVE.
     */
    public async syncChangedNodes(): Promise<number> {
        const nodes = await this.repository.listSingboxNodes();
        let pushed = 0;
        for (const node of nodes) {
            if (node.isDisabled) {
                continue;
            }
            const payload: INodeSingboxSyncRequest = (await this.getNodePayload(node.uuid)) ?? {
                enabled: false,
                anytls: null,
            };
            const fingerprint = sidecarPayloadFingerprint(payload);
            if (this.lastSynced.get(node.uuid) === fingerprint) {
                continue;
            }
            const result = await this.axios.syncSingbox(payload, this.opts(node));
            if (!result.isOk) {
                this.logger.debug(`sing-box: sync ${node.name}: ${result.message ?? 'failed'}`);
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
                reportedAutoCertDomain(result.response.inbounds?.anytls),
            );
        }
        return out;
    }

    private async rememberAutoCertDomain(nodeUuid: string, domain: string): Promise<void> {
        try {
            await this.repository.setAutoCertDomain(nodeUuid, domain);
        } catch (error) {
            this.logger.debug(`anytls: storing the auto certificate domain failed: ${error}`);
        }
    }

    /**
     * Cron (once a minute, next to the sidecar sync): read the sing-box status
     * of nodes with an AnyTLS listener on cert_source=auto and remember the
     * certificate domain node-X picked, so links can use it as the SNI when
     * the listener SNI is empty. naive does the same on its side.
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
                reportedAutoCertDomain(result.response.inbounds?.anytls),
            );
        }
    }

    private async syncInstance(instance: AnyTlsInstanceWithNode) {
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
        return inputs.map((input) => ({
            remark: input.remark ?? settings.remark ?? DEFAULT_ANYTLS_REMARK,
            server: input.server,
            port: input.port,
            uri: renderAnytlsLink(input),
        }));
    }

    private async ensureSubscriptionAccess(
        userId: bigint,
        existing?: AnyTlsUserWithProfile | null,
    ): Promise<AnyTlsUserWithProfile | null> {
        const row = existing ?? (await this.repository.findUser(userId));
        const inSquad = await this.userIsInAnytlsSquad(userId);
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

    private async userIsInAnytlsSquad(userId: bigint): Promise<boolean> {
        const ids = await this.repository.listUserIdsInAnytlsSquads();
        return ids.some((id) => id === userId);
    }

    private async buildUserLinkInputs(
        settings: AnyTlsSettings,
        row: AnyTlsUserWithProfile,
    ): Promise<IAnytlsLinkInput[]> {
        const hosts = await this.repository.listAnytlsHosts();
        const instances = await this.repository.listInstances();
        const byNode = new Map(instances.map((item) => [item.nodeUuid, item]));
        const userSquads = await this.repository.listUserSquads(row.userId);
        const squadUuids = new Set(userSquads.map((item) => item.internalSquad.uuid));
        const fromHosts: IAnytlsLinkInput[] = [];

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
            if (!server || !shouldUseAnytlsHost(server, port) || !row.password) {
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

        const fallback: IAnytlsLinkInput[] = [];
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
        settings: AnyTlsSettings,
        instance: AnyTlsInstanceWithNode,
        row: AnyTlsUserWithProfile,
        server: string,
        port: number,
        remark: string,
    ): IAnytlsLinkInput {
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
            password: row.password,
            server,
            port,
            remark: remark || instance.node.name || settings.remark || DEFAULT_ANYTLS_REMARK,
            tls: {
                sni,
                alpn: parseAlpn(alpn),
                insecure: insecure || source === 'self-signed',
            },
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

    private userIsActive(row: AnyTlsUserWithProfile): boolean {
        return row.enabled && row.user.status === 'ACTIVE';
    }

    private toUserView(row: AnyTlsUserWithProfile) {
        return {
            userId: Number(row.userId),
            username: row.user.username,
            enabled: row.enabled,
            grantedManually: row.grantedManually,
            name: row.name,
            hasPassword: Boolean(row.password),
        };
    }

    private toInstanceView(settings: AnyTlsSettings, instance: AnyTlsInstanceWithNode) {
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
            sni: instance.sni,
            alpn: instance.alpn,
            insecure: instance.insecure,
            certSource: source,
            hasCertificate,
            certificatePath: instance.certificatePath,
            keyPath: instance.keyPath,
            autoCertDomain: instance.autoCertDomain,
            paddingScheme: instance.paddingScheme,
            endpoint: instance.endpoint,
            users: 0,
        };
    }

    private async buildView(): Promise<GetAnytlsCommand.Response['response']> {
        const settings = await this.repository.getOrCreateSettings();
        const instances = await this.repository.listInstances();
        const users = await this.repository.countUsers();
        return {
            config: {
                enabled: settings.enabled,
                remark: settings.remark,
                defaultListenPort: settings.defaultListenPort,
                paddingScheme: settings.paddingScheme,
                defaultSni: settings.defaultSni,
                defaultAlpn: settings.defaultAlpn,
                defaultInsecure: settings.defaultInsecure,
                hasDefaultCertificate: Boolean(settings.defaultCertificatePem.trim()),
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
        return uri.replace(/^(anytls:\/\/)[^@]+@/, '$1****@');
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
