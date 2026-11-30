import { z } from 'zod';

import { AWG_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import { AwgClientConfigSchema, AwgUserAccessSchema } from '../../models';

export namespace GetAwgUsersCommand {
    export const url = REST_API.AWG.USERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.USERS,
        'get',
        'List users with AmneziaWG access',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({
        response: z.array(AwgUserAccessSchema),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpsertAwgUserCommand {
    export const url = REST_API.AWG.UPSERT_USER;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.UPSERT_USER,
        'put',
        'Grant or update AmneziaWG access for a user',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        userId: z.number().int().optional(),
        username: z.string().optional(),
        enabled: z.boolean().optional(),
        rotateKeys: z.boolean().optional(),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: AwgUserAccessSchema,
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteAwgUserCommand {
    export const url = REST_API.AWG.DELETE_USER;
    export const TSQ_url = url(':userId');

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.DELETE_USER(':userId'),
        'delete',
        'Revoke AmneziaWG access for a user',
        { scope: 'delete', kind: 'write' },
    );

    export const RequestParamSchema = z.object({
        userId: z.string(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            ok: z.boolean(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetAwgUserLinkCommand {
    export const url = REST_API.AWG.USER_LINK;
    export const TSQ_url = url(':userId');

    export const endpointDetails = getEndpointDetails(
        AWG_ROUTES.USER_LINK(':userId'),
        'get',
        'Get a user AmneziaWG vpn:// links and .conf files',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({
        userId: z.string(),
    });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            link: z.string(),
            configs: z.array(AwgClientConfigSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
