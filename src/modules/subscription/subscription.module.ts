import cors from 'cors';

import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { SUBSCRIPTION_CONTROLLER, SUBSCRIPTION_ROUTES } from '@libs/contracts/api';

import { AnytlsModule } from '@modules/anytls/anytls.module';
import { AwgModule } from '@modules/awg/awg.module';
import { MieruModule } from '@modules/mieru/mieru.module';
import { NaiveModule } from '@modules/naive/naive.module';
import { TrustTunnelModule } from '@modules/trusttunnel/trusttunnel.module';
import { OlcrtcModule } from '@modules/olcrtc/olcrtc.module';
import { QwdttModule } from '@modules/qwdtt/qwdtt.module';
import { ResponseRulesMiddleware } from '@modules/subscription-response-rules/middleware/response-rules.middleware';
import { SubscriptionResponseRulesModule } from '@modules/subscription-response-rules/subscription-response-rules.module';
import { SubscriptionTemplateModule } from '@modules/subscription-template/subscription-template.module';

import { SubscriptionController, SubscriptionsController } from './controllers';
import { SubscriptionService } from './subscription.service';

@Module({
    imports: [
        CqrsModule,
        SubscriptionTemplateModule,
        SubscriptionResponseRulesModule,
        QwdttModule,
        AwgModule,
        OlcrtcModule,
        AnytlsModule,
        MieruModule,
        NaiveModule,
        TrustTunnelModule,
    ],
    controllers: [SubscriptionController, SubscriptionsController],
    providers: [SubscriptionService],
    exports: [],
})
export class SubscriptionModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
        consumer
            .apply(
                cors({
                    origin: '*',
                    methods: 'GET',
                    credentials: false,
                }),
            )
            .forRoutes(SubscriptionController);
        consumer
            .apply(ResponseRulesMiddleware)
            .exclude(
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/info`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/qwdtt`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/awg`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/awg/:hostUuid/conf`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/olcrtc`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/anytls`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/mieru`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/naive`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/trusttunnel`,
                    method: RequestMethod.GET,
                },
            )
            .forRoutes(
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid`,
                    method: RequestMethod.GET,
                },
                {
                    path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/:clientType`,
                    method: RequestMethod.GET,
                },
                // ...REQUEST_TEMPLATE_TYPE_VALUES.map((clientType) => ({
                //     path: `${SUBSCRIPTION_CONTROLLER}${SUBSCRIPTION_ROUTES.GET}/:shortUuid/${clientType}`,
                //     method: RequestMethod.GET,
                // })),
            );
    }
}
