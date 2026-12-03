import { z } from 'zod';

import { TRUSTTUNNEL_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { TrustTunnelViewSchema } from '../../models';

export namespace GetTrustTunnelCommand {
    export const url = REST_API.TRUSTTUNNEL.GET;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.GET,
        'get',
        'Get TrustTunnel configuration, endpoints and status',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: TrustTunnelViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
