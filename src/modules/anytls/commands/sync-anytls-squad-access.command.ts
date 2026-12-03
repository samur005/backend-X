import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { AnytlsService } from '../anytls.service';

export class SyncAnytlsSquadAccessCommand extends Command<void> {
    constructor() {
        super();
    }
}

@CommandHandler(SyncAnytlsSquadAccessCommand)
export class SyncAnytlsSquadAccessHandler implements ICommandHandler<SyncAnytlsSquadAccessCommand> {
    private readonly logger = new Logger(SyncAnytlsSquadAccessHandler.name);

    constructor(private readonly anytlsService: AnytlsService) {}

    async execute(): Promise<void> {
        try {
            await this.anytlsService.syncAccessFromSquads();
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
