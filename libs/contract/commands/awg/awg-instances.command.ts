import { z } from 'zod';

import { AWG_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AWG_VERSION_VALUES, AwgInstanceSchema, AwgObfuscationSchema } from '../../models';

export namespace GetAwgInstancesCommand {
    export const url = REST_API.AWG.INSTANCES;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.INSTANCES,
        'get',
        'List AmneziaWG servers (one per node)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(AwgInstanceSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertAwgInstanceCommand {
    export const url = REST_API.AWG.UPSERT_INSTANCE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.UPSERT_INSTANCE,
        'put',
        'Create or update the AmneziaWG server on a node',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        nodeUuid: z.uuid(),
        listenPort: z.number().int().min(1).max(65535).optional(),
        subnet: z.string().optional(),
        mtu: z.number().int().min(0).max(1500).optional(),
        dns: z.string().optional(),
        keepalive: z.number().int().min(0).max(3600).optional(),
        allowedIps: z.string().optional(),
        endpoint: z.string().max(255).optional(),
        version: z.enum(AWG_VERSION_VALUES).optional(),
        obfuscation: AwgObfuscationSchema.partial().optional(),
        regenerateObfuscation: z.boolean().optional(),
        regenerateKeys: z.boolean().optional(),
        syncNodes: z.boolean().optional(),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: AwgInstanceSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteAwgInstanceCommand {
    export const url = REST_API.AWG.DELETE_INSTANCE;
    export const TSQ_url = url(':nodeUuid');

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.DELETE_INSTANCE(':nodeUuid'),
        'delete',
        'Remove the AmneziaWG server from a node',
        { scope: 'delete', kind: 'write' },
    );

    export const RequestParamSchema = z.object({
        nodeUuid: z.uuid(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            ok: z.boolean(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GenerateAwgObfuscationCommand {
    export const url = REST_API.AWG.GENERATE_OBFUSCATION;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.GENERATE_OBFUSCATION,
        'post',
        'Generate a random AmneziaWG parameter set for a version',
        { scope: 'read', kind: 'read' },
    );

    export const RequestSchema = z.object({
        version: z.enum(AWG_VERSION_VALUES),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: AwgObfuscationSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
