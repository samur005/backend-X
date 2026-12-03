import { z } from 'zod';

import { ANYTLS_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { ANYTLS_CERT_SOURCE_VALUES, AnyTlsViewSchema } from '../../models';

export namespace UpdateAnytlsCommand {
    export const url = REST_API.ANYTLS.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.UPDATE,
        'patch',
        'Update AnyTLS global settings',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        remark: z.string().max(100).optional(),
        defaultListenPort: z.number().int().optional(),
        paddingScheme: z.string().optional(),
        defaultSni: z.string().optional(),
        defaultAlpn: z.string().optional(),
        defaultInsecure: z.boolean().optional(),
        certSource: z.enum(ANYTLS_CERT_SOURCE_VALUES).optional(),
        defaultCertificatePem: z.string().optional(),
        defaultKeyPem: z.string().optional(),
        syncNodes: z.boolean().optional(),
    });

    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: AnyTlsViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
