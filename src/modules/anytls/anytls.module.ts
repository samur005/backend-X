import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { AxiosModule } from '@common/axios';

import { AnytlsController } from './anytls.controller';
import { AnytlsRepository } from './anytls.repository';
import { AnytlsService } from './anytls.service';
import { COMMANDS } from './commands';
import { QUERIES } from './queries';

@Module({
    imports: [CqrsModule, AxiosModule],
    controllers: [AnytlsController],
    providers: [AnytlsService, AnytlsRepository, ...COMMANDS, ...QUERIES],
    exports: [AnytlsService],
})
export class AnytlsModule {}
