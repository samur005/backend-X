import { Response } from 'express';

import { Controller, Get, HttpStatus, Param, Query, Res, UseFilters } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Endpoint } from '@common/decorators/base-endpoint';
import { GetSrrContext } from '@common/decorators/get-srr-context';
import { HttpExceptionFilter } from '@common/exception/http-exception.filter';
import { PublicHttpExceptionFilter } from '@common/exception/public-http-exception.filter';
import { errorHandler } from '@common/helpers/error-handler.helper';
import {
    CONTROLLERS_INFO,
    SUBSCRIPTION_CONTROLLER,
    SUBSCRIPTION_ROUTES,
} from '@libs/contracts/api';
import { GetSubscriptionInfoByShortUuidCommand } from '@libs/contracts/commands';

import { AnytlsService } from '@modules/anytls/anytls.service';
import { AwgService } from '@modules/awg/awg.service';
import { MieruService } from '@modules/mieru/mieru.service';
import { NaiveService } from '@modules/naive/naive.service';
import { TrustTunnelService } from '@modules/trusttunnel/trusttunnel.service';
import { OlcrtcService } from '@modules/olcrtc/olcrtc.service';
import { QwdttService } from '@modules/qwdtt/qwdtt.service';
import type { ISRRContext } from '@modules/subscription-response-rules/interfaces';
import { ResponseRulesEncryptionService } from '@modules/subscription-response-rules/services/response-rules-encryption.service';

import {
    GetSubscriptionByShortUuidByClientTypeParamDto,
    GetSubscriptionByShortUuidParamDto,
    GetSubscriptionInfoParamDto,
    GetSubscriptionInfoResponseDto,
} from '../dto';
import {
    SubscriptionNotFoundResponse,
    SubscriptionRawResponse,
    SubscriptionWithConfigResponse,
} from '../models';
import { SubscriptionService } from '../subscription.service';

@ApiTags(CONTROLLERS_INFO.SUBSCRIPTION.tag)
@UseFilters(HttpExceptionFilter)
@Controller(SUBSCRIPTION_CONTROLLER)
export class SubscriptionController {
    constructor(
        private readonly subscriptionService: SubscriptionService,
        private readonly responseRulesEncryptionService: ResponseRulesEncryptionService,
        private readonly qwdttService: QwdttService,
        private readonly awgService: AwgService,
        private readonly olcrtcService: OlcrtcService,
        private readonly anytlsService: AnytlsService,
        private readonly mieruService: MieruService,
        private readonly naiveService: NaiveService,
        private readonly trusttunnelService: TrustTunnelService,
    ) {}

    private async finalizeSubscriptionResponse(
        response: Response,
        srrContext: ISRRContext,
        result: SubscriptionWithConfigResponse,
    ): Promise<Response> {
        let body = result.body;
        let contentType = result.contentType;

        if (srrContext.encryption) {
            body = await this.responseRulesEncryptionService.encrypt(body, srrContext.encryption);
            contentType = 'text/plain';
        }

        response.set({
            ...result.headers,
            ...srrContext.headersToApply,
        });

        return response.type(contentType).send(body);
    }

    @Endpoint({
        command: GetSubscriptionInfoByShortUuidCommand,
        httpCode: HttpStatus.OK,
        type: GetSubscriptionInfoResponseDto,
    })
    async getSubscriptionInfoByShortUuid(
        @Param() param: GetSubscriptionInfoParamDto,
    ): Promise<GetSubscriptionInfoResponseDto> {
        const result = await this.subscriptionService.getSubscriptionInfo({
            searchBy: {
                uniqueField: param.shortUuid,
                uniqueFieldKey: 'shortUuid',
            },
            authenticated: false,
        });

        const data = errorHandler(result);
        return {
            response: data,
        };
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/qwdtt'])
    async getQwdttSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const document = await this.qwdttService.getPublicDocument(param.shortUuid);
        if (!document) {
            return response.status(404).send('qWDTT subscription not found');
        }
        return response.status(200).type('application/json').send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/awg'])
    async getAwgSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const document = await this.awgService.getPublicDocument(param.shortUuid);
        if (!document) {
            return response.status(404).send('AWG subscription not found');
        }
        return response.status(200).type('application/json').send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/awg/:hostUuid/conf'])
    async getAwgConf(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Param('hostUuid') hostUuid: string,
        @Res() response: Response,
    ): Promise<Response> {
        const file = await this.awgService.getPublicConf(param.shortUuid, hostUuid);
        if (!file) {
            return response.status(404).send('AWG config not found');
        }
        return response
            .status(200)
            .type('text/plain; charset=utf-8')
            .setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
            .setHeader('Cache-Control', 'no-store')
            .send(file.conf);
    }

    /** olcRTC subscription in olcrtc docs/sub.md format (?format=json for JSON). */
    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/olcrtc'])
    async getOlcrtcSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Query('format') format: string | undefined,
        @Res() response: Response,
    ): Promise<Response> {
        const asJson = format === 'json';
        const document = await this.olcrtcService.getPublicDocument(
            param.shortUuid,
            asJson ? 'json' : 'text',
        );
        if (!document) {
            return response.status(404).send('olcRTC subscription not found');
        }
        return response
            .status(200)
            .type(asJson ? 'application/json' : 'text/plain; charset=utf-8')
            .setHeader('Cache-Control', 'no-store')
            .send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/anytls'])
    async getAnytlsSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const document = await this.anytlsService.getPublicDocument(param.shortUuid);
        if (!document) {
            return response.status(404).send('AnyTLS subscription not found');
        }
        return response.status(200).type('application/json').send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/mieru'])
    async getMieruSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const document = await this.mieruService.getPublicDocument(param.shortUuid);
        if (!document) {
            return response.status(404).send('mieru subscription not found');
        }
        return response.status(200).type('application/json').send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/naive'])
    async getNaiveSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const document = await this.naiveService.getPublicDocument(param.shortUuid);
        if (!document) {
            return response.status(404).send('naive subscription not found');
        }
        return response.status(200).type('application/json').send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid/trusttunnel'])
    async getTrustTunnelSubscription(
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const document = await this.trusttunnelService.getPublicDocument(param.shortUuid);
        if (!document) {
            return response.status(404).send('trusttunnel subscription not found');
        }
        return response.status(200).type('application/json').send(document);
    }

    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid'])
    async getSubscription(
        @GetSrrContext() srrContext: ISRRContext,
        @Param() param: GetSubscriptionByShortUuidParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const result = await this.subscriptionService.getSubscriptionByShortUuid(
            srrContext,
            param.shortUuid,
        );

        if (result instanceof SubscriptionNotFoundResponse) {
            return response.status(404).send(result);
        }

        if (result instanceof SubscriptionRawResponse) {
            return response.status(200).send(result);
        }

        return this.finalizeSubscriptionResponse(response, srrContext, result);
    }

    @UseFilters(PublicHttpExceptionFilter)
    @Get([SUBSCRIPTION_ROUTES.GET + '/:shortUuid' + '/:clientType'])
    async getSubscriptionByClientType(
        @GetSrrContext() srrContext: ISRRContext,
        @Param() param: GetSubscriptionByShortUuidByClientTypeParamDto,
        @Res() response: Response,
    ): Promise<Response> {
        const result = await this.subscriptionService.getSubscriptionByShortUuid(
            srrContext,
            param.shortUuid,
        );

        if (result instanceof SubscriptionNotFoundResponse) {
            return response.status(404).send(result);
        }

        if (result instanceof SubscriptionRawResponse) {
            return response.status(200).send(result);
        }

        return this.finalizeSubscriptionResponse(response, srrContext, result);
    }
}
