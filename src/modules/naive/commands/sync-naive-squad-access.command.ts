import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { NaiveService } from '../naive.service';

export class SyncNaiveSquadAccessCommand extends Command<void> {
    constructor() {
        super();
    }
}

@CommandHandler(SyncNaiveSquadAccessCommand)
export class SyncNaiveSquadAccessHandler implements ICommandHandler<SyncNaiveSquadAccessCommand> {
    private readonly logger = new Logger(SyncNaiveSquadAccessHandler.name);

    constructor(private readonly naiveService: NaiveService) {}

    async execute(): Promise<void> {
        try {
            await this.naiveService.syncAccessFromSquads();
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
