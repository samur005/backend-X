import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { AxiosModule } from '@common/axios';

import { COMMANDS } from './commands';
import { OlcrtcController } from './olcrtc.controller';
import { OlcrtcRepository } from './olcrtc.repository';
import { OlcrtcService } from './olcrtc.service';
import { QUERIES } from './queries';

@Module({
    imports: [CqrsModule, AxiosModule],
    controllers: [OlcrtcController],
    providers: [OlcrtcService, OlcrtcRepository, ...COMMANDS, ...QUERIES],
    exports: [OlcrtcService],
})
export class OlcrtcModule {}
