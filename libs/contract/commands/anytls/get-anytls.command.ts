import { z } from 'zod';

import { ANYTLS_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AnyTlsViewSchema } from '../../models';

export namespace GetAnytlsCommand {
    export const url = REST_API.ANYTLS.GET;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.GET,
        'get',
        'Get AnyTLS configuration, inbounds and status',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: AnyTlsViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
