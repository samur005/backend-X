import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { MieruService } from '../mieru.service';

export class SyncMieruSquadAccessCommand extends Command<void> {
    constructor(public readonly requireNodeSuccess = false) {
        super();
    }
}

@CommandHandler(SyncMieruSquadAccessCommand)
export class SyncMieruSquadAccessHandler implements ICommandHandler<SyncMieruSquadAccessCommand> {
    private readonly logger = new Logger(SyncMieruSquadAccessHandler.name);

    constructor(private readonly mieruService: MieruService) {}

    async execute(command: SyncMieruSquadAccessCommand): Promise<void> {
        try {
            await this.mieruService.syncAccessFromSquads(command.requireNodeSuccess);
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
