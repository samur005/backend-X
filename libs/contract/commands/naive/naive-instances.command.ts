import { z } from 'zod';

import { NAIVE_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import {
    NAIVE_CERT_SOURCE_VALUES,
    NAIVE_NETWORK_VALUES,
    NAIVE_QUIC_CONGESTION_VALUES,
    NAIVE_LINK_SELECT_VALUES,
    NAIVE_LEGACY_LINK_VALUES,
    NaiveInstanceSchema,
} from '../../models';

export namespace GetNaiveInstancesCommand {
    export const url = REST_API.NAIVE.INSTANCES;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.INSTANCES,
        'get',
        'List naive inbounds',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(NaiveInstanceSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertNaiveInstanceCommand {
    export const url = REST_API.NAIVE.UPSERT_INSTANCE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.UPSERT_INSTANCE,
        'put',
        'Create or update a naive inbound on a node',
        { scope: 'update', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        nodeUuid: z.uuid(),
        listen: z.string().optional(),
        listenPort: z.number().int().optional(),
        sni: z.string().optional(),
        alpn: z.string().optional(),
        insecure: z.boolean().optional(),
        certSource: z.enum(NAIVE_CERT_SOURCE_VALUES).optional(),
        certificatePem: z.string().optional(),
        keyPem: z.string().optional(),
        certificatePath: z.string().optional(),
        keyPath: z.string().optional(),
        network: z.enum(['', ...NAIVE_NETWORK_VALUES]).optional(),
        quicCongestionControl: z.enum(NAIVE_QUIC_CONGESTION_VALUES).optional(),
        endpoint: z.string().optional(),
        syncNode: z.boolean().optional(),
        linkSelect: z.enum(['', ...NAIVE_LINK_SELECT_VALUES]).optional(),
        includeLegacyLink: z.enum(NAIVE_LEGACY_LINK_VALUES).optional(),
    });
    export type RequestBody = z.infer<typeof RequestBodySchema>;

    export const ResponseSchema = z.object({
        response: NaiveInstanceSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteNaiveInstanceCommand {
    export const url = REST_API.NAIVE.DELETE_INSTANCE(':nodeUuid');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.DELETE_INSTANCE(':nodeUuid'),
        'delete',
        'Delete the naive inbound on a node',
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
