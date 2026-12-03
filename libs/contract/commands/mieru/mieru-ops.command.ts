import { z } from 'zod';

import { MIERU_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { MieruNodeStatusSchema, MieruViewSchema } from '../../models';

export namespace RestartMieruCommand {
    export const url = REST_API.MIERU.RESTART;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.RESTART,
        'post',
        'Reconcile the mita sidecar on nodes with a mieru listener',
        { scope: 'update', kind: 'write' },
    );

    export const ResponseSchema = z.object({
        response: MieruViewSchema.extend({
            nodes: z.array(MieruNodeStatusSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetMieruNodeStatusCommand {
    export const url = REST_API.MIERU.NODE_STATUS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.NODE_STATUS,
        'get',
        'Get mita (mieru) sidecar status from nodes',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(MieruNodeStatusSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetMieruSubscriptionPreviewCommand {
    export const url = REST_API.MIERU.SUBSCRIPTION;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.SUBSCRIPTION,
        'get',
        'Preview the mieru JSON subscription document (passwords masked)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            document: z.string(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
