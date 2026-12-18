export const ACCESS_PROTOCOLS = ['qwdtt', 'awg', 'anytls', 'mieru', 'naive', 'olcrtc'] as const;
export type AccessProtocol = (typeof ACCESS_PROTOCOLS)[number];
