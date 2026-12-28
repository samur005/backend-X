import { SocksProxyAgent } from 'socks-proxy-agent';

import { IMtlsOptions } from './axios.interfaces';
import { createManagedIdentityCheck } from './managed-node-identity';

type SocksConnectOpts = Parameters<SocksProxyAgent['connect']>[1];

export class MtlsSocksProxyAgent extends SocksProxyAgent {
    constructor(
        uri: string,
        private readonly mtls: IMtlsOptions,
        private readonly sni: string | undefined,
        private readonly managedPin: string | null = null,
    ) {
        super(uri, { keepAlive: managedPin === null });
    }

    async connect(
        req: Parameters<SocksProxyAgent['connect']>[0],
        opts: SocksConnectOpts,
    ): ReturnType<SocksProxyAgent['connect']> {
        return super.connect(req, {
            ...opts,
            ...this.mtls,
            checkServerIdentity: this.managedPin === null ? () => undefined : createManagedIdentityCheck(this.managedPin),
            minVersion: 'TLSv1.3',
            rejectUnauthorized: true,
            servername: this.sni,
        } as SocksConnectOpts);
    }
}
