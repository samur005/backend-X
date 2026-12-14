import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { AxiosModule } from '@common/axios';

import { AwgController } from './awg.controller';
import { AwgRepository } from './awg.repository';
import { AwgService } from './awg.service';
import { COMMANDS } from './commands';
import { QUERIES } from './queries';

@Module({
    imports: [CqrsModule, AxiosModule],
    controllers: [AwgController],
    providers: [AwgService, AwgRepository, ...COMMANDS, ...QUERIES],
    exports: [AwgService],
})
export class AwgModule {}
