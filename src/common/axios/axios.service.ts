import { PlainRecoveryLedger } from '../management/plain-recovery-ledger';
import { classifyPlainAdmission } from './plain-recovery-admission';
import {assertRuntimeWriterFenceQualified} from '../management/local-admission';
import {createHash,createPublicKey,X509Certificate} from 'node:crypto';
import {PrismaService} from '../database/prisma.service';
import {LegacyRotationManager,LegacySession} from './legacy-rotation-manager';
import {LegacyRotationRepository} from './legacy-rotation-repository';
import {PrivateLegacyRotationProof} from './legacy-rotation-proof';
import { ScopedActivationManager } from './scoped-activation';
import { PrivateScopedActivationProof } from './scoped-activation-proof';
import { PrivateIsolatedCredentials } from './isolated-credentials';
import { IsolatedScope,isolatedScopeValid } from './isolated-scope';
import type { ProbeTarget,HealthState } from './managed-route-core';
import { DiagnosticManager } from './managed-diagnostics';
import { PrivateCandidates } from './managed-candidate-attestation';
import { ERRORS } from '@contract/constants';
import axios, {
    AxiosError,
    AxiosInstance,
    AxiosRequestConfig,
    AxiosResponse,
    RawAxiosRequestHeaders,
} from 'axios';
import https from 'node:https';
import { promisify } from 'node:util';
import { constants as zlibConstants, zstdCompress, ZstdOptions } from 'node:zlib';

import { Injectable, Logger } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';

import {
    AddUserCommand,
    AddUsersCommand,
    BlockIpsCommand,
    CollectReportsCommand,
    DropIpsCommand,
    DropUsersConnectionsCommand,
    GetCombinedStatsCommand,
    GetGeocheckCommand,
    GetNodeHealthCheckCommand,
    GetSystemStatsCommand,
    GetUserIpListCommand,
    GetUsersIpListCommand,
    GetUsersStatsCommand,
    RecreateTablesCommand,
    RemoveUserCommand,
    RemoveUsersCommand,
    StartXrayCommand,
    StopXrayCommand,
    SyncCommand,
    UnblockIpsCommand,
} from '@remnawave/node-contract';

import { TypedConfigService } from '@common/config/app-config';
import { prettyBytesUtil } from '@common/utils/bytes';
import { deriveSni } from '@common/utils/certs';
import { formatExecutionTime, getTime } from '@common/utils/get-elapsed-time';

import { GetNodeJwtCommand } from '@modules/keygen/commands/get-node-jwt';

import { fail, ok, TResult } from '../types';
import {
    INodeAwgStatusResponse,
    INodeAwgSyncRequest,
    INodeAwgSyncResponse,
    INodeAwgTrafficResponse,
    NODE_AWG_ROUTES,
} from './awg-node.contract';
import { INodeConnectionOpts, INodeRequestOpts, IMtlsOptions } from './axios.interfaces';
import {
    INodeMieruStatusResponse,
    INodeMieruSyncRequest,
    INodeMieruSyncResponse,
    INodeMieruTrafficResponse,
    NODE_MIERU_ROUTES,
} from './mieru-node.contract';
import { MtlsSocksProxyAgent } from './mtls-agent';
import { ManagedRouteManager, SelectedRoute, Snapshot } from './managed-route-core';
import { MANAGED_ROUTE_GUARD_VERSION } from './managed-fleet-preflight';
import { ManagedRouteRepository } from './managed-route-repository';
import { ManagedLifecycleRepository } from './managed-lifecycle-repository';
import { LifecycleManager } from './managed-lifecycle';
import { PrivateAttestations } from './managed-lifecycle-attestation';
import { ManagedBrokerProvider } from './managed-broker-provider';
import { PlainPrivateClaimRouteRunner } from './plain-private-route-runner';
import { PlainInitialCommissionSession,type CommissionSessionApproval } from './plain-initial-commission';
import {MixedPrivateReconciler} from '../management/mixed-private-reconciler';
import {MixedRecoveryLedger,type MixedClaimSnapshot} from '../management/mixed-recovery-ledger';
import {MixedReceiptCustody} from '../management/mixed-receipt-custody';
import type {MixedRuntimeReceipt} from '../management/mixed-runtime-receipt';
import type {MixedIsolatedScope} from './mixed-isolated-scope';
import {PrivateMixedIsolatedCredentials} from './mixed-isolated-credentials';
import {MixedPrivateRouteRunner} from './mixed-private-route-runner';
import {PlainPrivateReconciler} from '../management/plain-private-reconciler';
import {PlainReceiptCustody} from '../management/plain-receipt-custody';
import {PlainProfileGeneration} from '../management/plain-profile-generation';
import type {PlainAppliedReceipt} from '../management/plain-vless-recovery';
import { createPinnedAgent, probePinnedHealth } from './managed-health-transport';

import {
    INodeOlcrtcGenerateRoomRequest,
    INodeOlcrtcGenerateRoomResponse,
    INodeOlcrtcStatusResponse,
    INodeOlcrtcSyncRequest,
    INodeOlcrtcSyncResponse,
    INodeOlcrtcTrafficResponse,
    NODE_OLCRTC_ROUTES,
} from './olcrtc-node.contract';
import {
    INodeQwdttStatusResponse,
    INodeQwdttSyncRequest,
    INodeQwdttSyncResponse,
    INodeQwdttTrafficResponse,
    NODE_QWDTT_ROUTES,
} from './qwdtt-node.contract';
import {
    INodeSingboxStatusResponse,
    INodeSingboxSyncRequest,
    INodeSingboxSyncResponse,
    INodeSingboxTrafficResponse,
    NODE_SINGBOX_ROUTES,
} from './singbox-node.contract';

const EMPTY_BODY: Readonly<Record<string, never>> = {};
const MAX_NODE_ERROR_LENGTH = 2000;
const ZSTD_HEADERS: RawAxiosRequestHeaders = { 'Content-Encoding': 'zstd' };

const zstdCompressAsync = promisify(zstdCompress);

const ZSTD_OPTIONS: ZstdOptions = {
    params: {
        [zlibConstants.ZSTD_c_compressionLevel]: 1,
        [zlibConstants.ZSTD_c_enableLongDistanceMatching]: 1,
        [zlibConstants.ZSTD_c_windowLog]: 25,
    },
    chunkSize: 1024 * 1024,
};

@Injectable()
export class AxiosService {
    private readonly logger = new Logger(AxiosService.name);

    private axiosInstance: AxiosInstance;
    private mtlsOptions: IMtlsOptions;
    private servername: string | undefined;
    private sharedJwtPublicKey: string | undefined;
    private readonly isolatedCredentials=new PrivateIsolatedCredentials();
    private readonly managedRoutes: ManagedRouteManager;
    private readonly plainRecoveryLedger:PlainRecoveryLedger;
    // Deliberately OFF. Reserved/held plain nodes refuse ordinary mutations
    // until the private scheduler/transport and fleet gate are qualified.
    private readonly plainRecoveryQualified=false;
    private readonly socksAgentCache = new Map<string, MtlsSocksProxyAgent>();

    constructor(
        private readonly commandBus: CommandBus,
        private readonly configService: TypedConfigService,
        routeStore: ManagedRouteRepository,
        private readonly brokerProvider: ManagedBrokerProvider,
        private readonly lifecycleStore: ManagedLifecycleRepository,
        private readonly prisma:PrismaService,
    ) {
        this.plainRecoveryLedger=new PlainRecoveryLedger(prisma);
        this.managedRoutes = new ManagedRouteManager(routeStore, this.brokerProvider, {
            probe: target => this.probeWithCredentials(target),
        });
        this.axiosInstance = axios.create({
            timeout: 45_000,
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
        });
    }

    public async assertPlainRecoveryAdmissionReady():Promise<void>{
        await this.plainRecoveryLedger.assertAdmissionReady();
    }

    public async setJwt() {
        // Main, processors and scheduler all call this before serving work.
        // Migration and least-privilege admission grants MUST precede rollout.
        await this.plainRecoveryLedger.assertAdmissionReady();
        try {
            const result = await this.commandBus.execute(new GetNodeJwtCommand());

            if (!result.isOk) {
                throw new Error(
                    'There are a problem with the JWT token. Please restart Remnawave.',
                );
            }

            const jwt = result.response;

            this.axiosInstance.defaults.headers.common['Authorization'] = `Bearer ${jwt.jwtToken}`;
            this.sharedJwtPublicKey=jwt.jwtPublicKey;

            if (this.configService.getOrThrow('SERVICE_SNI_VERIFICATION')) {
                this.servername = deriveSni(jwt.caCert, jwt.jwtPublicKey);
            } else {
                this.servername = undefined;
            }

            this.mtlsOptions = {
                cert: jwt.clientCert,
                key: jwt.clientKey,
                ca: jwt.caCert,
            };

            const httpsAgent = new https.Agent({
                ...this.mtlsOptions,
                checkServerIdentity: () => undefined,
                rejectUnauthorized: true,
                keepAlive: true,
                minVersion: 'TLSv1.3',
                servername: this.servername,
            });

            this.axiosInstance.defaults.httpsAgent = httpsAgent;

            this.logger.log('Interceptor registered');
            this.logger.log(`Node SNI: ${this.servername}`);
        } catch (error) {
            this.logger.error(`Error in onApplicationBootstrap: ${error}`);
            throw error;
        }
    }

    // Private constructor only, intentionally not used by any scheduler,
    // controller, or route. No route qualification flag toggled.
    private plainClaimRunner():PlainPrivateClaimRouteRunner {
        return new PlainPrivateClaimRouteRunner(this.managedRoutes,scope=>this.scopedTransport(scope));
    }
    /** Private verified commissioning composition. Existing cross-process
     * fence remains mandatory; no environment override, API capability or
     * scheduler arming via this factory. The independent coordinator must
     * supply actual authorized origin proof, not health-only callback. */
    public createVerifiedPlainInitialReconciler(approval:CommissionSessionApproval, dataProof:(node:{nodeUuid:string;operationId:string;scopeDigest:string},receipt:PlainAppliedReceipt,deadline:number)=>Promise<boolean>):PlainPrivateReconciler{
        assertRuntimeWriterFenceQualified();
        return PlainPrivateReconciler.production(this.plainRecoveryLedger,new PlainReceiptCustody(),new PlainProfileGeneration(this.prisma),
            new PlainPrivateClaimRouteRunner(this.managedRoutes,scope=>this.scopedTransport(scope),new PlainInitialCommissionSession(approval)),dataProof);
    }
    /** Staged private mixed factory. Actual independent fleet fence and root
     * issuer provisioning are required; do not activate from public UI. */
    public createVerifiedMixedReconciler(dataProof:(scope:MixedIsolatedScope,snapshot:MixedClaimSnapshot,receipt:MixedRuntimeReceipt,deadline:number)=>Promise<boolean>):MixedPrivateReconciler{
        assertRuntimeWriterFenceQualified();
        const credentials=new PrivateMixedIsolatedCredentials();
        return new MixedPrivateReconciler(new MixedRecoveryLedger(new PlainProfileGeneration(this.prisma)),new MixedReceiptCustody(),
            new MixedPrivateRouteRunner(this.prisma,this.brokerProvider,async scope=>{
                if(!this.sharedJwtPublicKey||!this.mtlsOptions?.ca||!this.mtlsOptions.cert)throw Error('Mixed isolated credentials unavailable');
                const c=await credentials.get(scope,{ca:this.mtlsOptions.ca,cert:this.mtlsOptions.cert,jwtPublicKey:this.sharedJwtPublicKey});
                return {...c,sni:deriveSni(c.mtls.ca,c.jwtPublicKey)};
            }),dataProof);
    }
    private async scopedTransport(scope:IsolatedScope){
        if(!this.sharedJwtPublicKey||!this.mtlsOptions?.ca||!this.mtlsOptions.cert)
            throw Error('Isolated node credentials unavailable');
        const c=await this.isolatedCredentials.get(scope,{ca:this.mtlsOptions.ca,cert:this.mtlsOptions.cert,jwtPublicKey:this.sharedJwtPublicKey});
        return {...c,sni:deriveSni(c.mtls.ca,c.jwtPublicKey)};
    }
    private async probeWithCredentials(target:ProbeTarget,timeoutMs=15000):Promise<HealthState>{
        try{
            if(target.isolatedScope!==undefined&&target.isolatedScope!==null){
                const scope=target.isolatedScope;
                if(!isolatedScopeValid(scope,scope.nodeUuid,target.address,target.port)||target.pin!==scope.serverPin)return 'identity_error';
                const c=await this.scopedTransport(scope);
                return probePinnedHealth(target,c.authorization,c.mtls,c.sni,timeoutMs);
            }
            return probePinnedHealth(target,String(this.axiosInstance.defaults.headers.common['Authorization']??''),this.mtlsOptions,this.servername,timeoutMs);
        }catch{return 'auth_error';}
    }
    private resolveAgent(proxyUrl: null | string): https.Agent {
        if (!proxyUrl) {
            return this.axiosInstance.defaults.httpsAgent as https.Agent;
        }

        const cached = this.socksAgentCache.get(proxyUrl);
        if (cached) return cached;

        const httpsAgent = new MtlsSocksProxyAgent(proxyUrl, this.mtlsOptions, this.servername);
        this.socksAgentCache.set(proxyUrl, httpsAgent);

        return httpsAgent;
    }

    private getNodeUrl(url: string, path: string, port: null | number): string {
        return port ? `https://${url}:${port}${path}` : `https://${url}${path}`;
    }

    private extractNodeError(error: AxiosError): string {
        const data = error.response?.data;

        let reason: string | undefined;

        if (typeof data === 'string') {
            reason = data;
        } else if (data && typeof data === 'object') {
            const body = data as { error?: unknown; message?: unknown };

            reason =
                typeof body.message === 'string'
                    ? body.message
                    : typeof body.error === 'string'
                      ? body.error
                      : JSON.stringify(data);
        }

        reason = reason?.trim();

        if (!reason) {
            return error.message;
        }

        return reason.length > MAX_NODE_ERROR_LENGTH
            ? `${reason.slice(0, MAX_NODE_ERROR_LENGTH)}…`
            : reason;
    }

    private async request<TResponse extends { response: unknown }>(
        params: INodeRequestOpts,
    ): Promise<TResult<TResponse['response']>> {
        const {
            label,
            opts,
            path,
            data,
            compress: useCompression = false,
            handle500 = false,
            internalError = false,
            logAxiosError = true,
            method = 'post',
            timeout,
        } = params;

        // A queue's route/address fields are snapshots only. Missing UUID
        // (old worker payload) is rejected by routeRequest before any network
        // IO; deployment must quiesce/drain old workers before enrolment.
        const requestTimeout = timeout ?? 45_000;
        try {
            let body: unknown = EMPTY_BODY;
            let headers: RawAxiosRequestHeaders | undefined;

            if (method === 'post') {
                body = data ?? EMPTY_BODY;
                if (useCompression) {
                    const startTime = getTime();
                    const { buffer: compressedData, size } = await this.compressData(data);
                    this.logger.log(
                        `[ZSTD] [${label}] ${formatExecutionTime(startTime)} | ${prettyBytesUtil(size)} -> ${prettyBytesUtil(compressedData.length)}`,
                    );
                    body = compressedData;
                    headers = ZSTD_HEADERS;
                }
            }

            return await this.managedRoutes.routeRequest(opts.nodeUuid, requestTimeout, async route => {
                // Inside exact existing route lock: initial reservation/commit
                // cannot race a prior ordinary passthrough before network IO.
                const admission=await this.plainRecoveryLedger.admit(opts.nodeUuid,classifyPlainAdmission(path,data,this.plainRecoveryQualified));
                if(admission!=='passthrough')return fail(ERRORS.NODE_ERROR_WITH_MSG.withMessage(admission==='queued'?'Managed plain desired-state reconciliation queued':'Managed plain mutation blocked'));
                const url = this.getNodeUrl(route.address, path, route.port);
                const managed = route.pin !== null;
                // Scoped credential failure is a managed failure, never a
                // fallback to the shared default CA/JWT/agent.
                const scope=route.isolatedScope;
                const scoped=scope!==undefined&&scope!==null?await this.scopedTransport(scope):null;
                const httpsAgent = managed
                    ? createPinnedAgent(route.proxy, scoped?.mtls??this.mtlsOptions, scoped?scoped.sni:this.servername, route.pin!)
                    : this.resolveAgent(route.proxy);
                // Absolute bound in addition to Axios inactivity timeout.
                // Keep below the DB transaction lock deadline.
                const controller = new AbortController();
                const deadline = setTimeout(() => controller.abort(), requestTimeout);
                try {
                    const config: AxiosRequestConfig = { headers:scoped?{...headers,Authorization:scoped.authorization}:headers, httpsAgent, timeout:requestTimeout,
                        signal:controller.signal,
                        ...(managed ? {proxy:false as const,maxRedirects:0} : {}),
                    };
                    const response: AxiosResponse<TResponse> =
                        method === 'get'
                            ? await this.axiosInstance.get<TResponse>(url, config)
                            : await this.axiosInstance.post<TResponse>(url, body, config);
                    return ok(response.data.response);
                } catch (error) {
                    if (managed) {
                        // Never stringify Axios error/config containing private
                        // SOCKS auth, client key, bearer token, or node payload.
                        if (logAxiosError) this.logger.error(`Managed node ${label} request failed`);
                        return fail(ERRORS.NODE_ERROR_WITH_MSG.withMessage('Managed node request failed'));
                    }
                    if (internalError) return this.failWithInternalError(label,error);
                    if (error instanceof AxiosError) {
                        if (logAxiosError) this.logger.error(`Error in Axios ${label} request: ${error.message}`);
                        if (handle500 && error.response?.status === 500) {
                            return fail(ERRORS.NODE_ERROR_500_WITH_MSG.withMessage(this.extractNodeError(error)));
                        }
                        return fail(ERRORS.NODE_ERROR_WITH_MSG.withMessage(JSON.stringify(error.message)));
                    }
                    this.logger.error(`Error in ${label}: ${error}`);
                    return fail(ERRORS.NODE_ERROR_WITH_MSG.withMessage(JSON.stringify(error) ?? 'Unknown error'));
                } finally {
                    clearTimeout(deadline);
                    if(managed) httpsAgent.destroy();
                }
            });
        } catch {
            // Invalid UUID/row, DB unavailable, credential mismatch/absence,
            // lock timeout or transaction outcome unknown: no legacy fallback.
            return fail(ERRORS.NODE_ERROR_WITH_MSG.withMessage('Node route unavailable or changed'));
        }
    }

    /** In-process API for future verified management coordinator only.
     * No public controller/action capability advertises these methods. */
    /** Staged only. No caller/route capability and qualification still false.
     * Actual target witness collector/host journal and real SQL/IPC tests
     * must be reviewed before any active constructor is permitted. */
    public createVerifiedLegacySession(session:LegacySession):LegacyRotationManager{
        assertRuntimeWriterFenceQualified();
        // Actual shared issuer identity and scoped credential validation, not
        // attestation-provided claims. Requires runtime writer/boot gate.
        const shared=()=>{
            try{
                const ca=this.mtlsOptions.ca,jwt=this.sharedJwtPublicKey;
                if(!ca||!jwt)return null;
                const pin=(key:ReturnType<typeof createPublicKey>)=>createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex');
                return {caPin:pin(new X509Certificate(ca).publicKey),jwtPin:pin(createPublicKey(jwt))};
            }catch{return null;}
        };
        return new LegacyRotationManager(new LegacyRotationRepository(this.prisma),new PrivateLegacyRotationProof(),this.brokerProvider,{
            probe:target=>this.probeWithCredentials(target,6000),
        },shared,async scope=>{try{await this.scopedTransport(scope);return true;}catch{return false;}},session,Date.now,true);
    }
    public createUnqualifiedScopedActivation():ScopedActivationManager{
        return new ScopedActivationManager(this.lifecycleStore,new PrivateScopedActivationProof(),this.brokerProvider,{
            probe:target=>this.probeWithCredentials(target,6000),
        },Date.now,false);
    }
    public async verifyInactiveIsolatedNode(nodeUuid:string):Promise<HealthState>{
        try{
            return await this.lifecycleStore.withLifecycleLocked(nodeUuid,async s=>{
                if(!s||!s.row.disabled||s.row.proxy!==null||s.row.pin!==null||s.row.generation!==null||s.row.brokerDigest!==null||s.row.valid!==null||
                   !s.row.isolatedScope||!isolatedScopeValid(s.row.isolatedScope,nodeUuid,s.row.address,s.row.port))return 'unknown';
                return this.probeWithCredentials({address:s.row.address,port:2222,pin:s.row.isolatedScope.serverPin,proxy:null,isolatedScope:s.row.isolatedScope},6000);
            });
        }catch{return 'unknown';}
    }
    public createReadOnlyDiagnostics(nodeUuid:string,expiresAt:number):DiagnosticManager{
        // Make a closure containing only read methods and fixed health GET.
        const store=this.lifecycleStore;
        return new DiagnosticManager({
            readLifecycle:uuid=>store.readLifecycle(uuid),
            withLifecycleLocked:(uuid,run)=>store.withLifecycleLocked(uuid,run),
        },new PrivateCandidates(),this.brokerProvider,{
            probe:target=>this.probeWithCredentials(target,6000),
        },nodeUuid,expiresAt);
    }
    public createVerifiedLifecycle(offlineBootstrapEnabled:boolean):LifecycleManager{
        // Must be initialized by the actual setJwt() path in this API process.
        const authorization=String(this.axiosInstance.defaults.headers.common['Authorization']??'');
        if(!authorization.startsWith('Bearer ')||!this.mtlsOptions?.ca||!this.mtlsOptions?.cert||!this.mtlsOptions?.key)
            throw new Error('Management lifecycle mTLS unavailable');
        return new LifecycleManager(this.lifecycleStore,new PrivateAttestations(),this.brokerProvider,{
            probe:target=>this.probeWithCredentials(target),
        },Date.now,offlineBootstrapEnabled===true);
    }
    public managedGuardVersion(){return MANAGED_ROUTE_GUARD_VERSION;}
    public managedSnapshot(nodeUuid:string){return this.managedRoutes.snapshot(nodeUuid);}
    public managedProbe(snapshot:Snapshot,route:SelectedRoute){return this.managedRoutes.probe(snapshot,route);}
    public managedCompareAndSet(snapshot:Snapshot,route:SelectedRoute,proof:object){
        return this.managedRoutes.compareAndSet(snapshot,route,proof);
    }

    /*
     * XRAY MANAGEMENT
     */

    public async startXray(
        data: StartXrayCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<StartXrayCommand.Response['response']>> {
        return this.request<StartXrayCommand.Response>({
            label: 'START XRAY',
            path: StartXrayCommand.url,
            opts,
            data,
            compress: true,
            logAxiosError: false,
            timeout: 60_000,
        });
    }

    public async stopXray(
        opts: INodeConnectionOpts,
    ): Promise<TResult<StopXrayCommand.Response['response']>> {
        return this.request<StopXrayCommand.Response>({
            label: 'STOP XRAY',
            path: StopXrayCommand.url,
            opts,
            method: 'get',
        });
    }

    public async getNodeHealth(
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetNodeHealthCheckCommand.Response['response']>> {
        return this.request<GetNodeHealthCheckCommand.Response>({
            label: 'GET NODE HEALTH',
            path: GetNodeHealthCheckCommand.url,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    /*
     * STATS MANAGEMENT
     */

    public async getUsersStats(
        data: GetUsersStatsCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetUsersStatsCommand.Response['response']>> {
        return this.request<GetUsersStatsCommand.Response>({
            label: 'GET USERS STATS',
            path: GetUsersStatsCommand.url,
            opts,
            data,
            timeout: 15_000,
        });
    }

    public async getIpsList(
        data: GetUserIpListCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetUserIpListCommand.Response['response']>> {
        return this.request<GetUserIpListCommand.Response>({
            label: 'GET IPS LIST',
            path: GetUserIpListCommand.url,
            opts,
            data,
            logAxiosError: false,
            timeout: 5_000,
        });
    }

    public async getUsersIpsList(
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetUsersIpListCommand.Response['response']>> {
        return this.request<GetUsersIpListCommand.Response>({
            label: 'GET USERS IPS LIST',
            path: GetUsersIpListCommand.url,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 10_000,
        });
    }

    public async getSystemStats(
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetSystemStatsCommand.Response['response']>> {
        return this.request<GetSystemStatsCommand.Response>({
            label: 'GET SYSTEM STATS',
            path: GetSystemStatsCommand.url,
            opts,
            method: 'get',
            handle500: true,
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async getCombinedStats(
        data: GetCombinedStatsCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetCombinedStatsCommand.Response['response']>> {
        return this.request<GetCombinedStatsCommand.Response>({
            label: 'GET COMBINED STATS',
            path: GetCombinedStatsCommand.url,
            opts,
            data,
            handle500: true,
            logAxiosError: false,
        });
    }

    public async getGeocheck(
        data: GetGeocheckCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<GetGeocheckCommand.Response['response']>> {
        return this.request<GetGeocheckCommand.Response>({
            label: 'GET GEO CHECK',
            path: GetGeocheckCommand.url,
            opts,
            data,
            handle500: true,
            logAxiosError: false,
            timeout: 55_000,
        });
    }

    /*
     * User management
     */

    public async addUser(
        data: AddUserCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<AddUserCommand.Response['response']>> {
        return this.request<AddUserCommand.Response>({
            label: 'ADD USER',
            path: AddUserCommand.url,
            opts,
            data,
            timeout: 20_000,
        });
    }

    public async deleteUser(
        data: RemoveUserCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<RemoveUserCommand.Response['response']>> {
        return this.request<RemoveUserCommand.Response>({
            label: 'DELETE USER',
            path: RemoveUserCommand.url,
            opts,
            data,
            internalError: true,
            timeout: 20_000,
        });
    }

    public async addUsers(
        data: AddUsersCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<AddUsersCommand.Response['response']>> {
        return this.request<AddUsersCommand.Response>({
            label: 'ADD USERS',
            path: AddUsersCommand.url,
            opts,
            data,
            compress: true,
            timeout: 20_000,
        });
    }

    public async deleteUsers(
        data: RemoveUsersCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<RemoveUsersCommand.Response['response']>> {
        return this.request<RemoveUsersCommand.Response>({
            label: 'DELETE USERS',
            path: RemoveUsersCommand.url,
            opts,
            data,
            compress: true,
            internalError: true,
            timeout: 20_000,
        });
    }

    public async dropUsersConnections(
        data: DropUsersConnectionsCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<DropUsersConnectionsCommand.Response['response']>> {
        return this.request<DropUsersConnectionsCommand.Response>({
            label: 'DROP USERS CONNECTIONS',
            path: DropUsersConnectionsCommand.url,
            opts,
            data,
            timeout: 10_000,
        });
    }

    public async dropIpsConnections(
        data: DropIpsCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<DropIpsCommand.Response['response']>> {
        return this.request<DropIpsCommand.Response>({
            label: 'DROP IPS CONNECTIONS',
            path: DropIpsCommand.url,
            opts,
            data,
            timeout: 10_000,
        });
    }

    public async syncNodePlugins(
        data: SyncCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<SyncCommand.Response['response']>> {
        return this.request<SyncCommand.Response>({
            label: 'SYNC-NODE-PLUGINS',
            path: SyncCommand.url,
            opts,
            data,
            compress: true,
            logAxiosError: false,
            timeout: 10_000,
        });
    }

    public async collectTorrentBlockerReports(
        opts: INodeConnectionOpts,
    ): Promise<TResult<CollectReportsCommand.Response['response']>> {
        return this.request<CollectReportsCommand.Response>({
            label: 'COLLECT TORRENT BLOCKER REPORTS',
            path: CollectReportsCommand.url,
            opts,
            logAxiosError: false,
            timeout: 20_000,
        });
    }

    public async blockIps(
        data: BlockIpsCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<BlockIpsCommand.Response['response']>> {
        return this.request<BlockIpsCommand.Response>({
            label: 'BLOCK IPS',
            path: BlockIpsCommand.url,
            opts,
            data,
            timeout: 10_000,
        });
    }

    public async unblockIps(
        data: UnblockIpsCommand.Request,
        opts: INodeConnectionOpts,
    ): Promise<TResult<UnblockIpsCommand.Response['response']>> {
        return this.request<UnblockIpsCommand.Response>({
            label: 'UNBLOCK IPS',
            path: UnblockIpsCommand.url,
            opts,
            data,
            timeout: 10_000,
        });
    }

    public async recreateTables(
        opts: INodeConnectionOpts,
    ): Promise<TResult<RecreateTablesCommand.Response['response']>> {
        return this.request<RecreateTablesCommand.Response>({
            label: 'RECREATE TABLES',
            path: RecreateTablesCommand.url,
            opts,
            timeout: 10_000,
        });
    }

    /*
     * QWDTT SIDECAR
     */

    public async syncQwdtt(
        data: INodeQwdttSyncRequest,
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeQwdttSyncResponse>> {
        return this.request<{ response: INodeQwdttSyncResponse }>({
            label: 'SYNC QWDTT',
            path: NODE_QWDTT_ROUTES.SYNC,
            opts,
            data,
            timeout: 30_000,
        });
    }

    public async getQwdttStatus(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeQwdttStatusResponse>> {
        return this.request<{ response: INodeQwdttStatusResponse }>({
            label: 'GET QWDTT STATUS',
            path: NODE_QWDTT_ROUTES.STATUS,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async getQwdttTraffic(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeQwdttTrafficResponse>> {
        return this.request<{ response: INodeQwdttTrafficResponse }>({
            label: 'GET QWDTT TRAFFIC',
            path: NODE_QWDTT_ROUTES.TRAFFIC,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    /*
     * AWG SIDECAR
     */

    public async syncAwg(
        data: INodeAwgSyncRequest,
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeAwgSyncResponse>> {
        return this.request<{ response: INodeAwgSyncResponse }>({
            label: 'SYNC AWG',
            path: NODE_AWG_ROUTES.SYNC,
            opts,
            data,
            timeout: 30_000,
        });
    }

    public async getAwgStatus(opts: INodeConnectionOpts): Promise<TResult<INodeAwgStatusResponse>> {
        return this.request<{ response: INodeAwgStatusResponse }>({
            label: 'GET AWG STATUS',
            path: NODE_AWG_ROUTES.STATUS,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async getAwgTraffic(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeAwgTrafficResponse>> {
        return this.request<{ response: INodeAwgTrafficResponse }>({
            label: 'GET AWG TRAFFIC',
            path: NODE_AWG_ROUTES.TRAFFIC,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    /*
     * olcRTC SIDECAR
     */

    /** May create a room on the node (salutejazz `mode: gen` takes up to ~60 s). */
    public async syncOlcrtc(
        data: INodeOlcrtcSyncRequest,
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeOlcrtcSyncResponse>> {
        return this.request<{ response: INodeOlcrtcSyncResponse }>({
            label: 'SYNC OLCRTC',
            path: NODE_OLCRTC_ROUTES.SYNC,
            opts,
            data,
            timeout: 90_000,
        });
    }

    public async getOlcrtcStatus(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeOlcrtcStatusResponse>> {
        return this.request<{ response: INodeOlcrtcStatusResponse }>({
            label: 'GET OLCRTC STATUS',
            path: NODE_OLCRTC_ROUTES.STATUS,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async getOlcrtcTraffic(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeOlcrtcTrafficResponse>> {
        return this.request<{ response: INodeOlcrtcTrafficResponse }>({
            label: 'GET OLCRTC TRAFFIC',
            path: NODE_OLCRTC_ROUTES.TRAFFIC,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async generateOlcrtcRoom(
        data: INodeOlcrtcGenerateRoomRequest,
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeOlcrtcGenerateRoomResponse>> {
        return this.request<{ response: INodeOlcrtcGenerateRoomResponse }>({
            label: 'GENERATE OLCRTC ROOM',
            path: NODE_OLCRTC_ROUTES.GENERATE_ROOM,
            opts,
            data,
            logAxiosError: false,
            timeout: 90_000,
        });
    }

    /*
     * SING-BOX SIDECAR (AnyTLS, later naive)
     */

    public async syncSingbox(
        data: INodeSingboxSyncRequest,
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeSingboxSyncResponse>> {
        return this.request<{ response: INodeSingboxSyncResponse }>({
            label: 'SYNC SINGBOX',
            path: NODE_SINGBOX_ROUTES.SYNC,
            opts,
            data,
            timeout: 30_000,
        });
    }

    public async getSingboxStatus(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeSingboxStatusResponse>> {
        return this.request<{ response: INodeSingboxStatusResponse }>({
            label: 'GET SINGBOX STATUS',
            path: NODE_SINGBOX_ROUTES.STATUS,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async getSingboxTraffic(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeSingboxTrafficResponse>> {
        return this.request<{ response: INodeSingboxTrafficResponse }>({
            label: 'GET SINGBOX TRAFFIC',
            path: NODE_SINGBOX_ROUTES.TRAFFIC,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    /*
     * MIERU SIDECAR (official mita)
     */

    public async syncMieru(
        data: INodeMieruSyncRequest,
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeMieruSyncResponse>> {
        return this.request<{ response: INodeMieruSyncResponse }>({
            label: 'SYNC MIERU',
            path: NODE_MIERU_ROUTES.SYNC,
            opts,
            data,
            timeout: 30_000,
        });
    }

    public async getMieruStatus(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeMieruStatusResponse>> {
        return this.request<{ response: INodeMieruStatusResponse }>({
            label: 'GET MIERU STATUS',
            path: NODE_MIERU_ROUTES.STATUS,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    public async getMieruTraffic(
        opts: INodeConnectionOpts,
    ): Promise<TResult<INodeMieruTrafficResponse>> {
        return this.request<{ response: INodeMieruTrafficResponse }>({
            label: 'GET MIERU TRAFFIC',
            path: NODE_MIERU_ROUTES.TRAFFIC,
            opts,
            method: 'get',
            logAxiosError: false,
            timeout: 15_000,
        });
    }

    private failWithInternalError<T>(label: string, error: unknown): TResult<T> {
        if (error instanceof AxiosError) {
            this.logger.error(`Error in ${label}: ${error.response?.data}`);
        } else {
            this.logger.error(`Error in ${label}: ${error}`);
        }

        return fail(ERRORS.INTERNAL_SERVER_ERROR);
    }

    private async compressData(data: unknown): Promise<{
        buffer: Buffer;
        size: number;
    }> {
        const buffer = Buffer.from(JSON.stringify(data));

        return {
            buffer: await zstdCompressAsync(buffer, {
                ...ZSTD_OPTIONS,
                pledgedSrcSize: buffer.length,
            }),
            size: buffer.length,
        };
    }
}
