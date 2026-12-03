import { z } from 'zod';

import { TRUSTTUNNEL_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { TrustTunnelUserLinkSchema, TrustTunnelUserSchema } from '../../models';

export namespace GetTrustTunnelUsersCommand {
    export const url = REST_API.TRUSTTUNNEL.USERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.USERS,
        'get',
        'List TrustTunnel users',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(TrustTunnelUserSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertTrustTunnelUserCommand {
    export const url = REST_API.TRUSTTUNNEL.UPSERT_USER;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.UPSERT_USER,
        'put',
        'Create or update a TrustTunnel user (password is generated if omitted)',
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
        response: TrustTunnelUserSchema.extend({
            links: z.array(TrustTunnelUserLinkSchema).optional(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteTrustTunnelUserCommand {
    export const url = REST_API.TRUSTTUNNEL.DELETE_USER(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.DELETE_USER(':userId'),
        'delete',
        'Remove a user from TrustTunnel',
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

export namespace GetTrustTunnelUserLinkCommand {
    export const url = REST_API.TRUSTTUNNEL.USER_LINK(':userId');
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        TRUSTTUNNEL_ROUTES.USER_LINK(':userId'),
        'get',
        'Get trusttunnel:// and tt:// links for a user',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({
        userId: z.coerce.number().int(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            links: z.array(TrustTunnelUserLinkSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
