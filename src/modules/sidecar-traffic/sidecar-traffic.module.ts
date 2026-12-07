import { Module } from '@nestjs/common';

import { AxiosModule } from '@common/axios';

import { SidecarTrafficRepository } from './sidecar-traffic.repository';
import { SidecarTrafficService } from './sidecar-traffic.service';

/** AnyTLS / naive / mieru per-user traffic accounting (Remnawave X, AGPL-3.0-only). */
@Module({
    imports: [AxiosModule],
    providers: [SidecarTrafficService, SidecarTrafficRepository],
    exports: [SidecarTrafficService],
})
export class SidecarTrafficModule {}
