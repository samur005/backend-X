import { Global, Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { ManagedLifecycleRepository } from './managed-lifecycle-repository';
import { ManagedIpcCommissioning } from './managed-ipc-commissioning';
import { ManagedDiagnosticCommissioning } from './managed-diagnostic-commissioning';
import { AxiosService } from './axios.service';
import { ManagedRouteRepository } from './managed-route-repository';
import { ManagedBrokerProvider } from './managed-broker-provider';

@Global()
@Module({
    imports: [CqrsModule],
    providers: [AxiosService,ManagedRouteRepository,ManagedBrokerProvider,ManagedLifecycleRepository,ManagedIpcCommissioning,ManagedDiagnosticCommissioning],
    exports: [AxiosService,ManagedIpcCommissioning,ManagedDiagnosticCommissioning],
})
export class AxiosModule {}
