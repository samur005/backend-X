import { z } from 'zod';

import { AWG_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AwgViewSchema } from '../../models';

export namespace GetAwgCommand {
    export const url = REST_API.AWG.GET;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.GET,
        'get',
        'Get AmneziaWG configuration, instances and status',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: AwgViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
