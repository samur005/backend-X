import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { AwgService } from '../awg.service';

export class SyncAwgSquadAccessCommand extends Command<void> {
    constructor(public readonly requireNodeSuccess = false) {
        super();
    }
}

@CommandHandler(SyncAwgSquadAccessCommand)
export class SyncAwgSquadAccessHandler implements ICommandHandler<SyncAwgSquadAccessCommand> {
    private readonly logger = new Logger(SyncAwgSquadAccessHandler.name);

    constructor(private readonly awgService: AwgService) {}

    async execute(command: SyncAwgSquadAccessCommand): Promise<void> {
        try {
            await this.awgService.syncAccessFromSquads(command.requireNodeSuccess);
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
