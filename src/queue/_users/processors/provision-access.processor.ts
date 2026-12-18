import { Job } from 'bullmq';

import { Processor, WorkerHost } from '@nestjs/bullmq';
import { CommandBus } from '@nestjs/cqrs';

import { SyncAnytlsSquadAccessCommand } from '@modules/anytls/commands/sync-anytls-squad-access.command';
import { SyncAwgSquadAccessCommand } from '@modules/awg/commands/sync-awg-squad-access.command';
import { SyncMieruSquadAccessCommand } from '@modules/mieru/commands/sync-mieru-squad-access.command';
import { SyncNaiveSquadAccessCommand } from '@modules/naive/commands/sync-naive-squad-access.command';
import { SyncOlcrtcUsersCommand } from '@modules/olcrtc/commands/sync-olcrtc-users.command';
import { SyncQwdttSquadAccessCommand } from '@modules/qwdtt/commands/sync-qwdtt-squad-access.command';

import { QUEUES_NAMES } from '@queue/queue.enum';

import { AccessProtocol } from '../constants/access-protocols.constant';
import { USERS_JOB_NAMES } from '../constants/users-job-name.constant';

@Processor(QUEUES_NAMES.USERS.PROVISION_ACCESS, { concurrency: 1 })
export class ProvisionAccessQueueProcessor extends WorkerHost {
    constructor(private readonly commandBus: CommandBus) {
        super();
    }

    async process(job: Job<{ protocol: AccessProtocol }>): Promise<void> {
        if (job.name !== USERS_JOB_NAMES.PROVISION_ACCESS) {
            throw new Error('Unknown protocol access job');
        }
        switch (job.data.protocol) {
            case 'qwdtt':
                return this.commandBus.execute(new SyncQwdttSquadAccessCommand(true));
            case 'awg':
                return this.commandBus.execute(new SyncAwgSquadAccessCommand(true));
            case 'anytls':
                return this.commandBus.execute(new SyncAnytlsSquadAccessCommand(true));
            case 'mieru':
                return this.commandBus.execute(new SyncMieruSquadAccessCommand(true));
            case 'naive':
                return this.commandBus.execute(new SyncNaiveSquadAccessCommand(true));
            case 'olcrtc':
                return this.commandBus.execute(new SyncOlcrtcUsersCommand(true));
            default:
                throw new Error('Unknown access protocol');
        }
    }
}
