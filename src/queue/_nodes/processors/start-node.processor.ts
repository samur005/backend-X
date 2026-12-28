import { Job } from 'bullmq';
import semver from 'semver';

import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { AxiosService } from '@common/axios/axios.service';
import { RawCacheService } from '@common/raw-cache';
import { formatExecutionTime, getTime } from '@common/utils/get-elapsed-time';
import { CACHE_KEYS, CACHE_KEYS_TTL, EVENTS } from '@libs/contracts/constants';

import { NodeEvent } from '@integration-modules/notifications/interfaces';

import { SINGBOX_INTEGRATION_KEY } from '@modules/anytls/anytls.service';
import { GetAnytlsNodePayloadQuery } from '@modules/anytls/queries';
import { AWG_INTEGRATION_KEY } from '@modules/awg/awg.service';
import { GetAwgNodePayloadQuery } from '@modules/awg/queries';
import { MIERU_INTEGRATION_KEY } from '@modules/mieru/mieru.service';
import { GetMieruNodePayloadQuery } from '@modules/mieru/queries';
import { GetResolvedIntegrationsQuery } from '@modules/node-integrations/queries/get-resolved-integrations';
import { mergeNodeIntegrations } from '@modules/node-integrations/utils';
import { GetPluginByUuidQuery } from '@modules/node-plugins/queries/get-plugin-by-uuid';
import { UpdateNodeCommand } from '@modules/nodes/commands/update-node';
import { GetNodeByUuidQuery } from '@modules/nodes/queries/get-node-by-uuid';
import { OLCRTC_INTEGRATION_KEY } from '@modules/olcrtc/olcrtc.service';
import { GetOlcrtcNodePayloadQuery } from '@modules/olcrtc/queries';
import { GetQwdttNodePayloadQuery } from '@modules/qwdtt/queries';
import { QWDTT_INTEGRATION_KEY } from '@modules/qwdtt/qwdtt.service';
import { GetPreparedConfigWithUsersQuery } from '@modules/users/queries/get-prepared-config-with-users';

import { QUEUES_NAMES } from '@queue/queue.enum';

import { NODES_JOB_NAMES } from '../constants/nodes-job-name.constant';
import { NodesQueuesService } from '../nodes-queues.service';

@Processor(QUEUES_NAMES.NODES.START, {
    concurrency: 40,
})
export class StartNodeProcessor extends WorkerHost {
    private readonly logger = new Logger(StartNodeProcessor.name);

    constructor(
        private readonly axios: AxiosService,
        private readonly nodesQueuesService: NodesQueuesService,
        private readonly queryBus: QueryBus,
        private readonly eventEmitter: EventEmitter2,
        private readonly commandBus: CommandBus,
        private readonly rawCacheService: RawCacheService,
    ) {
        super();
    }

    async process(job: Job<{ nodeUuid: string; force?: boolean }>) {
        let connectingNodeUuid: string | null = null;
        try {
            const { nodeUuid, force } = job.data;

            const nodeCheckup = await this.queryBus.execute(new GetNodeByUuidQuery(nodeUuid));

            if (!nodeCheckup.isOk) {
                this.logger.error(`Node ${nodeUuid} not found`);
                return;
            }

            const { response: node } = nodeCheckup;

            if (node.isConnecting) {
                return;
            }

            await this.rawCacheService.delMany([
                CACHE_KEYS.NODE_SYSTEM_STATS(nodeUuid),
                CACHE_KEYS.NODE_USERS_ONLINE(nodeUuid),
                CACHE_KEYS.NODE_XRAY_UPTIME(nodeUuid),
            ]);

            if (node.activeInbounds.length === 0 || !node.activeConfigProfileUuid) {
                this.logger.warn(
                    `Node ${nodeUuid} has no active config profile or inbounds, disabling and clearing profile from node...`,
                );

                await this.commandBus.execute(
                    new UpdateNodeCommand({
                        uuid: node.uuid,
                        isDisabled: true,
                        activeConfigProfileUuid: null,
                        isConnecting: false,
                        isConnected: false,
                        lastStatusMessage: null,
                        lastStatusChange: new Date(),
                    }),
                );

                await this.nodesQueuesService.stopNode({
                    nodeUuid: node.uuid,
                    isNeedToBeDeleted: false,
                });

                return;
            }

            const connecting = await this.commandBus.execute(
                new UpdateNodeCommand({
                    uuid: node.uuid,
                    isConnecting: true,
                }),
            );
            if (!connecting.isOk) {
                this.logger.error(`Cannot mark node ${node.uuid} as connecting`);
                return;
            }
            connectingNodeUuid = node.uuid;

            const xrayStatusResponse = await this.axios.getNodeHealth({
                nodeUuid: node.uuid,
                address: node.address,
                port: node.port,
            });

            if (!xrayStatusResponse.isOk) {
                await this.commandBus.execute(
                    new UpdateNodeCommand({
                        uuid: node.uuid,
                        lastStatusMessage: xrayStatusResponse.message ?? null,
                        lastStatusChange: new Date(),
                        isConnected: false,
                        isConnecting: false,
                    }),
                );

                this.logger.error(
                    `Pre-check failed. Node: ${node.uuid} – ${node.address}:${node.port}, error: ${xrayStatusResponse.message}`,
                );

                return;
            }

            if (semver.lt(xrayStatusResponse.response.nodeVersion, '2.7.0')) {
                await this.commandBus.execute(
                    new UpdateNodeCommand({
                        uuid: node.uuid,
                        lastStatusMessage: `Outdated version ${xrayStatusResponse.response.nodeVersion} of Remnawave X Node. Please upgrade to the latest version (>= 2.7.0).`,
                        lastStatusChange: new Date(),
                        isConnected: false,
                        isConnecting: false,
                    }),
                );

                this.logger.error(
                    `Outdated version ${xrayStatusResponse.response.nodeVersion} of Remnawave X Node. Please upgrade to the latest version (>= 2.7.0).`,
                );

                return;
            }

            let plugin: {
                uuid: string;
                config: Record<string, unknown>;
                name: string;
            } | null = null;

            if (node.activePluginUuid) {
                const getNodePluginResult = await this.queryBus.execute(
                    new GetPluginByUuidQuery(node.activePluginUuid),
                );

                if (!getNodePluginResult.isOk) {
                    throw new Error('Failed to get node plugin');
                }
                const { response: nodePlugin } = getNodePluginResult;
                plugin = {
                    uuid: nodePlugin.uuid,
                    config: nodePlugin.pluginConfig as Record<string, unknown>,
                    name: nodePlugin.name,
                };
            }

            const syncNodePluginsResponse = await this.axios.syncNodePlugins(
                {
                    plugin,
                },
                {
                    nodeUuid: node.uuid,
                    address: node.address,
                    port: node.port,
                },
            );

            if (!syncNodePluginsResponse.isOk) {
                await this.commandBus.execute(
                    new UpdateNodeCommand({
                        uuid: node.uuid,
                        isConnecting: false,
                        isConnected: false,
                        lastStatusMessage: `Failed to sync node plugins: ${syncNodePluginsResponse.message}`,
                        lastStatusChange: new Date(),
                    }),
                );

                this.logger.error(
                    `Failed to sync node plugins: ${syncNodePluginsResponse.message}`,
                );
                return;
            }

            const startTime = getTime();
            const config = await this.queryBus.execute(
                new GetPreparedConfigWithUsersQuery(
                    node.activeConfigProfileUuid,
                    node.activeInbounds,
                ),
            );

            this.logger.log(`Generated config for node in ${formatExecutionTime(startTime)}`);

            if (!config.isOk) {
                throw new Error('Failed to get config for node');
            }

            const integrationsResult = await this.queryBus.execute(
                new GetResolvedIntegrationsQuery(node.integrationUuids),
            );

            if (!integrationsResult.isOk) {
                throw new Error('Failed to resolve integrations for node');
            }

            let nodeIntegrations = mergeNodeIntegrations(
                node.integrationUuids
                    .map((uuid) => integrationsResult.response.get(uuid))
                    .filter((integration) => integration !== undefined),
            );

            const qwdttPayload = await this.queryBus.execute(
                new GetQwdttNodePayloadQuery(node.uuid),
            );
            if (qwdttPayload) {
                nodeIntegrations = {
                    ...nodeIntegrations,
                    [QWDTT_INTEGRATION_KEY]: qwdttPayload,
                };
            }

            const awgPayload = await this.queryBus.execute(new GetAwgNodePayloadQuery(node.uuid));
            if (awgPayload) {
                nodeIntegrations = {
                    ...nodeIntegrations,
                    [AWG_INTEGRATION_KEY]: awgPayload,
                };
            }

            const olcrtcPayload = await this.queryBus.execute(
                new GetOlcrtcNodePayloadQuery(node.uuid),
            );
            if (olcrtcPayload) {
                nodeIntegrations = {
                    ...nodeIntegrations,
                    [OLCRTC_INTEGRATION_KEY]: olcrtcPayload,
                };
            }

            const anytlsPayload = await this.queryBus.execute(
                new GetAnytlsNodePayloadQuery(node.uuid),
            );
            if (anytlsPayload) {
                nodeIntegrations = {
                    ...nodeIntegrations,
                    [SINGBOX_INTEGRATION_KEY]: anytlsPayload,
                };
            }
            const mieruPayload = await this.queryBus.execute(
                new GetMieruNodePayloadQuery(node.uuid),
            );
            if (mieruPayload) {
                nodeIntegrations = {
                    ...nodeIntegrations,
                    [MIERU_INTEGRATION_KEY]: mieruPayload,
                };
            }

            const reqStartTime = getTime();

            const startNodeResult = await this.axios.startXray(
                {
                    xrayConfig: config.response.config as unknown as Record<string, unknown>,
                    internals: {
                        hashes: config.response.hashesPayload,
                        forceRestart: force ?? false,
                        metadata: {
                            uuid: node.uuid,
                            name: node.name,
                            countryCode: node.countryCode,
                            id: Number(node.id),
                            tags: node.tags,
                        },
                        integrations: nodeIntegrations,
                    },
                },
                {
                    nodeUuid: node.uuid,
                    address: node.address,
                    port: node.port,
                },
            );

            if (!startNodeResult.isOk) {
                this.logger.warn(`Node start request failed after ${formatExecutionTime(reqStartTime)}`);
                await this.commandBus.execute(
                    new UpdateNodeCommand({
                        uuid: node.uuid,
                        lastStatusMessage: startNodeResult.message ?? null,
                        lastStatusChange: new Date(),
                        isConnected: false,
                        isConnecting: false,
                    }),
                );

                return;
            }

            const nodeResponse = startNodeResult.response;
            if (nodeResponse.isStarted) {
                this.logger.log(`Started node in ${formatExecutionTime(reqStartTime)}`);
            } else {
                this.logger.warn(`Node core did not start after ${formatExecutionTime(reqStartTime)}`);
            }

            await this.rawCacheService.setMany([
                {
                    key: CACHE_KEYS.NODE_SYSTEM_INFO(node.uuid),
                    value: nodeResponse.system.info,
                },
                {
                    key: CACHE_KEYS.NODE_VERSIONS(node.uuid),
                    value:
                        nodeResponse.nodeInformation.version && nodeResponse.version
                            ? {
                                  xray: nodeResponse.version,
                                  node: nodeResponse.nodeInformation.version,
                              }
                            : null,
                },
                {
                    key: CACHE_KEYS.NODE_SYSTEM_STATS(node.uuid),
                    value: nodeResponse.system.stats,
                    ttlSeconds: CACHE_KEYS_TTL.NODE_SYSTEM_STATS,
                },
            ]);

            const updateNodeResult = await this.commandBus.execute(
                new UpdateNodeCommand({
                    uuid: node.uuid,
                    isConnected: nodeResponse.isStarted,
                    lastStatusMessage: nodeResponse.error ?? null,
                    lastStatusChange: new Date(),
                    isConnecting: false,
                }),
            );

            if (!updateNodeResult.isOk) {
                this.logger.error(`Failed to update node ${node.uuid}`);
                return;
            }

            if (!node.isConnected && nodeResponse.isStarted) {
                this.eventEmitter.emit(
                    EVENTS.NODE.CONNECTION_RESTORED,
                    new NodeEvent(updateNodeResult.response, EVENTS.NODE.CONNECTION_RESTORED),
                );
            }

            return;
        } catch (error) {
            this.logger.error(`Error handling "${NODES_JOB_NAMES.START_NODE}" job: ${error}`);
            if (connectingNodeUuid) {
                try {
                    const current = await this.queryBus.execute(new GetNodeByUuidQuery(connectingNodeUuid));
                    if (current.isOk && current.response.isConnecting) {
                        await this.commandBus.execute(new UpdateNodeCommand({
                            uuid: connectingNodeUuid,
                            isConnecting: false,
                            isConnected: false,
                            lastStatusMessage: 'Node startup failed',
                            lastStatusChange: new Date(),
                        }));
                    }
                } catch {
                    this.logger.error(`Could not clear connecting state for node ${connectingNodeUuid}`);
                }
            }
        }
    }
}
