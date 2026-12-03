import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { AxiosModule } from '@common/axios';

import { COMMANDS } from './commands';
import { NaiveController } from './naive.controller';
import { NaiveRepository } from './naive.repository';
import { NaiveService } from './naive.service';
import { QUERIES } from './queries';

@Module({
    imports: [CqrsModule, AxiosModule],
    controllers: [NaiveController],
    providers: [NaiveService, NaiveRepository, ...COMMANDS, ...QUERIES],
    exports: [NaiveService],
})
export class NaiveModule {}
