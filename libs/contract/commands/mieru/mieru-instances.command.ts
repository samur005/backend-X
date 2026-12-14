import { z } from 'zod';

import { MIERU_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { MIERU_TRANSPORT_VALUES, MieruInstanceSchema } from '../../models';

export namespace GetMieruInstancesCommand {
    export const url = REST_API.MIERU.INSTANCES;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.INSTANCES,
        'get',
        'List mieru listeners',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(MieruInstanceSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertMieruInstanceCommand {
    export const url = REST_API.MIERU.UPSERT_INSTANCE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.UPSERT_INSTANCE,
        'put',
        'Create or update the mieru listener (official mita) on a node',
        { scope: 'update', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        nodeUuid: z.uuid(),
        listen: z.string().optional(),
        listenPort: z.number().int().optional(),
        transport: z.enum(MIERU_TRANSPORT_VALUES).optional(),
        // null clears the traffic pattern; mita and links then use none.
        trafficPatternSeed: z.number().int().min(-2147483648).max(2147483647).nullable().optional(),
        trafficPatternUnlockAll: z.boolean().optional(),
        endpoint: z.string().optional(),
        syncNode: z.boolean().optional(),
    });
    export type RequestBody = z.infer<typeof RequestBodySchema>;

    export const ResponseSchema = z.object({
        response: MieruInstanceSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteMieruInstanceCommand {
    export const url = REST_API.MIERU.DELETE_INSTANCE(':nodeUuid');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.DELETE_INSTANCE(':nodeUuid'),
        'delete',
        'Delete the mieru listener on a node',
        { scope: 'delete', kind: 'write' },
    );

    export const RequestParamSchema = z.object({
        nodeUuid: z.uuid(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({ ok: z.boolean() }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
