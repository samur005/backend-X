import { Module } from '@nestjs/common';

import { MaintenanceController } from './maintenance.controller';
import { MaintenanceTransport } from './maintenance.transport';

@Module({
    controllers: [MaintenanceController],
    providers: [{ provide: MaintenanceTransport, useFactory: () => new MaintenanceTransport() }],
})
export class MaintenanceModule {}
