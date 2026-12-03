import { z } from 'zod';

import { MIERU_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { MieruUserLinkSchema, MieruUserSchema } from '../../models';

export namespace GetMieruUsersCommand {
    export const url = REST_API.MIERU.USERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.USERS,
        'get',
        'List mieru users',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(MieruUserSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertMieruUserCommand {
    export const url = REST_API.MIERU.UPSERT_USER;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.UPSERT_USER,
        'put',
        'Create or update a mieru user (password is generated if omitted)',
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
        response: MieruUserSchema.extend({
            links: z.array(MieruUserLinkSchema).optional(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteMieruUserCommand {
    export const url = REST_API.MIERU.DELETE_USER(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.DELETE_USER(':userId'),
        'delete',
        'Remove a user from mieru',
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

export namespace GetMieruUserLinkCommand {
    export const url = REST_API.MIERU.USER_LINK(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        MIERU_ROUTES.USER_LINK(':userId'),
        'get',
        'Get mierus:// links for a user',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({
        userId: z.coerce.number().int(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            links: z.array(MieruUserLinkSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
