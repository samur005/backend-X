import { z } from 'zod';

import { ANYTLS_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { ANYTLS_CERT_SOURCE_VALUES, AnyTlsInstanceSchema } from '../../models';

export namespace GetAnytlsInstancesCommand {
    export const url = REST_API.ANYTLS.INSTANCES;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.INSTANCES,
        'get',
        'List AnyTLS inbounds',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(AnyTlsInstanceSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertAnytlsInstanceCommand {
    export const url = REST_API.ANYTLS.UPSERT_INSTANCE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.UPSERT_INSTANCE,
        'put',
        'Create or update an AnyTLS inbound on a node',
        { scope: 'update', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        nodeUuid: z.uuid(),
        listen: z.string().optional(),
        listenPort: z.number().int().optional(),
        sni: z.string().optional(),
        alpn: z.string().optional(),
        insecure: z.boolean().optional(),
        certSource: z.enum(ANYTLS_CERT_SOURCE_VALUES).optional(),
        certificatePem: z.string().optional(),
        keyPem: z.string().optional(),
        certificatePath: z.string().optional(),
        keyPath: z.string().optional(),
        paddingScheme: z.string().optional(),
        endpoint: z.string().optional(),
        syncNode: z.boolean().optional(),
    });
    export type RequestBody = z.infer<typeof RequestBodySchema>;

    export const ResponseSchema = z.object({
        response: AnyTlsInstanceSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteAnytlsInstanceCommand {
    export const url = REST_API.ANYTLS.DELETE_INSTANCE(':nodeUuid');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.DELETE_INSTANCE(':nodeUuid'),
        'delete',
        'Delete the AnyTLS inbound on a node',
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
