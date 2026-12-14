import { z } from 'zod';

import { NAIVE_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { NaiveUserLinkSchema, NaiveUserSchema } from '../../models';

export namespace GetNaiveUsersCommand {
    export const url = REST_API.NAIVE.USERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.USERS,
        'get',
        'List naive users',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(NaiveUserSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertNaiveUserCommand {
    export const url = REST_API.NAIVE.UPSERT_USER;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.UPSERT_USER,
        'put',
        'Create or update a naive user (password is generated if omitted)',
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
        response: NaiveUserSchema.extend({
            links: z.array(NaiveUserLinkSchema).optional(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteNaiveUserCommand {
    export const url = REST_API.NAIVE.DELETE_USER(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.DELETE_USER(':userId'),
        'delete',
        'Remove a user from naive',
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

export namespace GetNaiveUserLinkCommand {
    export const url = REST_API.NAIVE.USER_LINK(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        NAIVE_ROUTES.USER_LINK(':userId'),
        'get',
        'Get naive links (http2://, naive+https://, naive+quic://) for a user',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({
        userId: z.coerce.number().int(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            links: z.array(NaiveUserLinkSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
