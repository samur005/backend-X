import { z } from 'zod';

import { AWG_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AwgNodeStatusSchema, AwgViewSchema } from '../../models';

export namespace RestartAwgCommand {
    export const url = REST_API.AWG.RESTART;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.RESTART,
        'post',
        'Reconcile AmneziaWG sidecars on nodes with an AWG server',
        { scope: 'update', kind: 'write' },
    );

    export const ResponseSchema = z.object({
        response: AwgViewSchema.extend({
            nodes: z.array(AwgNodeStatusSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetAwgNodeStatusCommand {
    export const url = REST_API.AWG.NODE_STATUS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.NODE_STATUS,
        'get',
        'Get AmneziaWG sidecar status from nodes',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(AwgNodeStatusSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetAwgSubscriptionPreviewCommand {
    export const url = REST_API.AWG.SUBSCRIPTION;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.SUBSCRIPTION,
        'get',
        'Preview the AmneziaWG JSON subscription document (keys masked)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            document: z.string(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
