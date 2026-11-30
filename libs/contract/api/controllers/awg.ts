export const AWG_CONTROLLER = 'awg' as const;

export const AWG_ROUTES = {
    GET: '', // get
    UPDATE: '', // patch
    INSTANCES: 'instances', // get
    UPSERT_INSTANCE: 'instances', // put
    DELETE_INSTANCE: (nodeUuid: string) => `instances/${nodeUuid}`, // delete
    GENERATE_OBFUSCATION: 'obfuscation/generate', // post
    USERS: 'users', // get
    UPSERT_USER: 'users', // put
    DELETE_USER: (userId: number | string) => `users/${userId}`, // delete
    USER_LINK: (userId: number | string) => `users/${userId}/link`, // get
    RESTART: 'restart', // post
    SUBSCRIPTION: 'subscription', // get (admin preview)
    NODE_STATUS: 'nodes/status', // get
} as const;
