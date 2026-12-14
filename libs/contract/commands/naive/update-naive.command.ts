import { z } from 'zod';

import { NAIVE_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import {
    NAIVE_CERT_SOURCE_VALUES,
    NAIVE_NETWORK_VALUES,
    NAIVE_QUIC_CONGESTION_VALUES,
    NAIVE_LINK_SELECT_VALUES,
    NaiveViewSchema,
} from '../../models';

export namespace UpdateNaiveCommand {
    export const url = REST_API.NAIVE.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.UPDATE,
        'patch',
        'Update naive global settings',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        remark: z.string().max(100).optional(),
        defaultListenPort: z.number().int().optional(),
        defaultNetwork: z.enum(NAIVE_NETWORK_VALUES).optional(),
        defaultQuicCongestionControl: z.enum(NAIVE_QUIC_CONGESTION_VALUES).optional(),
        defaultSni: z.string().optional(),
        defaultAlpn: z.string().optional(),
        defaultInsecure: z.boolean().optional(),
        certSource: z.enum(NAIVE_CERT_SOURCE_VALUES).optional(),
        defaultCertificatePem: z.string().optional(),
        defaultKeyPem: z.string().optional(),
        syncNodes: z.boolean().optional(),
        defaultLinkSelect: z.enum(NAIVE_LINK_SELECT_VALUES).optional(),
        defaultIncludeLegacyLink: z.boolean().optional(),
    });

    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: NaiveViewSchema,
    });

    export type Response = z.infer<typeof ResponseSchema>;
}
