import { z } from 'zod';

import { NAIVE_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { NaiveViewSchema } from '../../models';

export namespace GetNaiveCommand {
    export const url = REST_API.NAIVE.GET;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.GET,
        'get',
        'Get naive configuration, inbounds and status',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: NaiveViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
