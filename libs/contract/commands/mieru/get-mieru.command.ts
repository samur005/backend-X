import { z } from 'zod';

import { MIERU_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { MieruViewSchema } from '../../models';

export namespace GetMieruCommand {
    export const url = REST_API.MIERU.GET;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.GET,
        'get',
        'Get mieru configuration, listeners and status',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: MieruViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
