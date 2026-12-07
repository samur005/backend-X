/**
 * AnyTLS / naive / mieru traffic accounting against an in-memory repository
 * and a fake node client. Combined Remnawave X work is AGPL-3.0-only.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
    planSidecarTraffic,
    sidecarCounterDelta,
    sidecarPayloadFingerprint,
} from './sidecar-traffic';
import { SidecarTrafficService } from './sidecar-traffic.service';

type Row = Record<string, any>;

describe('sidecarCounterDelta', () => {
    it('counts nothing on first sighting', () => {
        assert.deepEqual(sidecarCounterDelta(undefined, { up: 10n, down: 20n }), {
            up: 0n,
            down: 0n,
            total: 0n,
        });
        assert.equal(
            sidecarCounterDelta(
                { userId: 1n, lastUpBytes: null, lastDownBytes: null },
                { up: 10n, down: 20n },
            ).total,
            0n,
        );
    });

    it('charges the difference and counts from zero after a node restart', () => {
        const prev = { userId: 1n, lastUpBytes: 100n, lastDownBytes: 200n };
        assert.deepEqual(sidecarCounterDelta(prev, { up: 150n, down: 260n }), {
            up: 50n,
            down: 60n,
            total: 110n,
        });
        assert.deepEqual(sidecarCounterDelta(prev, { up: 5n, down: 7n }), {
            up: 5n,
            down: 7n,
            total: 12n,
        });
    });
});

describe('planSidecarTraffic', () => {
    it('maps names to users, ignores unknown names and duplicates', () => {
        const plan = planSidecarTraffic({
            entries: [
                { name: 'alice', upBytes: 150, downBytes: 260 },
                { name: 'ghost', upBytes: 999, downBytes: 999 },
                { name: 'bob', upBytes: 1, downBytes: 2 },
                { name: 'alice2', upBytes: 9, downBytes: 9 },
            ],
            userIdByName: new Map([
                ['alice', 1n],
                ['bob', 2n],
                ['alice2', 1n],
            ]),
            baselines: [{ userId: 1n, lastUpBytes: 100n, lastDownBytes: 200n }],
        });
        assert.deepEqual(
            plan.map((item) => [item.userId, item.total, item.curUp, item.curDown]),
            [
                [1n, 110n, 150n, 260n],
                [2n, 0n, 1n, 2n],
            ],
        );
    });

    it('skips unchanged counters', () => {
        const plan = planSidecarTraffic({
            entries: [{ name: 'alice', upBytes: 100, downBytes: 200 }],
            userIdByName: new Map([['alice', 1n]]),
            baselines: [{ userId: 1n, lastUpBytes: 100n, lastDownBytes: 200n }],
        });
        assert.deepEqual(plan, []);
    });

    it('fingerprints payloads stably', () => {
        assert.equal(
            sidecarPayloadFingerprint({ enabled: true, users: [1] }),
            sidecarPayloadFingerprint({ enabled: true, users: [1] }),
        );
        assert.notEqual(
            sidecarPayloadFingerprint({ enabled: true, users: [1] }),
            sidecarPayloadFingerprint({ enabled: true, users: [] }),
        );
    });
});

class FakeRepo {
    enabled = { anytls: true, naive: true, mieru: true };
    nodes: Row[] = [
        {
            id: 1n,
            uuid: 'n1',
            name: 'NL',
            address: '203.0.113.10',
            port: 2222,
            proxyUrl: null,
            isDisabled: false,
        },
        {
            id: 2n,
            uuid: 'n2',
            name: 'DE',
            address: '203.0.113.20',
            port: 2222,
            proxyUrl: null,
            isDisabled: true,
        },
    ];
    names: Record<string, Record<string, bigint>> = {
        anytls: { alice: 1n, bob: 2n },
        naive: { alice: 1n },
        mieru: { carol: 3n },
    };
    baselines: Row[] = [];
    used = new Map<string, bigint>();
    history = new Map<string, bigint>();

    async enabledProtocols() {
        return { ...this.enabled };
    }
    async listSingboxNodes() {
        return this.nodes;
    }
    async listMieruNodes() {
        return this.nodes;
    }
    async userIdsByName(protocol: string, names: string[]) {
        const map = new Map<string, bigint>();
        for (const name of names) {
            const id = this.names[protocol]?.[name];
            if (id !== undefined) {
                map.set(name, id);
            }
        }
        return map;
    }
    async listBaselines(protocol: string, nodeId: bigint) {
        return this.baselines
            .filter((row) => row.protocol === protocol && row.nodeId === nodeId)
            .map((row) => ({
                userId: row.userId,
                lastUpBytes: row.lastUpBytes,
                lastDownBytes: row.lastDownBytes,
            }));
    }
    async setBaseline(data: Row) {
        const row = this.baselines.find(
            (item) =>
                item.protocol === data.protocol &&
                item.userId === data.userId &&
                item.nodeId === data.nodeId,
        );
        if (row) {
            row.lastUpBytes = data.lastUpBytes;
            row.lastDownBytes = data.lastDownBytes;
            row.reportedUp += data.addUp;
            row.reportedDown += data.addDown;
            return;
        }
        this.baselines.push({
            protocol: data.protocol,
            userId: data.userId,
            nodeId: data.nodeId,
            lastUpBytes: data.lastUpBytes,
            lastDownBytes: data.lastDownBytes,
            reportedUp: data.addUp,
            reportedDown: data.addDown,
        });
    }
    async addUserTraffic(userId: bigint, delta: bigint) {
        this.used.set(userId.toString(), (this.used.get(userId.toString()) ?? 0n) + delta);
    }
    async addNodeUserUsage(nodeId: bigint, userId: bigint, delta: bigint) {
        const key = `${nodeId}:${userId}`;
        this.history.set(key, (this.history.get(key) ?? 0n) + delta);
    }
}

class FakeAxios {
    singbox: Row = { statsSupported: true, users: [] };
    mieru: Row = { users: [] };
    calls: string[] = [];
    fail = false;

    async getSingboxTraffic(opts: Row) {
        this.calls.push(`singbox ${opts.address}`);
        return this.fail
            ? { isOk: false, message: 'down' }
            : { isOk: true, response: structuredClone(this.singbox) };
    }
    async getMieruTraffic(opts: Row) {
        this.calls.push(`mieru ${opts.address}`);
        return this.fail
            ? { isOk: false, message: 'down' }
            : { isOk: true, response: structuredClone(this.mieru) };
    }
}

describe('SidecarTrafficService.collectTraffic', () => {
    let repo: FakeRepo;
    let axios: FakeAxios;
    let service: SidecarTrafficService;

    beforeEach(() => {
        repo = new FakeRepo();
        axios = new FakeAxios();
        service = new SidecarTrafficService(repo as any, axios as any);
    });

    it('charges AnyTLS, naive and mieru deltas per node, starting from a baseline', async () => {
        axios.singbox.users = [
            { protocol: 'anytls', name: 'alice', upBytes: 100, downBytes: 1000 },
            { protocol: 'naive', name: 'alice', upBytes: 10, downBytes: 20 },
            { protocol: 'anytls', name: 'bob', upBytes: 5, downBytes: 5 },
            { protocol: 'anytls', name: 'stranger', upBytes: 5, downBytes: 5 },
        ];
        axios.mieru.users = [{ name: 'carol', upBytes: 7, downBytes: 70 }];
        await service.collectTraffic();
        // First sighting: baselines only, nothing charged; disabled node skipped.
        assert.equal(repo.used.size, 0);
        assert.equal(repo.baselines.length, 4);
        assert.deepEqual(axios.calls, ['singbox 203.0.113.10', 'mieru 203.0.113.10']);

        axios.singbox.users = [
            { protocol: 'anytls', name: 'alice', upBytes: 300, downBytes: 3000 },
            { protocol: 'naive', name: 'alice', upBytes: 15, downBytes: 25 },
            { protocol: 'anytls', name: 'bob', upBytes: 5, downBytes: 5 },
        ];
        axios.mieru.users = [{ name: 'carol', upBytes: 8, downBytes: 80 }];
        await service.collectTraffic();
        assert.equal(repo.used.get('1'), 200n + 2000n + 5n + 5n);
        assert.equal(repo.used.get('2'), undefined);
        assert.equal(repo.used.get('3'), 11n);
        assert.equal(repo.history.get('1:1'), 2210n);
        assert.equal(repo.history.get('1:3'), 11n);
    });

    it('counts from zero after a node restart', async () => {
        axios.singbox.users = [{ protocol: 'anytls', name: 'alice', upBytes: 500, downBytes: 500 }];
        await service.collectTraffic();
        axios.singbox.users = [{ protocol: 'anytls', name: 'alice', upBytes: 30, downBytes: 40 }];
        await service.collectTraffic();
        assert.equal(repo.used.get('1'), 70n);
    });

    it('skips disabled protocols, unreachable nodes and nodes without stats', async () => {
        repo.enabled = { anytls: false, naive: true, mieru: false };
        axios.singbox.users = [
            { protocol: 'anytls', name: 'alice', upBytes: 1, downBytes: 1 },
            { protocol: 'naive', name: 'alice', upBytes: 1, downBytes: 1 },
        ];
        await service.collectTraffic();
        assert.deepEqual(
            repo.baselines.map((row) => row.protocol),
            ['naive'],
        );
        assert.deepEqual(axios.calls, ['singbox 203.0.113.10']);

        axios.singbox = { statsSupported: false, users: [] };
        await service.collectTraffic();
        axios.fail = true;
        await service.collectTraffic();
        assert.equal(repo.used.size, 0);

        repo.enabled = { anytls: false, naive: false, mieru: false };
        axios.calls = [];
        await service.collectTraffic();
        assert.deepEqual(axios.calls, []);
    });
});
