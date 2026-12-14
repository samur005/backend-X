import { equal, deepEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';

import {
    averageCpuSpeedMHz,
    getPanelHostStats,
    parseOsName,
    parseRam,
    parseSwap,
} from './panel-host-stats';

test('procfs values are converted from KiB to bytes', () => {
    deepEqual(parseSwap('SwapTotal: 2097152 kB\nSwapFree: 1048576 kB\n'), {
        total: 2147483648,
        free: 1073741824,
    });
});

test('zero swap is valid but missing, inconsistent and malformed counters are unknown', () => {
    deepEqual(parseSwap('SwapTotal: 0 kB\nSwapFree: 0 kB\n'), { total: 0, free: 0 });
    equal(parseSwap('SwapTotal: 0 kB\n'), null);
    equal(parseSwap('SwapTotal: 0 kB\nSwapFree: 1 kB\n'), null);
    equal(parseSwap('SwapTotal: -2 kB\nSwapFree: 0 kB\n'), null);
});

test('reads only the display name from os-release, never evaluates its contents', () => {
    equal(parseOsName('NAME=Ubuntu\nPRETTY_NAME="Ubuntu 26.04"\n'), 'Ubuntu 26.04');
    equal(parseOsName('NAME=Ubuntu\n'), undefined);
});

test('live snapshots coalesce and provide process-visible storage, not node statistics', async () => {
    const request = getPanelHostStats();
    equal(getPanelHostStats(), request);
    const snapshot = await request;
    ok(snapshot.os);
    ok(snapshot.disk && snapshot.disk.total >= snapshot.disk.used);
});

test('RAM excludes reclaimable cache by using MemAvailable, not MemFree', () => {
    deepEqual(parseRam('MemTotal: 4000 kB\nMemFree: 500 kB\nMemAvailable: 1000 kB\n'), {
        total: 4096000,
        used: 3072000,
    });
    equal(parseRam('MemTotal: 4000 kB\nMemFree: 500 kB\n'), null);
});

test('CPU speed averages valid measurements and hides missing or invalid readings', () => {
    equal(averageCpuSpeedMHz([{ speed: 2400 }, { speed: 2801 }, { speed: 0 }]), 2601);
    equal(
        averageCpuSpeedMHz([{ speed: 0 }, { speed: -1 }, { speed: Infinity }, { speed: NaN }]),
        undefined,
    );
    equal(averageCpuSpeedMHz([]), undefined);
});
