export const SUBSCRIPTION_CONTROLLER = 'sub' as const;

export const SUBSCRIPTION_ROUTES = {
    GET: '',
    GET_INFO: (shortUuid: string) => `${shortUuid}/info`,
    GET_QWDTT: (shortUuid: string) => `${shortUuid}/qwdtt`,
    GET_AWG: (shortUuid: string) => `${shortUuid}/awg`,
    GET_AWG_CONF: (shortUuid: string, hostUuid: string) => `${shortUuid}/awg/${hostUuid}/conf`,
    GET_OLCRTC: (shortUuid: string) => `${shortUuid}/olcrtc`,
    GET_ANYTLS: (shortUuid: string) => `${shortUuid}/anytls`,
    GET_MIERU: (shortUuid: string) => `${shortUuid}/mieru`,
    GET_NAIVE: (shortUuid: string) => `${shortUuid}/naive`,
    GET_TRUSTTUNNEL: (shortUuid: string) => `${shortUuid}/trusttunnel`,
} as const;
