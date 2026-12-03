import { z } from 'zod';

import { TRUSTTUNNEL_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { TrustTunnelNodeStatusSchema, TrustTunnelViewSchema } from '../../models';

export namespace RestartTrustTunnelCommand {
    export const url = REST_API.TRUSTTUNNEL.RESTART;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.RESTART,
        'post',
        'Reconcile the TrustTunnel sidecar on nodes with an endpoint',
        { scope: 'update', kind: 'write' },
    );

    export const ResponseSchema = z.object({
        response: TrustTunnelViewSchema.extend({
            nodes: z.array(TrustTunnelNodeStatusSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetTrustTunnelNodeStatusCommand {
    export const url = REST_API.TRUSTTUNNEL.NODE_STATUS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.NODE_STATUS,
        'get',
        'Get TrustTunnel sidecar status from nodes',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(TrustTunnelNodeStatusSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetTrustTunnelSubscriptionPreviewCommand {
    export const url = REST_API.TRUSTTUNNEL.SUBSCRIPTION;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.SUBSCRIPTION,
        'get',
        'Preview the TrustTunnel JSON subscription document (passwords masked)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            document: z.string(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
