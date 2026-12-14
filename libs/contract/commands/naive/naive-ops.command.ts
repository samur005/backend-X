import { z } from 'zod';

import { NAIVE_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { NaiveNodeStatusSchema, NaiveViewSchema } from '../../models';

export namespace RestartNaiveCommand {
    export const url = REST_API.NAIVE.RESTART;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.RESTART,
        'post',
        'Reconcile the sing-box sidecar on nodes with a naive inbound',
        { scope: 'update', kind: 'write' },
    );

    export const ResponseSchema = z.object({
        response: NaiveViewSchema.extend({
            nodes: z.array(NaiveNodeStatusSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetNaiveNodeStatusCommand {
    export const url = REST_API.NAIVE.NODE_STATUS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.NODE_STATUS,
        'get',
        'Get sing-box / naive sidecar status from nodes',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(NaiveNodeStatusSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetNaiveSubscriptionPreviewCommand {
    export const url = REST_API.NAIVE.SUBSCRIPTION;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.SUBSCRIPTION,
        'get',
        'Preview the naive JSON subscription document (passwords masked)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            document: z.string(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
