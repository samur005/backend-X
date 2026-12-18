import { OlcrtcServers, OlcrtcSettings, Prisma } from '@prisma/client';

import { Injectable, Logger } from '@nestjs/common';

import { AxiosService } from '@common/axios';
import { INodeConnectionOpts } from '@common/axios/axios.interfaces';
import {
    INodeOlcrtcSyncRequest,
    OLCRTC_PROVIDER_VALUES,
    TOlcrtcProvider,
} from '@common/axios/olcrtc-node.contract';
import { fail, ok, TResult } from '@common/types';
import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';
import {
    CreateOlcrtcServerCommand,
    GenerateOlcrtcKeysCommand,
    GenerateOlcrtcRoomCommand,
    GetOlcrtcCommand,
    GetOlcrtcServerStatusCommand,
    GetOlcrtcUserLinksCommand,
    GetOlcrtcUsersCommand,
    SyncOlcrtcCommand,
    UpdateOlcrtcCommand,
    UpdateOlcrtcServerCommand,
    UpdateOlcrtcUserCommand,
} from '@libs/contracts/commands';
import { ERRORS } from '@libs/contracts/constants';

import {
    buildOlcrtcSubDocument,
    buildOlcrtcUri,
    generateOlcrtcKey,
    IOlcrtcSubEntry,
    isOlcrtcProvider,
    OLCRTC_DEFAULT_REMARK,
    OLCRTC_DEFAULT_STATS_PORT,
    OLCRTC_GENERATABLE_PROVIDERS,
    OLCRTC_PROVIDER_TRANSPORTS,
    olcrtcKeyId,
    olcrtcSubscriptionRemark,
    resolveOlcrtcTransport,
    sanitizeOlcrtcTransportOptions,
    validateOlcrtcRoomId,
    validateOlcrtcServer,
} from './olcrtc-links';
import {
    buildOlcrtcNodePayload,
    olcrtcCounterDelta,
    olcrtcHostVisibleToUser,
    olcrtcPayloadFingerprint,
    resolveOlcrtcJitsiInstance,
} from './olcrtc-payload';
import {
    OlcrtcPeerWithUser,
    OlcrtcRepository,
    OlcrtcServerWithNode,
    OlcrtcUserRef,
} from './olcrtc.repository';

export const OLCRTC_INTEGRATION_KEY = 'olcrtc';

const KEY_BATCH = 1000;

export interface IOlcrtcUserLink {
    serverUuid: string;
    hostUuid: string;
    /** viewPosition of the panel host; null for the raw-server fallback. */
    viewPosition?: number | null;
    nodeUuid: string;
    remark: string;
    provider: string;
    transport: string;
    roomId: string;
    uri: string;
}

type TServerView = CreateOlcrtcServerCommand.Response['response'];
type TUserView = UpdateOlcrtcUserCommand.Response['response'];

class OlcrtcConfigError extends Error {}
class RoomGenerationError extends Error {}

/**
 * olcRTC in Remnawave X, mirroring AwgService / QwdttService: global
 * settings, one server (olcrtc sidecar on node-X) per node, one auto-generated
 * 64-hex key per user, node sync via StartXray internals.integrations.olcrtc
 * and POST /node/olcrtc/sync, rooms the node generates (persisted here),
 * subscription output for is_olcrtc hosts and per-(user, node) traffic.
 *
 * The VK organizer token is only ever forwarded to the node for a one-off
 * room creation and is never written to the database or logs.
 */
@Injectable()
export class OlcrtcService {
    private readonly logger = new Logger(OlcrtcService.name);
    private readonly lastSynced = new Map<string, string>();
    private backgroundSync: Promise<unknown> | null = null;

    constructor(
        private readonly repository: OlcrtcRepository,
        private readonly axios: AxiosService,
    ) {}

    /*
     * Settings
     */

    public async getView(): Promise<TResult<GetOlcrtcCommand.Response['response']>> {
        try {
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_OLCRTC_ERROR);
        }
    }

    public async updateSettings(
        body: UpdateOlcrtcCommand.Request,
    ): Promise<TResult<UpdateOlcrtcCommand.Response['response']>> {
        try {
            const data: Prisma.OlcrtcSettingsUpdateInput = {};
            if (body.enabled !== undefined) data.enabled = body.enabled;
            if (body.remark !== undefined) {
                data.remark = body.remark.replace(/\$/g, '').trim() || OLCRTC_DEFAULT_REMARK;
            }
            if (body.defaultProvider !== undefined) data.defaultProvider = body.defaultProvider;
            if (body.defaultTransport !== undefined) data.defaultTransport = body.defaultTransport;
            if (body.autoGenerateRooms !== undefined) {
                data.autoGenerateRooms = body.autoGenerateRooms;
            }
            if (body.defaultJitsiInstance !== undefined) {
                data.defaultJitsiInstance = body.defaultJitsiInstance.trim();
            }
            if (body.dns !== undefined) data.dns = body.dns.trim();
            if (body.maxSessionDuration !== undefined) {
                data.maxSessionDuration = body.maxSessionDuration.trim();
            }
            const settings = await this.repository.updateSettings(data);
            if (settings.enabled) {
                await this.provisionMissingKeys();
            }
            this.syncInBackground();
            return ok(this.toSettingsView(settings));
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    /*
     * Servers (one olcrtc server per node)
     */

    public async listServers(): Promise<TResult<TServerView[]>> {
        try {
            const servers = await this.repository.listServers();
            const settings = await this.repository.getOrCreateSettings();
            return ok(servers.map((server) => this.toServerView(server, settings)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_OLCRTC_ERROR);
        }
    }

    public async createServer(
        body: CreateOlcrtcServerCommand.Request,
    ): Promise<TResult<TServerView>> {
        try {
            const node = await this.repository.findNodeByUuid(body.nodeUuid);
            if (!node) {
                return fail(ERRORS.OLCRTC_NODE_NOT_FOUND);
            }
            if (await this.repository.findServerByNodeUuid(body.nodeUuid)) {
                return fail(ERRORS.OLCRTC_SERVER_ALREADY_EXISTS);
            }
            const settings = await this.repository.getOrCreateSettings();
            const provider = body.provider ?? (settings.defaultProvider as TOlcrtcProvider);
            const draft = {
                enabled: body.enabled ?? true,
                provider,
                transport: body.transport ?? '',
                roomId: (body.roomId ?? '').trim(),
                autoGenerateRoom: body.autoGenerateRoom ?? settings.autoGenerateRooms,
                jitsiInstance: (body.jitsiInstance ?? '').trim(),
                authToken: (body.authToken ?? '').trim(),
                dns: (body.dns ?? '').trim(),
                maxSessionDuration: (body.maxSessionDuration ?? '').trim(),
                dtlsProfile: (body.dtlsProfile ?? '').trim(),
                statsPort: body.statsPort ?? OLCRTC_DEFAULT_STATS_PORT,
                transportOptions: sanitizeOlcrtcTransportOptions(body.transportOptions),
                debug: body.debug ?? false,
            };
            this.validateDraft(draft, settings, Boolean(body.organizerToken?.trim()));
            const created = await this.repository.createServer({
                ...draft,
                nodeUuid: node.uuid,
                transportOptions: draft.transportOptions as Prisma.InputJsonValue,
            });
            await this.afterServerWrite(created, settings, body.organizerToken);
            return ok(await this.serverView(created.uuid));
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    public async updateServer(
        uuid: string,
        body: UpdateOlcrtcServerCommand.Request,
    ): Promise<TResult<TServerView>> {
        try {
            const server = await this.repository.findServerByUuid(uuid);
            if (!server) {
                return fail(ERRORS.OLCRTC_SERVER_NOT_FOUND);
            }
            const settings = await this.repository.getOrCreateSettings();
            const provider = body.provider ?? (server.provider as TOlcrtcProvider);
            const providerChanged = provider !== server.provider;
            const draft = {
                enabled: body.enabled ?? server.enabled,
                provider,
                // A provider change resets a transport the new provider can't carry.
                transport:
                    body.transport ??
                    (providerChanged &&
                    !OLCRTC_PROVIDER_TRANSPORTS[provider].includes(server.transport as never)
                        ? ''
                        : server.transport),
                // A room belongs to its provider: drop it when the provider changes.
                roomId: (body.roomId ?? (providerChanged ? '' : server.roomId)).trim(),
                autoGenerateRoom: body.autoGenerateRoom ?? server.autoGenerateRoom,
                jitsiInstance: (body.jitsiInstance ?? server.jitsiInstance).trim(),
                authToken: (body.authToken ?? server.authToken).trim(),
                dns: (body.dns ?? server.dns).trim(),
                maxSessionDuration: (body.maxSessionDuration ?? server.maxSessionDuration).trim(),
                dtlsProfile: (body.dtlsProfile ?? server.dtlsProfile).trim(),
                statsPort: body.statsPort ?? server.statsPort,
                transportOptions: sanitizeOlcrtcTransportOptions(
                    body.transportOptions ?? server.transportOptions,
                ),
                debug: body.debug ?? server.debug,
            };
            this.validateDraft(draft, settings, Boolean(body.organizerToken?.trim()));
            const updated = await this.repository.updateServer(uuid, {
                ...draft,
                transportOptions: draft.transportOptions as Prisma.InputJsonValue,
            });
            await this.afterServerWrite(updated, settings, body.organizerToken);
            return ok(await this.serverView(uuid));
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    public async deleteServer(uuid: string): Promise<TResult<{ ok: boolean }>> {
        try {
            const server = await this.repository.findServerByUuid(uuid);
            if (!server) {
                return fail(ERRORS.OLCRTC_SERVER_NOT_FOUND);
            }
            await this.repository.deleteServer(uuid);
            this.lastSynced.delete(server.nodeUuid);
            if (!server.node.isDisabled) {
                // Stop olcrtc on that node right away (best effort).
                const stop: INodeOlcrtcSyncRequest = { enabled: false, instance: null, keys: [] };
                const result = await this.axios.syncOlcrtc(stop, this.opts(server.node));
                if (!result.isOk) {
                    this.logger.warn(
                        `olcrtc: stopping ${server.node.name}: ${result.message ?? 'failed'}`,
                    );
                }
            }
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    /**
     * POST /api/olcrtc/servers/:uuid/generate-room. organizerToken (VK) is
     * forwarded to the node once and never stored.
     */
    public async generateRoom(
        uuid: string,
        body: GenerateOlcrtcRoomCommand.Request,
    ): Promise<TResult<GenerateOlcrtcRoomCommand.Response['response']>> {
        try {
            const server = await this.repository.findServerByUuid(uuid);
            if (!server) {
                return fail(ERRORS.OLCRTC_SERVER_NOT_FOUND);
            }
            const settings = await this.repository.getOrCreateSettings();
            const roomId = await this.createRoom(server, settings, body.organizerToken);
            let synced = false;
            let syncError: string | null = null;
            if (body.syncNode !== false) {
                const fresh = await this.repository.findServerByUuid(uuid);
                if (fresh) {
                    const result = await this.syncServer(fresh);
                    synced = result.ok;
                    syncError = result.error;
                }
            }
            return ok({ roomId, server: await this.serverView(uuid), synced, syncError });
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    public async getServerStatus(
        uuid: string,
    ): Promise<TResult<GetOlcrtcServerStatusCommand.Response['response']>> {
        try {
            const server = await this.repository.findServerByUuid(uuid);
            if (!server) {
                return fail(ERRORS.OLCRTC_SERVER_NOT_FOUND);
            }
            const base = {
                serverUuid: server.uuid,
                nodeUuid: server.nodeUuid,
                nodeName: server.node.name,
            };
            if (server.node.isDisabled) {
                return ok({ ...base, unreachable: true, error: 'node is disabled' });
            }
            const result = await this.axios.getOlcrtcStatus(this.opts(server.node));
            if (!result.isOk) {
                return ok({ ...base, unreachable: true, error: result.message ?? 'unreachable' });
            }
            const status = result.response;
            await this.persistGeneratedRoom(server, status.roomGenerated, status.roomId ?? null);
            return ok({
                ...base,
                unreachable: false,
                supported: status.supported,
                enabled: status.enabled,
                running: status.running,
                uptime: status.uptime,
                binaryFound: status.binaryFound,
                version: status.version,
                provider: status.provider,
                transport: status.transport,
                roomId: status.roomId,
                roomGenerated: status.roomGenerated,
                link: status.link,
                keys: status.keys,
                egress: status.egress,
                error: status.error,
                lastExit: status.lastExit,
                logs: Array.isArray(status.logs) ? status.logs.slice(-50) : [],
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_OLCRTC_ERROR);
        }
    }

    public async syncAll(): Promise<TResult<SyncOlcrtcCommand.Response['response']>> {
        try {
            const settings = await this.repository.getOrCreateSettings();
            if (settings.enabled) {
                await this.provisionMissingKeys();
            }
            const servers = await this.repository.listServers();
            const nodes: SyncOlcrtcCommand.Response['response']['nodes'] = [];
            for (const server of servers) {
                const result = await this.syncServer(server);
                nodes.push({
                    nodeUuid: server.nodeUuid,
                    nodeName: server.node.name,
                    ok: result.ok,
                    error: result.error,
                    roomId: result.roomId,
                    keys: result.keys,
                });
            }
            return ok({ nodes });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    /*
     * Users / keys
     */

    public async listUsers(
        query: GetOlcrtcUsersCommand.RequestQuery,
    ): Promise<TResult<GetOlcrtcUsersCommand.Response['response']>> {
        try {
            const { total, peers } = await this.repository.listPeersPage({
                start: query.start ?? 0,
                size: query.size ?? 50,
                search: query.search,
            });
            const traffic = await this.trafficByUser(peers.map((peer) => peer.userId));
            return ok({
                total,
                users: peers.map((peer) => this.toUserView(peer, traffic)),
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_OLCRTC_ERROR);
        }
    }

    public async generateKeys(
        body: GenerateOlcrtcKeysCommand.Request,
    ): Promise<TResult<GenerateOlcrtcKeysCommand.Response['response']>> {
        try {
            let rotated = 0;
            if (body.rotateAll) {
                for (const userId of await this.repository.listAllPeerUserIds()) {
                    await this.repository.updatePeer(userId, { key: generateOlcrtcKey() });
                    rotated++;
                }
            }
            const created = await this.provisionMissingKeys();
            this.syncInBackground();
            return ok({ created, rotated });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    public async updateUser(
        userIdRaw: string,
        body: UpdateOlcrtcUserCommand.Request,
    ): Promise<TResult<TUserView>> {
        try {
            const userId = BigInt(userIdRaw);
            const peer = await this.ensurePeer(userId);
            if (!peer) {
                return fail(ERRORS.OLCRTC_USER_NOT_FOUND);
            }
            const data: Prisma.OlcrtcPeersUncheckedUpdateInput = {};
            if (body.enabled !== undefined) data.enabled = body.enabled;
            if (body.rotateKey) data.key = generateOlcrtcKey();
            if (Object.keys(data).length > 0) {
                await this.repository.updatePeer(userId, data);
                this.syncInBackground();
            }
            const fresh = await this.repository.findPeerByUserId(userId);
            if (!fresh) {
                return fail(ERRORS.OLCRTC_USER_NOT_FOUND);
            }
            return ok(this.toUserView(fresh, await this.trafficByUser([userId])));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_OLCRTC_ERROR);
        }
    }

    public async getUserLinks(
        userIdRaw: string,
    ): Promise<TResult<GetOlcrtcUserLinksCommand.Response['response']>> {
        try {
            const userId = BigInt(userIdRaw);
            const peer = await this.ensurePeer(userId);
            if (!peer) {
                return fail(ERRORS.OLCRTC_USER_NOT_FOUND);
            }
            const settings = await this.repository.getOrCreateSettings();
            // Admin view: show links even when the key/user is not live yet.
            const links = await this.buildUserLinks(settings, peer.user, peer, true);
            return ok({
                user: this.toUserView(peer, await this.trafficByUser([userId])),
                links,
                subscription: buildOlcrtcSubDocument({
                    name: settings.remark || OLCRTC_DEFAULT_REMARK,
                    entries: links.map((link) => ({ uri: link.uri, name: link.remark })),
                }),
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_OLCRTC_ERROR);
        }
    }

    /** Users were created/updated (users.service hook): keys now, node push in background. */
    public async onUsersChanged(requireNodeSuccess = false): Promise<void> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return;
        }
        if (requireNodeSuccess) {
            await this.syncChangedNodes(true);
        } else {
            await this.provisionMissingKeys();
            this.syncInBackground();
        }
    }

    /*
     * Public subscription output
     */

    /** olcrtc:// links appended to the main (XRAY_BASE64) subscription. */
    public async getPublicLinksForUser(userId: bigint): Promise<string[]> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return [];
        }
        const peer = await this.ensurePeer(userId);
        if (!peer) {
            return [];
        }
        const links = await this.buildUserLinks(settings, peer.user, peer, false);
        return links.map((link) => link.uri);
    }

    /** Same links as getPublicLinksForUser, with the viewPosition of their panel host. */
    public async getPublicLinkEntriesForUser(userId: bigint): Promise<IOrderedSubscriptionEntry[]> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return [];
        }
        const peer = await this.ensurePeer(userId);
        if (!peer) {
            return [];
        }
        const links = await this.buildUserLinks(settings, peer.user, peer, false);
        return links
            .map((link) => ({ link: link.uri, viewPosition: link.viewPosition ?? null }))
            .filter((entry) => Boolean(entry.link));
    }

    /**
     * GET /api/sub/:shortUuid/olcrtc: olcrtc docs/sub.md text, or the same
     * data as JSON when asked for.
     */
    public async getPublicDocument(
        shortUuid: string,
        format: 'text' | 'json' = 'text',
    ): Promise<string | null> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return null;
        }
        const user = await this.repository.findUserByShortUuid(shortUuid);
        if (!user) {
            return null;
        }
        const peer = await this.ensurePeer(user.id);
        if (!peer) {
            return null;
        }
        const links = await this.buildUserLinks(settings, peer.user, peer, false);
        if (links.length === 0) {
            return null;
        }
        const name = settings.remark || OLCRTC_DEFAULT_REMARK;
        if (format === 'json') {
            return JSON.stringify(
                {
                    name,
                    version: 1,
                    updatedAt: Math.floor(Date.now() / 1000),
                    servers: links.map((link) => ({
                        name: link.remark,
                        provider: link.provider,
                        transport: link.transport,
                        uri: link.uri,
                    })),
                },
                null,
                2,
            );
        }
        const entries: IOlcrtcSubEntry[] = links.map((link) => ({
            uri: link.uri,
            name: link.remark,
        }));
        return buildOlcrtcSubDocument({
            name,
            entries,
            usedBytes: Number(user.traffic?.usedTrafficBytes ?? 0n),
            limitBytes: Number(user.trafficLimitBytes ?? 0n),
        });
    }

    /*
     * Node sync
     */

    /** StartXray internals.integrations.olcrtc (null when the node has no server). */
    public async getNodePayload(nodeUuid: string): Promise<INodeOlcrtcSyncRequest | null> {
        const server = await this.repository.findServerByNodeUuid(nodeUuid);
        if (!server) {
            return null;
        }
        const payload = await this.buildPayload(server);
        this.lastSynced.set(nodeUuid, olcrtcPayloadFingerprint(payload));
        return payload;
    }

    /** Cron: new users get keys, nodes whose payload changed get pushed. */
    public async syncChangedNodes(requireNodeSuccess = false): Promise<number> {
        const settings = await this.repository.getOrCreateSettings();
        if (settings.enabled) {
            await this.provisionMissingKeys();
        }
        const servers = await this.repository.listServers();
        let pushed = 0;
        let failed = false;
        for (const server of servers) {
            if (server.node.isDisabled) {
                continue;
            }
            const payload = await this.buildPayload(server, settings);
            if (this.lastSynced.get(server.nodeUuid) === olcrtcPayloadFingerprint(payload)) {
                continue;
            }
            const result = await this.syncServer(server, payload);
            if (!result.ok) {
                failed = true;
            }
            pushed++;
        }
        if (requireNodeSuccess && failed) {
            throw new Error('olcRTC synchronization failed on one or more enabled nodes');
        }
        return pushed;
    }

    /** Cron: charge positive per-(user, node) deltas from GET /node/olcrtc/traffic. */
    public async collectTraffic(): Promise<void> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return;
        }
        const servers = await this.repository.listServers();
        for (const server of servers) {
            if (server.node.isDisabled || !server.enabled) {
                continue;
            }
            const result = await this.axios.getOlcrtcTraffic(this.opts(server.node));
            if (!result.isOk) {
                this.logger.debug(
                    `olcrtc: traffic from ${server.node.name}: ${result.message ?? 'failed'}`,
                );
                continue;
            }
            const baselines = await this.repository.listNodeTraffic(server.node.id);
            const byUser = new Map(baselines.map((row) => [row.userId.toString(), row]));
            for (const entry of result.response.peers ?? []) {
                if (!/^\d+$/.test(entry.id)) {
                    continue;
                }
                const userId = BigInt(entry.id);
                const prev = byUser.get(entry.id);
                if (!prev && !(await this.repository.userExists(userId))) {
                    continue;
                }
                const delta = olcrtcCounterDelta(prev, entry);
                const curRx = BigInt(Math.max(0, Math.floor(entry.rxBytes)));
                const curTx = BigInt(Math.max(0, Math.floor(entry.txBytes)));
                if (delta.total > 0n) {
                    await this.repository.addUserTraffic(userId, delta.total, server.nodeUuid);
                    await this.repository.addNodeUserUsage(server.node.id, userId, delta.total);
                }
                if (
                    !prev ||
                    prev.lastRxBytes !== curRx ||
                    prev.lastTxBytes !== curTx ||
                    delta.total > 0n
                ) {
                    await this.repository.setNodeTraffic({
                        userId,
                        nodeId: server.node.id,
                        lastRxBytes: curRx,
                        lastTxBytes: curTx,
                        addRx: delta.rx,
                        addTx: delta.tx,
                    });
                }
            }
        }
    }

    /*
     * Internals
     */

    private syncInBackground(): void {
        if (this.backgroundSync) {
            return;
        }
        this.backgroundSync = this.syncChangedNodes()
            .catch((error) => this.logger.warn(`olcrtc: background sync: ${error}`))
            .finally(() => {
                this.backgroundSync = null;
            });
    }

    private validateDraft(
        draft: {
            provider: TOlcrtcProvider;
            transport: string;
            roomId: string;
            autoGenerateRoom: boolean;
            authToken: string;
            statsPort: number;
            maxSessionDuration: string;
        },
        settings: OlcrtcSettings,
        hasOrganizerToken: boolean,
    ): void {
        if (!isOlcrtcProvider(draft.provider)) {
            throw new OlcrtcConfigError(`unknown provider ${String(draft.provider)}`);
        }
        const resolved = resolveOlcrtcTransport(
            draft.provider,
            draft.transport,
            settings.defaultTransport,
        );
        if (resolved.error || !resolved.transport) {
            throw new OlcrtcConfigError(resolved.error ?? 'invalid transport');
        }
        const error = validateOlcrtcServer({
            ...draft,
            transport: resolved.transport,
            hasOrganizerToken,
        });
        if (error) {
            throw new OlcrtcConfigError(error);
        }
    }

    /** After create/update: create a VK room if a token came along, then push. */
    private async afterServerWrite(
        server: OlcrtcServers,
        settings: OlcrtcSettings,
        organizerToken?: string,
    ): Promise<void> {
        const withNode = await this.repository.findServerByUuid(server.uuid);
        if (!withNode) {
            return;
        }
        if (organizerToken?.trim() && !withNode.roomId) {
            await this.createRoom(withNode, settings, organizerToken);
        }
        const fresh = await this.repository.findServerByUuid(server.uuid);
        if (fresh) {
            const result = await this.syncServer(fresh);
            if (!result.ok && result.error) {
                this.logger.warn(`olcrtc: sync ${fresh.node.name}: ${result.error}`);
            }
        }
    }

    private async createRoom(
        server: OlcrtcServerWithNode,
        settings: OlcrtcSettings,
        organizerToken?: string,
    ): Promise<string> {
        const provider = server.provider as TOlcrtcProvider;
        if (!OLCRTC_GENERATABLE_PROVIDERS.includes(provider)) {
            throw new OlcrtcConfigError(
                `${provider} rooms cannot be generated automatically: create a room in the service and set its id`,
            );
        }
        if (server.node.isDisabled) {
            throw new OlcrtcConfigError('node is disabled');
        }
        const jitsiInstance = resolveOlcrtcJitsiInstance(
            server.jitsiInstance,
            settings.defaultJitsiInstance,
        );
        const dns = server.dns.trim() || settings.dns.trim() || undefined;
        const token = organizerToken?.trim();
        const result = await this.axios.generateOlcrtcRoom(
            {
                provider,
                ...(provider === 'jitsi' && jitsiInstance ? { jitsiInstance } : {}),
                ...(provider === 'vkcalls' && token ? { organizerToken: token } : {}),
                ...(dns ? { dns } : {}),
            },
            this.opts(server.node),
        );
        if (!result.isOk) {
            throw new RoomGenerationError(result.message ?? 'node unreachable');
        }
        const roomId = result.response.roomId?.trim();
        if (!roomId) {
            throw new RoomGenerationError(result.response.error ?? 'no room id returned');
        }
        const shapeError = validateOlcrtcRoomId(provider, roomId);
        if (shapeError) {
            throw new RoomGenerationError(shapeError);
        }
        await this.repository.updateServer(server.uuid, { roomId });
        return roomId;
    }

    private async persistGeneratedRoom(
        server: OlcrtcServerWithNode,
        generated: boolean,
        roomId: string | null,
    ): Promise<void> {
        if (!generated || !roomId || server.roomId) {
            return;
        }
        if (validateOlcrtcRoomId(server.provider as TOlcrtcProvider, roomId)) {
            return;
        }
        await this.repository.updateServer(server.uuid, { roomId });
        this.logger.log(`olcrtc: saved generated room for ${server.node.name}`);
    }

    private async syncServer(
        server: OlcrtcServerWithNode,
        prepared?: INodeOlcrtcSyncRequest,
    ): Promise<{ ok: boolean; error: string | null; roomId: string | null; keys: number }> {
        if (server.node.isDisabled) {
            return { ok: false, error: 'node is disabled', roomId: null, keys: 0 };
        }
        const payload = prepared ?? (await this.buildPayload(server));
        const result = await this.axios.syncOlcrtc(payload, this.opts(server.node));
        if (!result.isOk) {
            this.lastSynced.delete(server.nodeUuid);
            return {
                ok: false,
                error: result.message ?? 'sync failed',
                roomId: null,
                keys: payload.keys.length,
            };
        }
        const response = result.response;
        await this.persistGeneratedRoom(server, response.roomGenerated, response.roomId);
        if (response.error) {
            // Retry on the next cron tick (rooms, tokens and networks recover).
            this.lastSynced.delete(server.nodeUuid);
        } else {
            this.lastSynced.set(server.nodeUuid, olcrtcPayloadFingerprint(payload));
        }
        return {
            ok: !response.error,
            error: response.error,
            roomId: response.roomId,
            keys: response.keys,
        };
    }

    private async buildPayload(
        server: OlcrtcServerWithNode,
        settings?: OlcrtcSettings,
    ): Promise<INodeOlcrtcSyncRequest> {
        const current = settings ?? (await this.repository.getOrCreateSettings());
        const peers =
            current.enabled && server.enabled ? await this.repository.listLivePeers() : [];
        return buildOlcrtcNodePayload({
            settings: current,
            nodeDisabled: server.node.isDisabled,
            server,
            peers,
        });
    }

    /** Every user gets one key; returns how many were created. */
    private async provisionMissingKeys(): Promise<number> {
        let created = 0;
        for (let round = 0; round < 1000; round++) {
            const ids = await this.repository.listUserIdsWithoutPeer(KEY_BATCH);
            if (ids.length === 0) {
                break;
            }
            const count = await this.repository.createPeers(
                ids.map((userId) => ({ userId, key: generateOlcrtcKey() })),
            );
            created += count;
            if (count === 0) {
                break;
            }
        }
        if (created > 0) {
            this.logger.log(`olcrtc: generated ${created} user key(s)`);
        }
        return created;
    }

    private async ensurePeer(userId: bigint): Promise<OlcrtcPeerWithUser | null> {
        const existing = await this.repository.findPeerByUserId(userId);
        if (existing) {
            return existing;
        }
        if (!(await this.repository.userExists(userId))) {
            return null;
        }
        await this.repository.createPeers([{ userId, key: generateOlcrtcKey() }]);
        const created = await this.repository.findPeerByUserId(userId);
        if (created) {
            this.syncInBackground();
        }
        return created;
    }

    private async buildUserLinks(
        settings: OlcrtcSettings,
        user: OlcrtcUserRef,
        peer: OlcrtcPeerWithUser,
        includeInactive: boolean,
    ): Promise<IOlcrtcUserLink[]> {
        if (!includeInactive && (!settings.enabled || user.status !== 'ACTIVE' || !peer.enabled)) {
            return [];
        }
        const servers = (await this.repository.listServers()).filter(
            (server) =>
                server.enabled && !server.node.isDisabled && server.roomId.trim().length > 0,
        );
        if (servers.length === 0) {
            return [];
        }
        const byNode = new Map(servers.map((server) => [server.nodeUuid, server]));
        const squadUuids = new Set(await this.repository.listUserSquadUuids(user.id));
        // Soft gate: until any squad has include_olcrtc, every user can still
        // receive links (legacy: every user has a key). After an admin adds
        // olcRTC to a squad, only members of such squads get links — and there
        // is no raw-server fallback for everyone else.
        const includeSquads = await this.repository.listOlcrtcSquadUuids();
        if (includeSquads.length > 0 && !includeSquads.some((uuid) => squadUuids.has(uuid))) {
            return [];
        }
        // All is_olcrtc hosts, including disabled ones: their mere existence
        // turns off the raw-server fallback below.
        const hosts = await this.repository.listOlcrtcHosts();
        const out: IOlcrtcUserLink[] = [];

        for (const host of hosts) {
            if (
                host.isDisabled ||
                host.isHidden ||
                host.nodes.length !== 1 ||
                !olcrtcHostVisibleToUser(host, squadUuids)
            ) {
                continue;
            }
            const server = byNode.get(host.nodes[0].nodeUuid);
            if (!server) {
                continue;
            }
            const link = this.buildLink(settings, server, peer.key, {
                hostUuid: host.uuid,
                hostRemark: host.remark,
                viewPosition: host.viewPosition,
            });
            if (link) {
                out.push(link);
            }
        }
        // Once any is_olcrtc host exists, disabled / hidden / out-of-squad hosts
        // must be respected: do not fall back to a raw server profile.
        if (hosts.length > 0) {
            return out;
        }

        // No is_olcrtc host configured at all: one profile per server, named after its node.
        for (const server of servers) {
            const link = this.buildLink(settings, server, peer.key, {
                hostUuid: server.uuid,
                hostRemark: null,
            });
            if (link) {
                out.push(link);
            }
        }
        return out;
    }

    private buildLink(
        settings: OlcrtcSettings,
        server: OlcrtcServerWithNode,
        key: string,
        host: { hostUuid: string; hostRemark: string | null; viewPosition?: number | null },
    ): IOlcrtcUserLink | null {
        if (!isOlcrtcProvider(server.provider)) {
            return null;
        }
        const { transport } = resolveOlcrtcTransport(
            server.provider,
            server.transport,
            settings.defaultTransport,
        );
        if (!transport) {
            return null;
        }
        const remark = olcrtcSubscriptionRemark({
            hostRemark: host.hostRemark,
            nodeName: server.node.name,
            settingsRemark: settings.remark,
        });
        const roomId = server.roomId.trim();
        return {
            serverUuid: server.uuid,
            hostUuid: host.hostUuid,
            viewPosition: host.viewPosition ?? null,
            nodeUuid: server.nodeUuid,
            remark,
            provider: server.provider,
            transport,
            roomId,
            uri: buildOlcrtcUri({
                provider: server.provider,
                transport,
                options: sanitizeOlcrtcTransportOptions(server.transportOptions),
                roomId,
                key,
                remark,
            }),
        };
    }

    private async trafficByUser(userIds: bigint[]) {
        const rows = await this.repository.sumUserTraffic(userIds);
        return new Map(
            rows.map((row) => [
                row.userId.toString(),
                {
                    up: Number(row._sum.reportedRxBytes ?? 0n),
                    down: Number(row._sum.reportedTxBytes ?? 0n),
                },
            ]),
        );
    }

    private async serverView(uuid: string): Promise<TServerView> {
        const server = await this.repository.findServerByUuid(uuid);
        if (!server) {
            throw new Error(`olcrtc server ${uuid} vanished`);
        }
        return this.toServerView(server, await this.repository.getOrCreateSettings());
    }

    private async buildView(): Promise<GetOlcrtcCommand.Response['response']> {
        const settings = await this.repository.getOrCreateSettings();
        const servers = await this.repository.listServers();
        const counts = await this.repository.countPeers();
        return {
            settings: this.toSettingsView(settings),
            servers: servers.map((server) => this.toServerView(server, settings)),
            providers: OLCRTC_PROVIDER_VALUES.map((provider) => ({
                provider,
                transports: [...OLCRTC_PROVIDER_TRANSPORTS[provider]],
                defaultTransport: OLCRTC_PROVIDER_TRANSPORTS[provider][0],
                canGenerateRoom: OLCRTC_GENERATABLE_PROVIDERS.includes(provider),
            })),
            stats: { servers: servers.length, keys: counts.total, activeKeys: counts.live },
        };
    }

    private toSettingsView(settings: OlcrtcSettings): UpdateOlcrtcCommand.Response['response'] {
        return {
            enabled: settings.enabled,
            remark: settings.remark,
            defaultProvider: isOlcrtcProvider(settings.defaultProvider)
                ? settings.defaultProvider
                : 'jitsi',
            defaultTransport: settings.defaultTransport,
            autoGenerateRooms: settings.autoGenerateRooms,
            defaultJitsiInstance: settings.defaultJitsiInstance,
            dns: settings.dns,
            maxSessionDuration: settings.maxSessionDuration,
        };
    }

    private toServerView(server: OlcrtcServerWithNode, settings: OlcrtcSettings): TServerView {
        const provider = isOlcrtcProvider(server.provider) ? server.provider : 'jitsi';
        const { transport } = resolveOlcrtcTransport(
            provider,
            server.transport,
            settings.defaultTransport,
        );
        return {
            uuid: server.uuid,
            nodeUuid: server.nodeUuid,
            nodeName: server.node.name,
            nodeAddress: server.node.address,
            isNodeDisabled: server.node.isDisabled,
            enabled: server.enabled,
            provider,
            transport: server.transport,
            effectiveTransport: transport ?? '',
            roomId: server.roomId,
            autoGenerateRoom: server.autoGenerateRoom,
            jitsiInstance: server.jitsiInstance,
            hasAuthToken: server.authToken.length > 0,
            dns: server.dns,
            maxSessionDuration: server.maxSessionDuration,
            dtlsProfile: server.dtlsProfile,
            statsPort: server.statsPort,
            transportOptions: sanitizeOlcrtcTransportOptions(server.transportOptions),
            debug: server.debug,
            createdAt: server.createdAt,
            updatedAt: server.updatedAt,
        };
    }

    private toUserView(
        peer: OlcrtcPeerWithUser,
        traffic: Map<string, { up: number; down: number }>,
    ): TUserView {
        const sums = traffic.get(peer.userId.toString());
        return {
            userId: Number(peer.userId),
            username: peer.user.username,
            shortUuid: peer.user.shortUuid,
            status: peer.user.status,
            enabled: peer.enabled,
            key: peer.key,
            keyId: olcrtcKeyId(peer.key),
            reportedUpBytes: sums?.up ?? 0,
            reportedDownBytes: sums?.down ?? 0,
        };
    }

    private opts(node: {
        address: string;
        port: number | null;
        proxyUrl: string | null;
    }): INodeConnectionOpts {
        return { address: node.address, port: node.port, proxyUrl: node.proxyUrl };
    }

    private failWith<T>(
        error: unknown,
        fallback: { code: string; message: string; httpCode: number },
    ): TResult<T> {
        if (error instanceof OlcrtcConfigError) {
            return fail(ERRORS.OLCRTC_INVALID_CONFIG.withMessage(error.message));
        }
        if (error instanceof RoomGenerationError) {
            return fail(ERRORS.OLCRTC_ROOM_GENERATION_FAILED.withMessage(error.message));
        }
        this.logger.error(error);
        return fail(fallback);
    }
}
