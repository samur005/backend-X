import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { OlcrtcService } from '@modules/olcrtc/olcrtc.service';

import { JOBS_INTERVALS } from '../../intervals';

/**
 * Mirrors AwgTask: once a minute give new users keys, push olcRTC payloads that
 * changed (user expired, key rotated, room saved) and charge olcRTC traffic.
 */
@Injectable()
export class OlcrtcTask {
    private static readonly CRON_NAME = 'olcrtcMaintenance';
    private readonly logger = new Logger(OlcrtcTask.name);

    constructor(private readonly olcrtcService: OlcrtcService) {}

    @Cron(JOBS_INTERVALS.OLCRTC_MAINTENANCE, {
        name: OlcrtcTask.CRON_NAME,
        waitForCompletion: true,
    })
    async handleCron() {
        try {
            await this.olcrtcService.syncChangedNodes();
            await this.olcrtcService.collectTraffic();
        } catch (error) {
            this.logger.warn(`olcrtc maintenance: ${error}`);
        }
    }
}
