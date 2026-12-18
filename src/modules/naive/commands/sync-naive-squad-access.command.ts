import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { NaiveService } from '../naive.service';

export class SyncNaiveSquadAccessCommand extends Command<void> {
    constructor(public readonly requireNodeSuccess = false) {
        super();
    }
}

@CommandHandler(SyncNaiveSquadAccessCommand)
export class SyncNaiveSquadAccessHandler implements ICommandHandler<SyncNaiveSquadAccessCommand> {
    private readonly logger = new Logger(SyncNaiveSquadAccessHandler.name);

    constructor(private readonly naiveService: NaiveService) {}

    async execute(command: SyncNaiveSquadAccessCommand): Promise<void> {
        try {
            await this.naiveService.syncAccessFromSquads(command.requireNodeSuccess);
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
