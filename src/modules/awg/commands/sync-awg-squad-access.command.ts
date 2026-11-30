import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { AwgService } from '../awg.service';

export class SyncAwgSquadAccessCommand extends Command<void> {
    constructor() {
        super();
    }
}

@CommandHandler(SyncAwgSquadAccessCommand)
export class SyncAwgSquadAccessHandler implements ICommandHandler<SyncAwgSquadAccessCommand> {
    private readonly logger = new Logger(SyncAwgSquadAccessHandler.name);

    constructor(private readonly awgService: AwgService) {}

    async execute(): Promise<void> {
        try {
            await this.awgService.syncAccessFromSquads();
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
