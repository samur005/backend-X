export const OLCRTC_CONTROLLER = 'olcrtc' as const;

export const OLCRTC_ROUTES = {
    GET: '', // get
    UPDATE: '', // patch
    SERVERS: 'servers', // get
    CREATE_SERVER: 'servers', // post
    UPDATE_SERVER: (uuid: string) => `servers/${uuid}`, // patch
    DELETE_SERVER: (uuid: string) => `servers/${uuid}`, // delete
    GENERATE_ROOM: (uuid: string) => `servers/${uuid}/generate-room`, // post
    SERVER_STATUS: (uuid: string) => `servers/${uuid}/status`, // get
    SYNC: 'sync', // post
    USERS: 'users', // get
    GENERATE_KEYS: 'users/generate-keys', // post
    UPDATE_USER: (userId: number | string) => `users/${userId}`, // patch
    USER_LINKS: (userId: number | string) => `users/${userId}/links`, // get
} as const;
