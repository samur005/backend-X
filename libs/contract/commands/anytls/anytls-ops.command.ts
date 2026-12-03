import { z } from 'zod';

import { ANYTLS_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AnyTlsNodeStatusSchema, AnyTlsViewSchema } from '../../models';

export namespace RestartAnytlsCommand {
    export const url = REST_API.ANYTLS.RESTART;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.RESTART,
        'post',
        'Reconcile the sing-box sidecar on nodes with an AnyTLS inbound',
        { scope: 'update', kind: 'write' },
    );

    export const ResponseSchema = z.object({
        response: AnyTlsViewSchema.extend({
            nodes: z.array(AnyTlsNodeStatusSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetAnytlsNodeStatusCommand {
    export const url = REST_API.ANYTLS.NODE_STATUS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.NODE_STATUS,
        'get',
        'Get sing-box / AnyTLS sidecar status from nodes',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(AnyTlsNodeStatusSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetAnytlsSubscriptionPreviewCommand {
    export const url = REST_API.ANYTLS.SUBSCRIPTION;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.SUBSCRIPTION,
        'get',
        'Preview the AnyTLS JSON subscription document (passwords masked)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            document: z.string(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
