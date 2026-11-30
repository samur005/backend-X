import { z } from 'zod';

import { AWG_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AWG_VERSION_VALUES, AwgViewSchema } from '../../models';

export namespace UpdateAwgCommand {
    export const url = REST_API.AWG.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.UPDATE,
        'patch',
        'Update AmneziaWG global settings',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        remark: z.string().max(100).optional(),
        defaultVersion: z.enum(AWG_VERSION_VALUES).optional(),
        dns: z.string().optional(),
        keepalive: z.number().int().min(0).max(3600).optional(),
        allowedIps: z.string().optional(),
        mtu: z.number().int().min(0).max(1500).optional(),
        syncNodes: z.boolean().optional(),
    });

    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: AwgViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
