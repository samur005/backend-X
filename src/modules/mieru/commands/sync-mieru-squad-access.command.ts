import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { MieruService } from '../mieru.service';

export class SyncMieruSquadAccessCommand extends Command<void> {
    constructor() {
        super();
    }
}

@CommandHandler(SyncMieruSquadAccessCommand)
export class SyncMieruSquadAccessHandler implements ICommandHandler<SyncMieruSquadAccessCommand> {
    private readonly logger = new Logger(SyncMieruSquadAccessHandler.name);

    constructor(private readonly mieruService: MieruService) {}

    async execute(): Promise<void> {
        try {
            await this.mieruService.syncAccessFromSquads();
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
