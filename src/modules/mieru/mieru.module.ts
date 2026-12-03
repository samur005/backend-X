import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { AxiosModule } from '@common/axios';

import { COMMANDS } from './commands';
import { MieruController } from './mieru.controller';
import { MieruRepository } from './mieru.repository';
import { MieruService } from './mieru.service';
import { QUERIES } from './queries';

@Module({
    imports: [CqrsModule, AxiosModule],
    controllers: [MieruController],
    providers: [MieruService, MieruRepository, ...COMMANDS, ...QUERIES],
    exports: [MieruService],
})
export class MieruModule {}
