import { z } from 'zod';

import { ANYTLS_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AnyTlsUserLinkSchema, AnyTlsUserSchema } from '../../models';

export namespace GetAnytlsUsersCommand {
    export const url = REST_API.ANYTLS.USERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.USERS,
        'get',
        'List AnyTLS users',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(AnyTlsUserSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertAnytlsUserCommand {
    export const url = REST_API.ANYTLS.UPSERT_USER;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.UPSERT_USER,
        'put',
        'Create or update an AnyTLS user (password is generated if omitted)',
        { scope: 'update', kind: 'write' },
    );

    export const RequestBodySchema = z.object({
        userId: z.number().int().optional(),
        username: z.string().optional(),
        enabled: z.boolean().optional(),
        password: z.string().min(1).optional(),
        rotatePassword: z.boolean().optional(),
        syncNodes: z.boolean().optional(),
    });
    export type RequestBody = z.infer<typeof RequestBodySchema>;

    export const ResponseSchema = z.object({
        response: AnyTlsUserSchema.extend({
            links: z.array(AnyTlsUserLinkSchema).optional(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteAnytlsUserCommand {
    export const url = REST_API.ANYTLS.DELETE_USER(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.DELETE_USER(':userId'),
        'delete',
        'Remove a user from AnyTLS',
        { scope: 'delete', kind: 'write' },
    );

    export const RequestParamSchema = z.object({
        userId: z.coerce.number().int(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({ ok: z.boolean() }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetAnytlsUserLinkCommand {
    export const url = REST_API.ANYTLS.USER_LINK(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        ANYTLS_ROUTES.USER_LINK(':userId'),
        'get',
        'Get anytls:// links for a user',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({
        userId: z.coerce.number().int(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            links: z.array(AnyTlsUserLinkSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
