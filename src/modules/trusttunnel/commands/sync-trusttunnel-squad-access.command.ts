import { Logger } from '@nestjs/common';
import { Command, CommandHandler, ICommandHandler } from '@nestjs/cqrs';

import { TrustTunnelService } from '../trusttunnel.service';

export class SyncTrustTunnelSquadAccessCommand extends Command<void> {
    constructor() {
        super();
    }
}

@CommandHandler(SyncTrustTunnelSquadAccessCommand)
export class SyncTrustTunnelSquadAccessHandler implements ICommandHandler<SyncTrustTunnelSquadAccessCommand> {
    private readonly logger = new Logger(SyncTrustTunnelSquadAccessHandler.name);

    constructor(private readonly trusttunnelService: TrustTunnelService) {}

    async execute(): Promise<void> {
        try {
            await this.trusttunnelService.syncAccessFromSquads();
        } catch (error) {
            this.logger.error(error);
            throw error;
        }
    }
}
