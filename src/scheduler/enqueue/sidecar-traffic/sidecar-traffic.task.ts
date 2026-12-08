import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { AnytlsService } from '@modules/anytls/anytls.service';
import { MieruService } from '@modules/mieru/mieru.service';
import { NaiveService } from '@modules/naive/naive.service';
import { SidecarTrafficService } from '@modules/sidecar-traffic/sidecar-traffic.service';

import { JOBS_INTERVALS } from '../../intervals';

/**
 * Mirrors OlcrtcTask for AnyTLS, naive (one sing-box sidecar) and mieru
 * (mita): once a minute push payloads that changed (a user went LIMITED /
 * EXPIRED or back to ACTIVE) and charge per-user traffic.
 * Combined Remnawave X work is AGPL-3.0-only.
 */
@Injectable()
export class SidecarTrafficTask {
    private static readonly CRON_NAME = 'sidecarTrafficMaintenance';
    private readonly logger = new Logger(SidecarTrafficTask.name);

    constructor(
        private readonly anytlsService: AnytlsService,
        private readonly mieruService: MieruService,
        private readonly naiveService: NaiveService,
        private readonly sidecarTrafficService: SidecarTrafficService,
    ) {}

    @Cron(JOBS_INTERVALS.SIDECAR_TRAFFIC_MAINTENANCE, {
        name: SidecarTrafficTask.CRON_NAME,
        waitForCompletion: true,
    })
    async handleCron() {
        try {
            await this.sidecarTrafficService.collectTraffic();
        } catch (error) {
            this.logger.warn(`sidecar traffic: ${error}`);
        }
        try {
            await this.anytlsService.syncChangedNodes();
        } catch (error) {
            this.logger.warn(`sing-box sync: ${error}`);
        }
        try {
            await this.anytlsService.refreshAutoCertDomains();
        } catch (error) {
            this.logger.warn(`anytls auto certificate domain: ${error}`);
        }
        try {
            await this.naiveService.refreshAutoCertDomains();
        } catch (error) {
            this.logger.warn(`naive auto certificate domain: ${error}`);
        }
        try {
            await this.mieruService.syncChangedNodes();
        } catch (error) {
            this.logger.warn(`mieru sync: ${error}`);
        }
    }
}
