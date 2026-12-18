import { AwgInstances, AwgSettings, Users } from '@prisma/client';

import { Injectable, Logger } from '@nestjs/common';

import { AxiosService } from '@common/axios';
import { INodeAwgSyncRequest } from '@common/axios/awg-node.contract';
import { INodeConnectionOpts } from '@common/axios/axios.interfaces';
import { fail, ok, TResult } from '@common/types';
import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';
import {
    GetAwgCommand,
    GetAwgUserLinkCommand,
    GetAwgUsersCommand,
    UpdateAwgCommand,
    UpsertAwgInstanceCommand,
    UpsertAwgUserCommand,
} from '@libs/contracts/commands';
import { ERRORS } from '@libs/contracts/constants';

import { isPrivateOrLocalPeerHost } from '../qwdtt/qwdtt-links';
import {
    DEFAULT_AWG_PORT,
    effectiveMtu,
    normalizeAllowedIps,
    normalizeDns,
    parseIpv4Prefix,
    pickSubnet,
    prefixesOverlap,
    serverAddressFromSubnet,
    validateEndpoint,
    validateKeepalive,
    validateListenPort,
    validateMtu,
    validateSubnet,
} from './awg-config';
import {
    allocateAwgAddress,
    awgSubscriptionRemark,
    buildAwgClientConfig,
    generateAwgKeyPair,
    generateAwgPresharedKey,
    IAwgClientConfig,
    isPeerAddressInSubnet,
    maskAwgConf,
    resolveAwgHostEndpoint,
} from './awg-links';
import {
    awgCounterDelta,
    awgHostVisibleToUser,
    awgPayloadFingerprint,
    awgPeerIsLive,
    buildAwgNodePayload,
    obfuscationOf,
} from './awg-payload';
import {
    AWG_VERSIONS,
    emptyObfuscation,
    fillMissingObfuscation,
    generateObfuscation,
    IAwgObfuscation,
    isValidAwgVersion,
    pruneObfuscation,
    validateObfuscation,
} from './awg-version';
import { AwgInstanceWithNode, AwgPeerWithRefs, AwgRepository } from './awg.repository';

export const AWG_INTEGRATION_KEY = 'awg';

export interface IAwgUserConfig extends IAwgClientConfig {
    hostUuid: string;
    /** viewPosition of the panel host; null for the raw-node fallback. */
    viewPosition?: number | null;
    remark: string;
    nodeUuid: string;
}

class AwgConfigError extends Error {}

/**
 * AmneziaWG in Remnawave X, mirroring QwdttService: global settings, a
 * sidecar per node (here: one AwgInstances row per node), user access from
 * include_awg squads or a manual grant, node sync via AxiosService and
 * StartXray internals.integrations.awg, subscription output for is_awg hosts,
 * and per-node traffic charged to users.
 */
@Injectable()
export class AwgService {
    private readonly logger = new Logger(AwgService.name);
    private readonly lastSynced = new Map<string, string>();

    constructor(
        private readonly repository: AwgRepository,
        private readonly axios: AxiosService,
    ) {}

    /*
     * Settings
     */

    public async getView(): Promise<TResult<GetAwgCommand.Response['response']>> {
        try {
            return ok(await this.buildView());
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_AWG_ERROR);
        }
    }

    public async updateSettings(
        body: UpdateAwgCommand.Request,
    ): Promise<TResult<GetAwgCommand.Response['response']>> {
        try {
            const data: Partial<AwgSettings> = {};
            if (body.enabled !== undefined) data.enabled = body.enabled;
            if (body.remark !== undefined) data.remark = body.remark.trim() || 'AmneziaWG';
            if (body.defaultVersion !== undefined) data.defaultVersion = body.defaultVersion;
            if (body.dns !== undefined) data.dns = this.check(normalizeDns(body.dns));
            if (body.keepalive !== undefined) {
                this.assert(validateKeepalive(body.keepalive));
                data.keepalive = body.keepalive;
            }
            if (body.allowedIps !== undefined) {
                data.allowedIps = this.check(normalizeAllowedIps(body.allowedIps));
            }
            if (body.mtu !== undefined) {
                this.assert(validateMtu(body.mtu));
                data.mtu = body.mtu;
            }
            await this.repository.updateSettings(data);
            if (body.enabled === true) {
                await this.provisionAllAccess();
            }
            if (body.syncNodes !== false) {
                await this.syncAssignedNodes();
            }
            return ok(await this.buildView());
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_AWG_ERROR);
        }
    }

    public generateObfuscationFor(version: string): TResult<IAwgObfuscation> {
        if (!isValidAwgVersion(version)) {
            return fail(ERRORS.AWG_INVALID_CONFIG.withMessage(`unknown version ${version}`));
        }
        return ok(generateObfuscation(version));
    }

    /*
     * Instances (one AmneziaWG server per node)
     */

    public async listInstances() {
        try {
            const instances = await this.repository.listInstances();
            return ok(instances.map((instance) => this.toInstanceView(instance)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_AWG_ERROR);
        }
    }

    public async upsertInstance(
        body: UpsertAwgInstanceCommand.Request,
    ): Promise<TResult<UpsertAwgInstanceCommand.Response['response']>> {
        try {
            const node = await this.repository.findNodeByUuid(body.nodeUuid);
            if (!node) {
                return fail(ERRORS.AWG_NODE_NOT_FOUND);
            }
            const settings = await this.repository.getOrCreateSettings();
            const all = await this.repository.listInstances();
            const existing = all.find((item) => item.nodeUuid === body.nodeUuid) ?? null;
            const otherSubnets = all
                .filter((item) => item.nodeUuid !== body.nodeUuid)
                .map((item) => item.subnet);

            const version = body.version ?? existing?.version ?? settings.defaultVersion;
            if (!isValidAwgVersion(version)) {
                throw new AwgConfigError(`unknown version ${version}`);
            }

            const subnetInput = body.subnet?.trim() || existing?.subnet || pickSubnet(otherSubnets);
            if (!subnetInput) {
                throw new AwgConfigError('no free 10.8.N.0/24 subnet left; set one explicitly');
            }
            this.assert(validateSubnet(subnetInput));
            const subnet = parseIpv4Prefix(subnetInput)!.network;
            const clash = otherSubnets.find((other) => prefixesOverlap(subnet, other));
            if (clash) {
                throw new AwgConfigError(`subnet ${subnet} overlaps ${clash} on another node`);
            }

            const listenPort = body.listenPort ?? existing?.listenPort ?? DEFAULT_AWG_PORT;
            this.assert(validateListenPort(listenPort));
            const mtu = body.mtu ?? existing?.mtu ?? settings.mtu;
            this.assert(validateMtu(mtu));
            const keepalive = body.keepalive ?? existing?.keepalive ?? settings.keepalive;
            this.assert(validateKeepalive(keepalive));
            const dns = this.check(normalizeDns(body.dns ?? existing?.dns ?? settings.dns));
            const allowedIps = this.check(
                normalizeAllowedIps(body.allowedIps ?? existing?.allowedIps ?? settings.allowedIps),
            );
            const endpoint = (body.endpoint ?? existing?.endpoint ?? '').trim();
            this.assert(validateEndpoint(endpoint));

            let obfuscation: IAwgObfuscation;
            if (body.regenerateObfuscation || (!existing && !body.obfuscation)) {
                obfuscation = generateObfuscation(version);
            } else {
                const base = existing ? obfuscationOf(existing) : emptyObfuscation();
                obfuscation = fillMissingObfuscation({ ...base, ...body.obfuscation }, version);
            }
            obfuscation = pruneObfuscation(obfuscation, version);
            this.assert(validateObfuscation(obfuscation, version));

            const fields = {
                listenPort,
                subnet,
                mtu,
                dns,
                keepalive,
                allowedIps,
                endpoint,
                version,
                ...obfuscation,
            };

            let saved: AwgInstances;
            if (!existing) {
                const keys = generateAwgKeyPair();
                saved = await this.repository.createInstance({
                    nodeUuid: node.uuid,
                    privateKey: keys.privateKey,
                    publicKey: keys.publicKey,
                    ...fields,
                });
            } else {
                const keys = body.regenerateKeys ? generateAwgKeyPair() : null;
                saved = await this.repository.updateInstance(existing.uuid, {
                    ...fields,
                    ...(keys ? { privateKey: keys.privateKey, publicKey: keys.publicKey } : {}),
                });
                if (existing.subnet !== subnet) {
                    await this.readdressPeers(saved);
                }
            }

            await this.provisionInstanceAccess(saved);
            if (body.syncNodes !== false) {
                await this.syncNode(node.uuid);
            }
            const view = await this.repository.findInstanceByNodeUuid(node.uuid);
            return ok(this.toInstanceView(view!));
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_AWG_ERROR);
        }
    }

    public async deleteInstance(nodeUuid: string): Promise<TResult<{ ok: boolean }>> {
        try {
            const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
            if (!instance) {
                return fail(ERRORS.AWG_INSTANCE_NOT_FOUND);
            }
            await this.repository.deleteInstanceByNodeUuid(nodeUuid);
            this.lastSynced.delete(nodeUuid);
            if (!instance.node.isDisabled) {
                const result = await this.axios.syncAwg(
                    { enabled: false, instance: null, peers: [] },
                    this.opts(instance.node),
                );
                if (!result.isOk) {
                    this.logger.warn(
                        `awg: stopping on ${instance.node.name}: ${result.message ?? 'failed'}`,
                    );
                }
            }
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_AWG_ERROR);
        }
    }

    /*
     * Users
     */

    public async listUsers(): Promise<TResult<GetAwgUsersCommand.Response['response']>> {
        try {
            const peers = await this.repository.listPeers();
            const byUser = new Map<string, AwgPeerWithRefs[]>();
            for (const peer of peers) {
                const key = peer.userId.toString();
                byUser.set(key, [...(byUser.get(key) ?? []), peer]);
            }
            return ok([...byUser.values()].map((rows) => this.toUserAccess(rows[0].user, rows)));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_AWG_ERROR);
        }
    }

    public async upsertUser(
        body: UpsertAwgUserCommand.Request,
    ): Promise<TResult<UpsertAwgUserCommand.Response['response']>> {
        try {
            const user = await this.repository.findUserByUsernameOrId({
                userId: body.userId,
                username: body.username,
            });
            if (!user) {
                return fail(ERRORS.AWG_USER_NOT_FOUND);
            }
            const instances = await this.repository.listInstances();
            if (instances.length === 0) {
                return fail(ERRORS.AWG_INSTANCE_NOT_FOUND);
            }
            const existing = await this.repository.listPeersByUser(user.id);
            const enabled =
                body.enabled ?? (existing.length > 0 ? existing.some((p) => p.enabled) : true);
            for (const instance of instances) {
                const peer = existing.find((item) => item.instanceUuid === instance.uuid);
                if (!peer) {
                    await this.createPeer(instance, user.id, { grantedManually: true, enabled });
                    continue;
                }
                const keys = body.rotateKeys ? generateAwgKeyPair() : null;
                await this.repository.updatePeer(peer.uuid, {
                    enabled,
                    bound: true,
                    grantedManually: true,
                    ...(keys
                        ? {
                              privateKey: keys.privateKey,
                              publicKey: keys.publicKey,
                              presharedKey: generateAwgPresharedKey(),
                              lastRxBytes: null,
                              lastTxBytes: null,
                          }
                        : {}),
                });
            }
            await this.syncAssignedNodes();
            const rows = await this.repository.listPeersByUser(user.id);
            return ok(this.toUserAccess(user, rows));
        } catch (error) {
            return this.failWith(error, ERRORS.UPDATE_AWG_ERROR);
        }
    }

    public async deleteUser(userId: number): Promise<TResult<{ ok: boolean }>> {
        try {
            await this.repository.deletePeersByUser(BigInt(userId));
            await this.syncAssignedNodes();
            return ok({ ok: true });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.UPDATE_AWG_ERROR);
        }
    }

    public async getUserLink(
        userId: number,
    ): Promise<TResult<GetAwgUserLinkCommand.Response['response']>> {
        try {
            const user = await this.repository.findUserById(BigInt(userId));
            if (!user) {
                return fail(ERRORS.AWG_USER_NOT_FOUND);
            }
            // Existing users without AWG access get an empty list so the panel
            // can open Connection keys without a 404. Visibility still comes
            // from buildUserConfigs (hosts, squads, disabled/hidden).
            const peers = await this.repository.listPeersByUser(user.id);
            if (peers.length === 0) {
                return ok({ link: '', configs: [] });
            }
            const settings = await this.repository.getOrCreateSettings();
            const configs = await this.buildUserConfigs(settings, user, peers);
            return ok({ link: configs[0]?.vpn ?? '', configs });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_AWG_ERROR);
        }
    }

    /*
     * Public subscription output
     */

    public async getPublicConfigsByShortUuid(shortUuid: string): Promise<IAwgUserConfig[] | null> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return null;
        }
        const userId = await this.repository.findPanelUserIdByShortUuid(shortUuid);
        if (!userId) {
            return null;
        }
        const access = await this.ensureSubscriptionAccess(userId);
        if (!access) {
            return null;
        }
        const configs = await this.buildUserConfigs(settings, access.user, access.peers);
        return configs.length > 0 ? configs : null;
    }

    /** JSON document for GET /api/sub/:shortUuid/awg (like /qwdtt). */
    public async getPublicDocument(shortUuid: string): Promise<string | null> {
        const configs = await this.getPublicConfigsByShortUuid(shortUuid);
        if (!configs) {
            return null;
        }
        const settings = await this.repository.getOrCreateSettings();
        return JSON.stringify(this.subscriptionDocument(settings, configs), null, 2);
    }

    /** One .conf for GET /api/sub/:shortUuid/awg/:hostUuid/conf. */
    public async getPublicConf(
        shortUuid: string,
        hostUuid: string,
    ): Promise<{ filename: string; conf: string } | null> {
        const configs = await this.getPublicConfigsByShortUuid(shortUuid);
        const match = configs?.find((item) => item.hostUuid === hostUuid);
        return match ? { filename: match.filename, conf: match.conf } : null;
    }

    /** vpn:// links appended to the main subscription (GetAwgUserLinkQuery). */
    public async getPublicLinksForUser(userId: bigint): Promise<string[]> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return [];
        }
        const access = await this.ensureSubscriptionAccess(userId);
        if (!access) {
            return [];
        }
        const configs = await this.buildUserConfigs(settings, access.user, access.peers);
        return configs.map((item) => item.vpn).filter(Boolean);
    }

    /** Same links as getPublicLinksForUser, with the viewPosition of their panel host. */
    public async getPublicLinkEntriesForUser(userId: bigint): Promise<IOrderedSubscriptionEntry[]> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return [];
        }
        const access = await this.ensureSubscriptionAccess(userId);
        if (!access) {
            return [];
        }
        const configs = await this.buildUserConfigs(settings, access.user, access.peers);
        return configs
            .map((item) => ({ link: item.vpn, viewPosition: item.viewPosition ?? null }))
            .filter((entry) => Boolean(entry.link));
    }

    public async getAdminSubscriptionPreview(): Promise<TResult<{ document: string }>> {
        try {
            const settings = await this.repository.getOrCreateSettings();
            const peers = await this.repository.listPeers();
            const byUser = new Map<string, AwgPeerWithRefs[]>();
            for (const peer of peers) {
                const key = peer.userId.toString();
                byUser.set(key, [...(byUser.get(key) ?? []), peer]);
            }
            const configs: IAwgUserConfig[] = [];
            for (const rows of byUser.values()) {
                configs.push(...(await this.buildUserConfigs(settings, rows[0].user, rows)));
            }
            const masked = configs.map((item) => ({
                ...item,
                conf: maskAwgConf(item.conf),
                vpn: item.vpn ? 'vpn://••••' : '',
            }));
            return ok({
                document: JSON.stringify(this.subscriptionDocument(settings, masked), null, 2),
            });
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.GET_AWG_ERROR);
        }
    }

    /*
     * Squad access (SyncAwgSquadAccessCommand)
     */

    public async syncAccessFromSquads(requireNodeSuccess = false): Promise<void> {
        await this.provisionAllAccess();
        const results = await this.syncAssignedNodes();
        if (
            requireNodeSuccess &&
            results.some(
                (result) =>
                    result.error !== 'node is disabled' && (result.unreachable || result.error),
            )
        ) {
            throw new Error('awg synchronization failed on one or more enabled nodes');
        }
    }

    /*
     * Node sync
     */

    public async getNodePayload(nodeUuid: string): Promise<INodeAwgSyncRequest | null> {
        const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
        if (!instance) {
            return null;
        }
        const payload = await this.buildPayload(instance);
        this.lastSynced.set(nodeUuid, awgPayloadFingerprint(payload));
        return payload;
    }

    public async syncAssignedNodes() {
        const instances = await this.repository.listInstances();
        const results = [];
        for (const instance of instances) {
            results.push(await this.syncInstance(instance));
        }
        return results;
    }

    /** Cron: push only nodes whose payload changed (user expired, peer added …). */
    public async syncChangedNodes(): Promise<number> {
        const instances = await this.repository.listInstances();
        let pushed = 0;
        for (const instance of instances) {
            if (instance.node.isDisabled) {
                continue;
            }
            const payload = await this.buildPayload(instance);
            if (this.lastSynced.get(instance.nodeUuid) === awgPayloadFingerprint(payload)) {
                continue;
            }
            await this.syncInstance(instance, payload);
            pushed++;
        }
        return pushed;
    }

    public async restartAndStatus() {
        const view = await this.buildView();
        const nodes = await this.syncAssignedNodes();
        return ok({ ...view, nodes });
    }

    public async nodeStatuses() {
        return ok(await this.collectNodeStatuses());
    }

    public async collectNodeStatuses() {
        const instances = await this.repository.listInstances();
        const out = [];
        for (const instance of instances) {
            const node = instance.node;
            const result = await this.axios.getAwgStatus(this.opts(node));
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

    public async collectTraffic(): Promise<void> {
        const settings = await this.repository.getOrCreateSettings();
        if (!settings.enabled) {
            return;
        }
        const instances = await this.repository.listInstances();
        for (const instance of instances) {
            if (instance.node.isDisabled) {
                continue;
            }
            const result = await this.axios.getAwgTraffic(this.opts(instance.node));
            if (!result.isOk) {
                this.logger.warn(
                    `awg: traffic from ${instance.node.name}: ${result.message ?? 'failed'}`,
                );
                continue;
            }
            const peers = await this.repository.listPeersByInstance(instance.uuid);
            const byKey = new Map(peers.map((peer) => [peer.publicKey, peer]));
            for (const entry of result.response.peers) {
                const peer = byKey.get(entry.publicKey);
                if (!peer) {
                    continue;
                }
                const delta = awgCounterDelta(peer, entry);
                const curRx = BigInt(Math.max(0, Math.floor(entry.rxBytes)));
                const curTx = BigInt(Math.max(0, Math.floor(entry.txBytes)));
                if (delta.total > 0n) {
                    await this.repository.addUserTraffic(
                        peer.userId,
                        delta.total,
                        instance.nodeUuid,
                    );
                    await this.repository.addNodeUserUsage(
                        instance.node.id,
                        peer.userId,
                        delta.total,
                    );
                }
                if (peer.lastRxBytes !== curRx || peer.lastTxBytes !== curTx || delta.total > 0n) {
                    await this.repository.setPeerCounters(peer.uuid, {
                        lastRxBytes: curRx,
                        lastTxBytes: curTx,
                        addRx: delta.rx,
                        addTx: delta.tx,
                        lastHandshakeAt:
                            entry.lastHandshake > 0 ? new Date(entry.lastHandshake * 1000) : null,
                    });
                }
            }
        }
    }

    /*
     * Internals
     */

    private async syncNode(nodeUuid: string) {
        const instance = await this.repository.findInstanceByNodeUuid(nodeUuid);
        return instance ? this.syncInstance(instance) : null;
    }

    private async syncInstance(instance: AwgInstanceWithNode, prepared?: INodeAwgSyncRequest) {
        const node = instance.node;
        if (node.isDisabled) {
            return {
                nodeUuid: node.uuid,
                nodeName: node.name,
                error: 'node is disabled',
                unreachable: true,
            };
        }
        const payload = prepared ?? (await this.buildPayload(instance));
        const result = await this.axios.syncAwg(payload, this.opts(node));
        if (!result.isOk) {
            this.lastSynced.delete(node.uuid);
            return {
                nodeUuid: node.uuid,
                nodeName: node.name,
                error: result.message ?? 'sync failed',
                unreachable: true,
            };
        }
        this.lastSynced.set(node.uuid, awgPayloadFingerprint(payload));
        return {
            nodeUuid: node.uuid,
            nodeName: node.name,
            running: result.response.running,
            iface: result.response.iface,
            error: result.response.error ?? undefined,
        };
    }

    private async buildPayload(instance: AwgInstanceWithNode): Promise<INodeAwgSyncRequest> {
        const settings = await this.repository.getOrCreateSettings();
        const peers = await this.repository.listPeersByInstance(instance.uuid);
        return buildAwgNodePayload({
            enabled: settings.enabled,
            nodeDisabled: instance.node.isDisabled,
            instance,
            peers,
        });
    }

    /** Users with access: in an include_awg squad, or granted manually on any peer. */
    private async accessUserIds(): Promise<{ squad: Set<string>; manual: Set<string> }> {
        const squad = new Set((await this.repository.listUserIdsInAwgSquads()).map(String));
        const peers = await this.repository.listPeers();
        const manual = new Set(
            peers.filter((peer) => peer.grantedManually).map((peer) => peer.userId.toString()),
        );
        return { squad, manual };
    }

    /**
     * Mirrors QwdttService.syncAccessFromSquads: squad members get a peer on
     * every instance (granted_manually=false); auto-granted peers of users who
     * left every include_awg squad are detached (bound=false, keys kept);
     * manual grants are kept and extended to new instances.
     */
    private async provisionAllAccess(): Promise<void> {
        const instances = await this.repository.listInstances();
        for (const instance of instances) {
            await this.provisionInstanceAccess(instance);
        }
    }

    private async provisionInstanceAccess(instance: AwgInstances): Promise<void> {
        const { squad, manual } = await this.accessUserIds();
        const peers = await this.repository.listPeersByInstance(instance.uuid);
        const byUser = new Map(peers.map((peer) => [peer.userId.toString(), peer]));

        for (const id of new Set([...squad, ...manual])) {
            const peer = byUser.get(id);
            const isManual = manual.has(id);
            if (!peer) {
                await this.createPeer(instance, BigInt(id), {
                    grantedManually: isManual,
                    enabled: true,
                });
                continue;
            }
            if (!peer.bound && (squad.has(id) || peer.grantedManually)) {
                await this.repository.updatePeer(peer.uuid, { bound: true });
            }
        }

        for (const peer of peers) {
            const id = peer.userId.toString();
            if (!peer.grantedManually && !manual.has(id) && !squad.has(id) && peer.bound) {
                await this.repository.updatePeer(peer.uuid, { bound: false });
            }
        }
    }

    private async createPeer(
        instance: AwgInstances,
        userId: bigint,
        opts: { grantedManually: boolean; enabled: boolean },
    ) {
        const used = await this.repository.listAddresses(instance.uuid);
        const address = allocateAwgAddress(instance.subnet, used);
        if (!address) {
            this.logger.warn(`awg: subnet ${instance.subnet} is full, user ${userId} skipped`);
            throw new AwgConfigError(`subnet ${instance.subnet} has no free addresses left`);
        }
        const keys = generateAwgKeyPair();
        return this.repository.createPeer({
            instanceUuid: instance.uuid,
            userId,
            enabled: opts.enabled,
            bound: true,
            grantedManually: opts.grantedManually,
            privateKey: keys.privateKey,
            publicKey: keys.publicKey,
            presharedKey: generateAwgPresharedKey(),
            address,
        });
    }

    /** After a subnet change: keep addresses still inside it, re-allocate the rest. */
    private async readdressPeers(instance: AwgInstances): Promise<void> {
        const peers = await this.repository.listPeersByInstance(instance.uuid);
        const keep = peers.filter((peer) => isPeerAddressInSubnet(peer.address, instance.subnet));
        const used = new Set(keep.map((peer) => peer.address));
        for (const peer of peers) {
            if (used.has(peer.address) && keep.includes(peer)) {
                continue;
            }
            const address = allocateAwgAddress(instance.subnet, used);
            if (!address) {
                throw new AwgConfigError(`subnet ${instance.subnet} has no free addresses left`);
            }
            used.add(address);
            // Temporary unique placeholder avoids the (instance, address) unique clash.
            await this.repository.updatePeer(peer.uuid, { address: `pending-${peer.uuid}` });
            await this.repository.updatePeer(peer.uuid, { address });
        }
    }

    /**
     * Lazily provisions a squad member's peers on first subscription fetch,
     * like QwdttService.ensureSubscriptionAccess, and pushes them to nodes.
     */
    private async ensureSubscriptionAccess(
        userId: bigint,
    ): Promise<{ user: Users; peers: AwgPeerWithRefs[] } | null> {
        const user = await this.repository.findUserById(userId);
        if (!user) {
            return null;
        }
        let peers = await this.repository.listPeersByUser(userId);
        const instances = await this.repository.listInstances();
        const missing = instances.filter(
            (instance) => !peers.some((peer) => peer.instanceUuid === instance.uuid),
        );
        const detached = peers.some((peer) => !peer.bound);
        if (missing.length > 0 || detached) {
            const inSquad = (await this.repository.listUserIdsInAwgSquads()).some(
                (id) => id === userId,
            );
            const manual = peers.some((peer) => peer.grantedManually);
            if (inSquad || manual) {
                for (const instance of missing) {
                    await this.createPeer(instance, userId, {
                        grantedManually: manual,
                        enabled: true,
                    }).catch((error) => this.logger.warn(`awg: ${error}`));
                }
                for (const peer of peers.filter((item) => !item.bound)) {
                    await this.repository.updatePeer(peer.uuid, { bound: true });
                }
                peers = await this.repository.listPeersByUser(userId);
                await this.syncChangedNodes();
            }
        }
        const live = peers.filter((peer) => awgPeerIsLive({ ...peer, user }));
        return live.length > 0 ? { user, peers: live } : null;
    }

    private async buildUserConfigs(
        settings: AwgSettings,
        user: Users,
        peers: AwgPeerWithRefs[],
    ): Promise<IAwgUserConfig[]> {
        if (!settings.enabled || user.status !== 'ACTIVE') {
            return [];
        }
        const live = peers.filter((peer) => awgPeerIsLive({ ...peer, user }));
        if (live.length === 0) {
            return [];
        }
        const byNode = new Map(live.map((peer) => [peer.instance.nodeUuid, peer]));
        const hosts = await this.repository.listAwgHosts();
        const squads = await this.repository.listUserSquads(user.id);
        const squadUuids = new Set(squads.map((item) => item.internalSquad.uuid));
        const out: IAwgUserConfig[] = [];

        for (const host of hosts) {
            if (host.isDisabled || host.isHidden || host.nodes.length !== 1) {
                continue;
            }
            if (!awgHostVisibleToUser(host, squadUuids)) {
                continue;
            }
            const bound = host.nodes[0];
            const peer = byNode.get(bound.nodeUuid);
            if (!peer || bound.node.isDisabled) {
                continue;
            }
            const resolved = resolveAwgHostEndpoint(
                {
                    hostAddress: host.address,
                    hostPort: host.port,
                    instanceEndpoint: peer.instance.endpoint,
                    nodeAddress: bound.node.address,
                    listenPort: peer.instance.listenPort,
                },
                isPrivateOrLocalPeerHost,
            );
            if (!resolved) {
                continue;
            }
            const remark = awgSubscriptionRemark({
                hostRemark: host.remark,
                nodeName: bound.node.name,
                settingsRemark: settings.remark,
            });
            const built = this.tryBuild(peer, resolved.endpoint, remark);
            if (built) {
                out.push({
                    ...built,
                    hostUuid: host.uuid,
                    viewPosition: host.viewPosition,
                    remark,
                    nodeUuid: bound.nodeUuid,
                });
            }
        }
        // Once any is_awg host exists, disabled / hidden / out-of-squad hosts
        // must be respected: do not fall back to a raw node profile.
        if (hosts.length > 0) {
            return out;
        }

        // No is_awg host configured yet: one profile per node with a peer.
        for (const peer of live) {
            if (peer.instance.node.isDisabled) {
                continue;
            }
            const resolved = resolveAwgHostEndpoint(
                {
                    hostAddress: '',
                    hostPort: 0,
                    instanceEndpoint: peer.instance.endpoint,
                    nodeAddress: peer.instance.node.address,
                    listenPort: peer.instance.listenPort,
                },
                isPrivateOrLocalPeerHost,
            );
            if (!resolved) {
                continue;
            }
            const remark = awgSubscriptionRemark({
                nodeName: peer.instance.node.name,
                settingsRemark: settings.remark,
            });
            const built = this.tryBuild(peer, resolved.endpoint, remark);
            if (built) {
                out.push({
                    ...built,
                    hostUuid: peer.instance.uuid,
                    remark,
                    nodeUuid: peer.instance.nodeUuid,
                });
            }
        }
        return out;
    }

    private tryBuild(
        peer: AwgPeerWithRefs,
        endpoint: string,
        name: string,
    ): IAwgClientConfig | null {
        try {
            return buildAwgClientConfig(
                {
                    publicKey: peer.instance.publicKey,
                    listenPort: peer.instance.listenPort,
                    endpoint,
                    mtu: peer.instance.mtu,
                    dns: peer.instance.dns,
                    keepalive: peer.instance.keepalive,
                    allowedIps: peer.instance.allowedIps,
                    version: peer.instance.version,
                    obfuscation: obfuscationOf(peer.instance),
                },
                {
                    privateKey: peer.privateKey,
                    presharedKey: peer.presharedKey,
                    address: peer.address,
                },
                endpoint,
                name,
            );
        } catch (error) {
            this.logger.warn(`awg: config for peer ${peer.uuid}: ${error}`);
            return null;
        }
    }

    private subscriptionDocument(settings: AwgSettings, configs: IAwgUserConfig[]) {
        const now = new Date();
        const y = now.getUTCFullYear();
        const m = String(now.getUTCMonth() + 1).padStart(2, '0');
        const d = String(now.getUTCDate()).padStart(2, '0');
        return {
            subscriptionName: settings.remark || 'AmneziaWG',
            version: 1,
            updatedAt: `${y}-${m}-${d}`,
            profiles: configs.map((item) => ({
                name: item.remark,
                hostUuid: item.hostUuid,
                endpoint: item.endpoint,
                filename: item.filename,
                vpn: item.vpn,
                conf: item.conf,
            })),
        };
    }

    private async buildView(): Promise<GetAwgCommand.Response['response']> {
        const settings = await this.repository.getOrCreateSettings();
        const instances = await this.repository.listInstances();
        return {
            config: {
                enabled: settings.enabled,
                remark: settings.remark,
                defaultVersion: settings.defaultVersion,
                dns: settings.dns,
                keepalive: settings.keepalive,
                allowedIps: settings.allowedIps,
                mtu: settings.mtu,
            },
            status: {
                instances: instances.length,
                peers: instances.reduce((sum, item) => sum + item._count.peers, 0),
                egress: 'sidecar-nat',
            },
            instances: instances.map((instance) => this.toInstanceView(instance)),
            versions: [...AWG_VERSIONS],
        };
    }

    private toInstanceView(instance: AwgInstanceWithNode) {
        const obfuscation = obfuscationOf(instance);
        return {
            uuid: instance.uuid,
            nodeUuid: instance.nodeUuid,
            nodeName: instance.node.name,
            nodeAddress: instance.node.address,
            listenPort: instance.listenPort,
            subnet: instance.subnet,
            serverAddress: serverAddressFromSubnet(instance.subnet) ?? '',
            publicKey: instance.publicKey,
            mtu: instance.mtu,
            effectiveMtu: effectiveMtu(instance.mtu, instance.s4),
            dns: instance.dns,
            keepalive: instance.keepalive,
            allowedIps: instance.allowedIps,
            endpoint: instance.endpoint,
            version: instance.version,
            obfuscation,
            peers: instance._count.peers,
        };
    }

    private toUserAccess(user: Users, peers: AwgPeerWithRefs[]) {
        return {
            userId: Number(user.id),
            username: user.username,
            shortUuid: user.shortUuid,
            enabled: peers.some((peer) => peer.enabled),
            grantedManually: peers.some((peer) => peer.grantedManually),
            status: user.status,
            peers: peers.map((peer) => ({
                instanceUuid: peer.instanceUuid,
                nodeUuid: peer.instance.nodeUuid,
                nodeName: peer.instance.node.name,
                address: peer.address,
                publicKey: peer.publicKey,
                enabled: peer.enabled,
                bound: peer.bound,
                reportedRxBytes: Number(peer.reportedRxBytes),
                reportedTxBytes: Number(peer.reportedTxBytes),
            })),
            reportedUpBytes: peers.reduce((sum, peer) => sum + Number(peer.reportedRxBytes), 0),
            reportedDownBytes: peers.reduce((sum, peer) => sum + Number(peer.reportedTxBytes), 0),
        };
    }

    private opts(node: {
        address: string;
        port: number | null;
        proxyUrl: string | null;
    }): INodeConnectionOpts {
        return { address: node.address, port: node.port, proxyUrl: node.proxyUrl };
    }

    private assert(error: string | null): void {
        if (error) {
            throw new AwgConfigError(error);
        }
    }

    private check(result: { value: string; error: string | null }): string {
        this.assert(result.error);
        return result.value;
    }

    private failWith<T>(
        error: unknown,
        fallback: { code: string; message: string; httpCode: number },
    ): TResult<T> {
        if (error instanceof AwgConfigError) {
            if (/no free addresses/.test(error.message)) {
                return fail(ERRORS.AWG_SUBNET_FULL);
            }
            return fail(ERRORS.AWG_INVALID_CONFIG.withMessage(error.message));
        }
        this.logger.error(error);
        return fail(fallback);
    }
}
