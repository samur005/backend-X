import { z } from 'zod';

import { TRUSTTUNNEL_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import {
    TRUSTTUNNEL_CERT_SOURCE_VALUES,
    TRUSTTUNNEL_PROTOCOL_VALUES,
    TrustTunnelInstanceSchema,
} from '../../models';

export namespace GetTrustTunnelInstancesCommand {
    export const url = REST_API.TRUSTTUNNEL.INSTANCES;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.INSTANCES,
        'get',
        'List TrustTunnel endpoints',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(TrustTunnelInstanceSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertTrustTunnelInstanceCommand {
    export const url = REST_API.TRUSTTUNNEL.UPSERT_INSTANCE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.UPSERT_INSTANCE,
        'put',
        'Create or update the TrustTunnel endpoint (official trusttunnel_endpoint) on a node',
        { scope: 'update', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        nodeUuid: z.uuid(),
        listen: z.string().optional(),
        listenPort: z.number().int().optional(),
        protocols: z.enum(['', ...TRUSTTUNNEL_PROTOCOL_VALUES]).optional(),
        hostname: z.string().max(253).optional(),
        certSource: z.enum(TRUSTTUNNEL_CERT_SOURCE_VALUES).optional(),
        certificatePem: z.string().optional(),
        keyPem: z.string().optional(),
        certificatePath: z.string().optional(),
        keyPath: z.string().optional(),
        insecure: z.boolean().optional(),
        endpoint: z.string().optional(),
        syncNode: z.boolean().optional(),
    });
    export type RequestBody = z.infer<typeof RequestBodySchema>;

    export const ResponseSchema = z.object({
        response: TrustTunnelInstanceSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteTrustTunnelInstanceCommand {
    export const url = REST_API.TRUSTTUNNEL.DELETE_INSTANCE(':nodeUuid');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.DELETE_INSTANCE(':nodeUuid'),
        'delete',
        'Delete the TrustTunnel endpoint on a node',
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
