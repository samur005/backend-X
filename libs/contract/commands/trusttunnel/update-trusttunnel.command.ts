import { z } from 'zod';

import { TRUSTTUNNEL_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { TRUSTTUNNEL_PROTOCOL_VALUES, TrustTunnelViewSchema } from '../../models';

export namespace UpdateTrustTunnelCommand {
    export const url = REST_API.TRUSTTUNNEL.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.UPDATE,
        'patch',
        'Update TrustTunnel global settings',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        remark: z.string().max(100).optional(),
        // 443 is refused (Xray).
        defaultListenPort: z.number().int().min(1).max(65535).optional(),
        defaultProtocols: z.enum(TRUSTTUNNEL_PROTOCOL_VALUES).optional(),
        ipv6Available: z.boolean().optional(),
        syncNodes: z.boolean().optional(),
    });

    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: TrustTunnelViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
