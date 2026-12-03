import { z } from 'zod';

import { MIERU_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { MIERU_MULTIPLEXING_VALUES, MIERU_TRANSPORT_VALUES, MieruViewSchema } from '../../models';

export namespace UpdateMieruCommand {
    export const url = REST_API.MIERU.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.UPDATE,
        'patch',
        'Update mieru global settings',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        remark: z.string().max(100).optional(),
        defaultListenPort: z.number().int().optional(),
        defaultTransport: z.enum(MIERU_TRANSPORT_VALUES).optional(),
        multiplexing: z.enum(MIERU_MULTIPLEXING_VALUES).optional(),
        // null = mita's default MTU.
        mtu: z.number().int().min(1280).max(1500).nullable().optional(),
        userHintIsMandatory: z.boolean().optional(),
        syncNodes: z.boolean().optional(),
    });

    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: MieruViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
