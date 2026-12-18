import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { OlcrtcService } from '../olcrtc.service';

/** Users were created or changed: give new users keys, push nodes in the background. */
export class SyncOlcrtcUsersCommand extends Command<void> {
    constructor(public readonly requireNodeSuccess = false) {
        super();
    }
}

@CommandHandler(SyncOlcrtcUsersCommand)
export class SyncOlcrtcUsersHandler implements ICommandHandler<SyncOlcrtcUsersCommand> {
    private readonly logger = new Logger(SyncOlcrtcUsersHandler.name);

    constructor(private readonly olcrtcService: OlcrtcService) {}

    async execute(command: SyncOlcrtcUsersCommand): Promise<void> {
        try {
            await this.olcrtcService.onUsersChanged(command.requireNodeSuccess);
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
