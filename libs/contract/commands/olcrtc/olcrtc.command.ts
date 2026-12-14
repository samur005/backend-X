import { z } from 'zod';

import { OLCRTC_ROUTES, REST_API } from '../../api';
import { getEndpointDetails } from '../../constants';
import {
    OLCRTC_PROVIDER_VALUES,
    OLCRTC_TRANSPORT_VALUES,
    OlcrtcServerSchema,
    OlcrtcServerStatusSchema,
    OlcrtcSettingsSchema,
    OlcrtcTransportOptionsSchema,
    OlcrtcUserLinkSchema,
    OlcrtcUserSchema,
    OlcrtcViewSchema,
} from '../../models';

// "" = provider default transport.
const TransportInputSchema = z.union([z.enum(OLCRTC_TRANSPORT_VALUES), z.literal('')]);
const DurationSchema = z
    .string()
    .max(32)
    .regex(/^$|^\d+(ms|s|m|h)(\d+(ms|s|m|h))*$/, 'use Go durations such as 30m, 6h or 1h30m');
const NoSeparators = (max: number) =>
    z
        .string()
        .max(max)
        .regex(/^[^\s#$]*$/, 'must not contain whitespace, "#" or "$"');

export namespace GetOlcrtcCommand {
    export const url = REST_API.OLCRTC.GET;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.GET,
        'get',
        'Get olcRTC settings, servers and provider matrix',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({ response: OlcrtcViewSchema });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpdateOlcrtcCommand {
    export const url = REST_API.OLCRTC.UPDATE;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.UPDATE,
        'patch',
        'Update global olcRTC settings (enabling provisions user keys)',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        remark: z.string().max(80).optional(),
        defaultProvider: z.enum(OLCRTC_PROVIDER_VALUES).optional(),
        defaultTransport: TransportInputSchema.optional(),
        autoGenerateRooms: z.boolean().optional(),
        defaultJitsiInstance: z.string().max(255).optional(),
        dns: z.string().max(64).optional(),
        maxSessionDuration: DurationSchema.optional(),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({ response: OlcrtcSettingsSchema });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetOlcrtcServersCommand {
    export const url = REST_API.OLCRTC.SERVERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.SERVERS,
        'get',
        'List olcRTC servers (one per node)',
        { scope: 'read', kind: 'read' },
    );

    export const ResponseSchema = z.object({ response: z.array(OlcrtcServerSchema) });
    export type Response = z.infer<typeof ResponseSchema>;
}

const ServerFieldsSchema = z.object({
    enabled: z.boolean().optional(),
    provider: z.enum(OLCRTC_PROVIDER_VALUES).optional(),
    transport: TransportInputSchema.optional(),
    roomId: NoSeparators(512).optional(),
    autoGenerateRoom: z.boolean().optional(),
    jitsiInstance: z.string().max(255).optional(),
    authToken: z.string().max(4096).optional(),
    dns: z.string().max(64).optional(),
    maxSessionDuration: DurationSchema.optional(),
    dtlsProfile: z.string().max(64).optional(),
    statsPort: z.number().int().min(1).max(65535).optional(),
    transportOptions: OlcrtcTransportOptionsSchema.optional(),
    debug: z.boolean().optional(),
    /** Transient VK organizer token for creating a vkcalls room now; never stored. */
    organizerToken: z.string().max(4096).optional(),
});

export namespace CreateOlcrtcServerCommand {
    export const url = REST_API.OLCRTC.CREATE_SERVER;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.CREATE_SERVER,
        'post',
        'Create the olcRTC server on a node',
        { scope: 'create', kind: 'write' },
    );

    export const RequestSchema = ServerFieldsSchema.extend({ nodeUuid: z.uuid() });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({ response: OlcrtcServerSchema });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpdateOlcrtcServerCommand {
    export const url = REST_API.OLCRTC.UPDATE_SERVER;
    export const TSQ_url = url(':uuid');

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.UPDATE_SERVER(':uuid'),
        'patch',
        'Update an olcRTC server',
        { scope: 'update', kind: 'write' },
    );

    export const RequestParamSchema = z.object({ uuid: z.uuid() });
    export type RequestParam = z.infer<typeof RequestParamSchema>;
    export const RequestSchema = ServerFieldsSchema;
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({ response: OlcrtcServerSchema });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace DeleteOlcrtcServerCommand {
    export const url = REST_API.OLCRTC.DELETE_SERVER;
    export const TSQ_url = url(':uuid');

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.DELETE_SERVER(':uuid'),
        'delete',
        'Delete an olcRTC server (stops olcrtc on its node)',
        { scope: 'delete', kind: 'write' },
    );

    export const RequestParamSchema = z.object({ uuid: z.uuid() });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({ response: z.object({ ok: z.boolean() }) });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GenerateOlcrtcRoomCommand {
    export const url = REST_API.OLCRTC.GENERATE_ROOM;
    export const TSQ_url = url(':uuid');

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.GENERATE_ROOM(':uuid'),
        'post',
        'Create a new room on the node for this server and save its id (organizerToken is never stored)',
        { scope: 'update', kind: 'write' },
    );

    export const RequestParamSchema = z.object({ uuid: z.uuid() });
    export type RequestParam = z.infer<typeof RequestParamSchema>;
    export const RequestSchema = z.object({
        organizerToken: z.string().max(4096).optional(),
        syncNode: z.boolean().optional(),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: z.object({
            roomId: z.string(),
            server: OlcrtcServerSchema,
            synced: z.boolean(),
            syncError: z.string().nullable(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetOlcrtcServerStatusCommand {
    export const url = REST_API.OLCRTC.SERVER_STATUS;
    export const TSQ_url = url(':uuid');

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.SERVER_STATUS(':uuid'),
        'get',
        'Live status of the olcRTC sidecar for one server',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({ uuid: z.uuid() });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({ response: OlcrtcServerStatusSchema });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace SyncOlcrtcCommand {
    export const url = REST_API.OLCRTC.SYNC;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.SYNC,
        'post',
        'Push olcRTC config and keys to every olcRTC node now',
        { scope: 'update', kind: 'write' },
    );

    export const ResponseSchema = z.object({
        response: z.object({
            nodes: z.array(
                z.object({
                    nodeUuid: z.uuid(),
                    nodeName: z.string(),
                    ok: z.boolean(),
                    error: z.string().nullable(),
                    roomId: z.string().nullable(),
                    keys: z.number().int(),
                }),
            ),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetOlcrtcUsersCommand {
    export const url = REST_API.OLCRTC.USERS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.USERS,
        'get',
        'List users with olcRTC keys',
        { scope: 'read', kind: 'read' },
    );

    export const RequestQuerySchema = z.object({
        start: z.coerce.number().int().min(0).default(0),
        size: z.coerce.number().int().min(1).max(1000).default(50),
        search: z.string().max(128).optional(),
    });
    export type RequestQuery = z.infer<typeof RequestQuerySchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            total: z.number().int(),
            users: z.array(OlcrtcUserSchema),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GenerateOlcrtcKeysCommand {
    export const url = REST_API.OLCRTC.GENERATE_KEYS;
    export const TSQ_url = url;

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.GENERATE_KEYS,
        'post',
        'Create missing olcRTC keys for every user (optionally rotate all)',
        { scope: 'update', kind: 'write' },
    );

    export const RequestSchema = z.object({
        rotateAll: z.boolean().optional(),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({
        response: z.object({ created: z.number().int(), rotated: z.number().int() }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace UpdateOlcrtcUserCommand {
    export const url = REST_API.OLCRTC.UPDATE_USER;
    export const TSQ_url = url(':userId');

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.UPDATE_USER(':userId'),
        'patch',
        'Enable/disable or rotate a user olcRTC key',
        { scope: 'update', kind: 'write' },
    );

    export const RequestParamSchema = z.object({ userId: z.string().regex(/^\d+$/) });
    export type RequestParam = z.infer<typeof RequestParamSchema>;
    export const RequestSchema = z.object({
        enabled: z.boolean().optional(),
        rotateKey: z.boolean().optional(),
    });
    export type Request = z.infer<typeof RequestSchema>;
    export const RequestBodySchema = RequestSchema;

    export const ResponseSchema = z.object({ response: OlcrtcUserSchema });
    export type Response = z.infer<typeof ResponseSchema>;
}

export namespace GetOlcrtcUserLinksCommand {
    export const url = REST_API.OLCRTC.USER_LINKS;
    export const TSQ_url = url(':userId');

    export const endpointDetails = getEndpointDetails(
        OLCRTC_ROUTES.USER_LINKS(':userId'),
        'get',
        'olcrtc:// URIs for a user (one per visible olcRTC host or server)',
        { scope: 'read', kind: 'read' },
    );

    export const RequestParamSchema = z.object({ userId: z.string().regex(/^\d+$/) });
    export type RequestParam = z.infer<typeof RequestParamSchema>;

    export const ResponseSchema = z.object({
        response: z.object({
            user: OlcrtcUserSchema,
            links: z.array(OlcrtcUserLinkSchema),
            subscription: z.string(),
        }),
    });
    export type Response = z.infer<typeof ResponseSchema>;
}
