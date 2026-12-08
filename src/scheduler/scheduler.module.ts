import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';

import { PrometheusReporterModule } from '@integration-modules/prometheus-reporter/prometheus-reporter.module';

import { AnytlsModule } from '@modules/anytls/anytls.module';
import { AwgModule } from '@modules/awg/awg.module';
import { MieruModule } from '@modules/mieru/mieru.module';
import { NaiveModule } from '@modules/naive/naive.module';
import { OlcrtcModule } from '@modules/olcrtc/olcrtc.module';
import { QwdttModule } from '@modules/qwdtt/qwdtt.module';
import { SidecarTrafficModule } from '@modules/sidecar-traffic/sidecar-traffic.module';

import { ENQUEUE_SERVICES } from './enqueue';
import { EVENT_LISTENERS } from './events';
import { METRIC_PROVIDERS } from './metrics-providers';
import { JOBS_SERVICES } from './tasks';
import { NodeMetricsSubscriber } from './tasks/export-metrics/node-metrics.subscriber';

@Module({
    imports: [
        CqrsModule,
        PrometheusReporterModule,
        QwdttModule,
        AwgModule,
        OlcrtcModule,
        AnytlsModule,
        MieruModule,
        NaiveModule,
        SidecarTrafficModule,
    ],
    controllers: [],
    providers: [
        ...ENQUEUE_SERVICES,
        ...JOBS_SERVICES,
        ...METRIC_PROVIDERS,
        ...EVENT_LISTENERS,
        NodeMetricsSubscriber,
    ],
})
export class SchedulerModule {}
