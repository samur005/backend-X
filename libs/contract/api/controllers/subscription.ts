export const SUBSCRIPTION_CONTROLLER = 'sub' as const;

export const SUBSCRIPTION_ROUTES = {
    GET: '',
    GET_INFO: (shortUuid: string) => `${shortUuid}/info`,
    GET_QWDTT: (shortUuid: string) => `${shortUuid}/qwdtt`,
    GET_AWG: (shortUuid: string) => `${shortUuid}/awg`,
    GET_AWG_CONF: (shortUuid: string, hostUuid: string) => `${shortUuid}/awg/${hostUuid}/conf`,
} as const;
