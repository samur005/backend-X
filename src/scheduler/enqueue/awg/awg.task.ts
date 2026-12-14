import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { AwgService } from '@modules/awg/awg.service';

import { JOBS_INTERVALS } from '../../intervals';

/**
 * Mirrors QwdttTask: once a minute push AWG payloads that changed (a user
 * expired, hit a limit, was disabled or deleted) and charge AWG traffic.
 */
@Injectable()
export class AwgTask {
    private static readonly CRON_NAME = 'awgMaintenance';
    private readonly logger = new Logger(AwgTask.name);

    constructor(private readonly awgService: AwgService) {}

    @Cron(JOBS_INTERVALS.AWG_MAINTENANCE, {
        name: AwgTask.CRON_NAME,
        waitForCompletion: true,
    })
    async handleCron() {
        try {
            await this.awgService.syncChangedNodes();
            await this.awgService.collectTraffic();
        } catch (error) {
            this.logger.warn(`awg maintenance: ${error}`);
        }
    }
}
