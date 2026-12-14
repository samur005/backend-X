/**
 * OlcrtcService against an in-memory repository and a fake node client:
 * key provisioning, server create/update, generated rooms, the transient VK
 * organizer token, subscription output and per-node traffic.
 * Combined Remnawave X work is AGPL-3.0-only.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, it } from 'node:test';

import { parseOlcrtcUri } from './olcrtc-links';
import { OlcrtcService } from './olcrtc.service';

type Row = Record<string, any>;

const NODE_UUID = '11111111-1111-4111-8111-111111111111';
const NODE2_UUID = '22222222-2222-4222-8222-222222222222';
const HOST_UUID = '33333333-3333-4333-8333-333333333333';
const VK_TOKEN = 'vk1.a.SECRET-ORGANIZER-TOKEN';

class FakeRepo {
    settings: Row = {
        id: 1,
        enabled: false,
        remark: 'olcRTC',
        defaultProvider: 'jitsi',
        defaultTransport: '',
        autoGenerateRooms: true,
        defaultJitsiInstance: 'meet.example.org',
        dns: '8.8.8.8:53',
        maxSessionDuration: '',
    };
    nodes: Row[] = [
        {
            id: 1n,
            uuid: NODE_UUID,
            name: 'NL',
            address: '203.0.113.10',
            port: 2222,
            proxyUrl: null,
            isDisabled: false,
        },
        {
            id: 2n,
            uuid: NODE2_UUID,
            name: 'DE',
            address: '203.0.113.20',
            port: 2222,
            proxyUrl: null,
            isDisabled: false,
        },
    ];
    users: Row[] = [
        {
            id: 1n,
            username: 'alice',
            shortUuid: 'aliceSub',
            status: 'ACTIVE',
            trafficLimitBytes: 0n,
        },
        { id: 2n, username: 'bob', shortUuid: 'bobSub', status: 'ACTIVE', trafficLimitBytes: 0n },
        {
            id: 3n,
            username: 'carol',
            shortUuid: 'carolSub',
            status: 'EXPIRED',
            trafficLimitBytes: 0n,
        },
    ];
    servers: Row[] = [];
    peers: Row[] = [];
    hosts: Row[] = [];
    nodeTraffic: Row[] = [];
    userTraffic = new Map<string, bigint>();
    userSquads = new Map<string, string[]>();
    olcrtcSquadUuids: string[] = [];

    private node(uuid: string) {
        return this.nodes.find((n) => n.uuid === uuid)!;
    }
    private withNode(server: Row): Row {
        return { ...server, node: this.node(server.nodeUuid) };
    }
    private withUser(peer: Row): Row {
        return { ...peer, user: this.users.find((u) => u.id === peer.userId)! };
    }

    async getOrCreateSettings() {
        return { ...this.settings };
    }
    async updateSettings(data: Row) {
        Object.assign(this.settings, data);
        return { ...this.settings };
    }
    async listServers() {
        return this.servers.map((s) => this.withNode(s));
    }
    async findServerByUuid(uuid: string) {
        const s = this.servers.find((x) => x.uuid === uuid);
        return s ? this.withNode(s) : null;
    }
    async findServerByNodeUuid(nodeUuid: string) {
        const s = this.servers.find((x) => x.nodeUuid === nodeUuid);
        return s ? this.withNode(s) : null;
    }
    async createServer(data: Row) {
        const row = { uuid: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...data };
        this.servers.push(row);
        return { ...row };
    }
    async updateServer(uuid: string, data: Row) {
        const row = this.servers.find((x) => x.uuid === uuid)!;
        Object.assign(row, data);
        return { ...row };
    }
    async deleteServer(uuid: string) {
        this.servers = this.servers.filter((x) => x.uuid !== uuid);
    }
    async findNodeByUuid(uuid: string) {
        return this.nodes.find((n) => n.uuid === uuid) ?? null;
    }
    async listLivePeers() {
        return this.peers
            .map((p) => this.withUser(p))
            .filter((p) => p.enabled && p.user.status === 'ACTIVE');
    }
    async findPeerByUserId(userId: bigint) {
        const p = this.peers.find((x) => x.userId === userId);
        return p ? this.withUser(p) : null;
    }
    async listPeersPage(opts: { start: number; size: number }) {
        const all = this.peers.map((p) => this.withUser(p));
        return { total: all.length, peers: all.slice(opts.start, opts.start + opts.size) };
    }
    async countPeers() {
        return { total: this.peers.length, live: (await this.listLivePeers()).length };
    }
    async listUserIdsWithoutPeer(limit: number) {
        return this.users
            .filter((u) => !this.peers.some((p) => p.userId === u.id))
            .slice(0, limit)
            .map((u) => u.id);
    }
    async createPeers(rows: { userId: bigint; key: string }[]) {
        let n = 0;
        for (const row of rows) {
            if (this.peers.some((p) => p.userId === row.userId)) continue;
            this.peers.push({ uuid: randomUUID(), enabled: true, ...row });
            n++;
        }
        return n;
    }
    async updatePeer(userId: bigint, data: Row) {
        const p = this.peers.find((x) => x.userId === userId)!;
        Object.assign(p, data);
        return { ...p };
    }
    async listAllPeerUserIds() {
        return this.peers.map((p) => p.userId);
    }
    async findUserById(userId: bigint) {
        return this.users.find((u) => u.id === userId) ?? null;
    }
    async findUserByShortUuid(shortUuid: string) {
        const u = this.users.find((x) => x.shortUuid === shortUuid);
        return u
            ? { ...u, traffic: { usedTrafficBytes: this.userTraffic.get(u.id.toString()) ?? 0n } }
            : null;
    }
    async listOlcrtcHosts() {
        return this.hosts.map((h) => ({
            ...h,
            nodes: h.nodes.map((nodeUuid: string) => ({ nodeUuid, node: this.node(nodeUuid) })),
        }));
    }
    async listUserSquadUuids(userId: bigint) {
        return this.userSquads.get(userId.toString()) ?? [];
    }
    async listOlcrtcSquadUuids() {
        return [...this.olcrtcSquadUuids];
    }
    async listNodeTraffic(nodeId: bigint) {
        return this.nodeTraffic.filter((r) => r.nodeId === nodeId).map((r) => ({ ...r }));
    }
    async sumUserTraffic(userIds: bigint[]) {
        return userIds.map((userId) => {
            const rows = this.nodeTraffic.filter((r) => r.userId === userId);
            return {
                userId,
                _sum: {
                    reportedRxBytes: rows.reduce((s, r) => s + r.reportedRxBytes, 0n),
                    reportedTxBytes: rows.reduce((s, r) => s + r.reportedTxBytes, 0n),
                },
            };
        });
    }
    async setNodeTraffic(d: Row) {
        let row = this.nodeTraffic.find((r) => r.userId === d.userId && r.nodeId === d.nodeId);
        if (!row) {
            row = { userId: d.userId, nodeId: d.nodeId, reportedRxBytes: 0n, reportedTxBytes: 0n };
            this.nodeTraffic.push(row);
        }
        row.lastRxBytes = d.lastRxBytes;
        row.lastTxBytes = d.lastTxBytes;
        row.reportedRxBytes += d.addRx;
        row.reportedTxBytes += d.addTx;
    }
    async userExists(userId: bigint) {
        return this.users.some((u) => u.id === userId);
    }
    async addUserTraffic(userId: bigint, delta: bigint) {
        const k = userId.toString();
        this.userTraffic.set(k, (this.userTraffic.get(k) ?? 0n) + delta);
    }
    async addNodeUserUsage() {}
}

class FakeAxios {
    syncs: { address: string; body: Row }[] = [];
    generates: { address: string; body: Row }[] = [];
    traffic = new Map<string, Row[]>();
    syncRoom: string | null = 'https://meet.example.org/auto-room';

    async syncOlcrtc(body: Row, opts: Row) {
        this.syncs.push({ address: opts.address, body });
        const instance = body.instance;
        const generated = Boolean(instance && !instance.roomId);
        return {
            isOk: true,
            response: {
                error: null,
                running: Boolean(body.enabled && body.keys.length),
                provider: instance?.provider ?? null,
                transport: instance?.transport ?? null,
                roomId: instance ? (instance.roomId ?? this.syncRoom) : null,
                roomGenerated: generated,
                keys: body.keys.length,
            },
        };
    }
    async generateOlcrtcRoom(body: Row, opts: Row) {
        this.generates.push({ address: opts.address, body });
        if (body.provider === 'vkcalls') {
            return body.organizerToken
                ? {
                      isOk: true,
                      response: {
                          provider: 'vkcalls',
                          roomId: 'https://vk.com/call/join/NewRoom1',
                          error: null,
                      },
                  }
                : {
                      isOk: true,
                      response: {
                          provider: 'vkcalls',
                          roomId: null,
                          error: 'needs organizerToken',
                      },
                  };
        }
        return {
            isOk: true,
            response: {
                provider: body.provider,
                roomId: 'https://meet.example.org/fresh',
                error: null,
            },
        };
    }
    async getOlcrtcStatus() {
        return {
            isOk: true,
            response: {
                supported: true,
                enabled: true,
                running: true,
                pid: 1,
                uptime: 5,
                binary: 'olcrtc',
                binaryFound: true,
                roomGenerated: true,
                roomId: 'https://meet.example.org/status-room',
                link: 'up',
                keys: 2,
                egress: 'direct',
                logs: [],
            },
        };
    }
    async getOlcrtcTraffic(opts: Row) {
        return { isOk: true, response: { peers: this.traffic.get(opts.address) ?? [] } };
    }
}

let repo: FakeRepo;
let axios: FakeAxios;
let service: OlcrtcService;

function make() {
    repo = new FakeRepo();
    axios = new FakeAxios();
    service = new OlcrtcService(repo as any, axios as any);
}

async function enable() {
    const res = await service.updateSettings({ enabled: true });
    assert.ok(res.isOk);
}

describe('OlcrtcService', () => {
    beforeEach(make);

    it('enabling generates one 64-hex key per user', async () => {
        await enable();
        assert.equal(repo.peers.length, 3);
        for (const peer of repo.peers) {
            assert.match(peer.key, /^[0-9a-f]{64}$/);
        }
        // Idempotent.
        const res = await service.generateKeys({});
        assert.ok(res.isOk && res.response.created === 0);
    });

    it('create server syncs live keys and persists the generated room', async () => {
        await enable();
        const res = await service.createServer({ nodeUuid: NODE_UUID });
        assert.ok(res.isOk, JSON.stringify(res));
        const sync = axios.syncs.at(-1)!;
        assert.equal(sync.body.instance.provider, 'jitsi');
        assert.equal(sync.body.instance.autoGenerateRoom, true);
        assert.equal(sync.body.keys.length, 2); // carol is EXPIRED
        assert.equal(repo.servers[0].roomId, 'https://meet.example.org/auto-room');
        assert.equal(res.response.roomId, 'https://meet.example.org/auto-room');
        const dup = await service.createServer({ nodeUuid: NODE_UUID });
        assert.equal(dup.isOk, false);
    });

    it('rejects invalid provider/transport pairs', async () => {
        const res = await service.createServer({
            nodeUuid: NODE_UUID,
            provider: 'vkcalls',
            transport: 'datachannel',
            roomId: 'https://vk.com/call/join/abc',
        });
        assert.equal(res.isOk, false);
        assert.equal(repo.servers.length, 0);
    });

    it('VK organizer token is forwarded once and never stored', async () => {
        await enable();
        const res = await service.createServer({
            nodeUuid: NODE_UUID,
            provider: 'vkcalls',
            organizerToken: VK_TOKEN,
        });
        assert.ok(res.isOk, JSON.stringify(res));
        assert.equal(axios.generates.length, 1);
        assert.equal(axios.generates[0].body.organizerToken, VK_TOKEN);
        assert.equal(repo.servers[0].roomId, 'https://vk.com/call/join/NewRoom1');
        assert.equal(
            JSON.stringify(repo.servers, (_, v) =>
                typeof v === 'bigint' ? String(v) : v,
            ).includes(VK_TOKEN),
            false,
        );
        assert.equal(JSON.stringify(axios.syncs).includes(VK_TOKEN), false);
        assert.equal(JSON.stringify(res.response).includes(VK_TOKEN), false);

        const again = await service.generateRoom(repo.servers[0].uuid, {});
        assert.equal(again.isOk, false);
    });

    it('generate-room saves the room and re-syncs', async () => {
        await enable();
        const created = await service.createServer({ nodeUuid: NODE_UUID });
        assert.ok(created.isOk);
        const res = await service.generateRoom(created.response.uuid, {});
        assert.ok(res.isOk, JSON.stringify(res));
        assert.equal(res.response.roomId, 'https://meet.example.org/fresh');
        assert.equal(res.response.synced, true);
        assert.equal(axios.syncs.at(-1)!.body.instance.roomId, 'https://meet.example.org/fresh');
        assert.equal(axios.generates[0].body.jitsiInstance, 'meet.example.org');
    });

    it('telemost cannot auto-generate', async () => {
        const res = await service.createServer({ nodeUuid: NODE_UUID, provider: 'telemost' });
        assert.equal(res.isOk, false);
    });

    it('subscription uses the is_olcrtc host remark as-is', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: ' 🇳🇱 Нидерланды ',
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        const links = await service.getPublicLinksForUser(1n);
        assert.equal(links.length, 1);
        const parsed = parseOlcrtcUri(links[0])!;
        assert.equal(parsed.remark, '🇳🇱 Нидерланды');
        assert.equal(parsed.provider, 'jitsi');
        assert.equal(parsed.transport, 'datachannel');
        assert.equal(parsed.key, repo.peers.find((p) => p.userId === 1n)!.key);

        // Expired users get nothing.
        assert.deepEqual(await service.getPublicLinksForUser(3n), []);

        const doc = await service.getPublicDocument('aliceSub');
        assert.ok(doc?.startsWith('#name: olcRTC\n'));
        assert.ok(doc?.includes('##name: 🇳🇱 Нидерланды'));
        const json = JSON.parse((await service.getPublicDocument('aliceSub', 'json'))!);
        assert.equal(json.servers[0].name, '🇳🇱 Нидерланды');
    });

    it('falls back to node names without is_olcrtc hosts, skips servers without a room', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        axios.syncRoom = null;
        await service.createServer({
            nodeUuid: NODE2_UUID,
            provider: 'telemost',
            roomId: '98765',
        });
        const links = await service.getPublicLinksForUser(2n);
        assert.deepEqual(
            links.map((l) => parseOlcrtcUri(l)!.remark),
            ['NL', 'DE'],
        );
    });

    it('does not fall back to a raw server profile when every is_olcrtc host is disabled', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL olcRTC',
            isDisabled: true,
            isHidden: false,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        assert.deepEqual(await service.getPublicLinksForUser(1n), []);
    });

    it('does not fall back when the is_olcrtc host is hidden or not in the user squad', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL olcRTC',
            isDisabled: false,
            isHidden: true,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        assert.deepEqual(await service.getPublicLinksForUser(1n), []);
        repo.hosts[0].isHidden = false;
        repo.hosts[0].internalSquadsMode = 'ALLOW_ONLY';
        repo.hosts[0].internalSquads = [{ squadUuid: 'other-squad' }];
        assert.deepEqual(await service.getPublicLinksForUser(1n), []);
    });

    it('ALLOW_ONLY host: user in the squad sees the link; user outside gets [] with no raw fallback', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'Squad olcRTC',
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'ALLOW_ONLY',
            internalSquads: [{ squadUuid: 'squad-a' }],
            nodes: [NODE_UUID],
        });
        repo.userSquads.set('1', ['squad-a']);
        repo.userSquads.set('2', ['squad-b']);
        const alice = await service.getPublicLinksForUser(1n);
        assert.equal(alice.length, 1);
        assert.equal(parseOlcrtcUri(alice[0])!.remark, 'Squad olcRTC');
        assert.deepEqual(await service.getPublicLinksForUser(2n), []);
    });

    it('host with no squads stays globally visible', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'Global olcRTC',
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'EXCLUDE',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        repo.userSquads.set('1', ['squad-a']);
        const alice = await service.getPublicLinksForUser(1n);
        const bob = await service.getPublicLinksForUser(2n);
        assert.equal(alice.length, 1);
        assert.equal(parseOlcrtcUri(alice[0])!.remark, 'Global olcRTC');
        assert.equal(bob.length, 1);
        assert.equal(parseOlcrtcUri(bob[0])!.remark, 'Global olcRTC');
    });

    it('once a squad includes olcRTC, users outside those squads get [] with no raw fallback', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'Global olcRTC',
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'EXCLUDE',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        repo.olcrtcSquadUuids = ['squad-a'];
        repo.userSquads.set('1', ['squad-a']);
        repo.userSquads.set('2', ['squad-b']);
        const alice = await service.getPublicLinksForUser(1n);
        assert.equal(alice.length, 1);
        assert.equal(parseOlcrtcUri(alice[0])!.remark, 'Global olcRTC');
        assert.deepEqual(await service.getPublicLinksForUser(2n), []);
    });

    it('status persists a node-generated room when none is stored', async () => {
        await enable();
        axios.syncRoom = null;
        const created = await service.createServer({ nodeUuid: NODE_UUID });
        assert.ok(created.isOk);
        repo.servers[0].roomId = '';
        const status = await service.getServerStatus(created.response.uuid);
        assert.ok(status.isOk && status.response.link === 'up');
        assert.equal(repo.servers[0].roomId, 'https://meet.example.org/status-room');
    });

    it('traffic: per-node baselines, positive deltas, restart counts from zero', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        await service.createServer({ nodeUuid: NODE2_UUID });
        const nl = '203.0.113.10';
        const de = '203.0.113.20';
        axios.traffic.set(nl, [{ id: '1', keyId: 'x', rxBytes: 1000, txBytes: 2000 }]);
        axios.traffic.set(de, [{ id: '1', keyId: 'x', rxBytes: 50, txBytes: 50 }]);
        await service.collectTraffic(); // first sighting: baseline only
        assert.equal(repo.userTraffic.get('1') ?? 0n, 0n);

        axios.traffic.set(nl, [{ id: '1', keyId: 'x', rxBytes: 1100, txBytes: 2300 }]);
        axios.traffic.set(de, [{ id: '1', keyId: 'x', rxBytes: 60, txBytes: 50 }]);
        await service.collectTraffic();
        assert.equal(repo.userTraffic.get('1'), 410n);

        // NL restarted: counter dropped, counts from zero.
        axios.traffic.set(nl, [{ id: '1', keyId: 'x', rxBytes: 5, txBytes: 5 }]);
        await service.collectTraffic();
        assert.equal(repo.userTraffic.get('1'), 420n);

        // Unknown ids are ignored.
        axios.traffic.set(nl, [
            { id: '999', keyId: 'y', rxBytes: 5, txBytes: 5 },
            { id: 'abc', keyId: 'z', rxBytes: 1, txBytes: 1 },
        ]);
        await service.collectTraffic();
        assert.equal(
            repo.nodeTraffic.some((r) => r.userId === 999n),
            false,
        );

        const users = await service.listUsers({ start: 0, size: 50 });
        assert.ok(users.isOk);
        const alice = users.response.users.find((u) => u.userId === 1)!;
        assert.equal(alice.reportedUpBytes + alice.reportedDownBytes, 420);
        assert.match(alice.keyId, /^[0-9a-f]{16}$/);
    });

    it('cron pushes only changed payloads; rotating a key re-syncs', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        // Saved room changes the payload once.
        await service.syncChangedNodes();
        const before = axios.syncs.length;
        assert.equal(await service.syncChangedNodes(), 0);
        await repo.updatePeer(1n, { key: 'f'.repeat(64) });
        assert.equal(await service.syncChangedNodes(), 1);
        assert.equal(axios.syncs.length, before + 1);
        assert.ok(axios.syncs.at(-1)!.body.keys.some((k: Row) => k.key === 'f'.repeat(64)));
    });

    it('delete stops olcrtc on the node', async () => {
        await enable();
        const created = await service.createServer({ nodeUuid: NODE_UUID });
        assert.ok(created.isOk);
        const res = await service.deleteServer(created.response.uuid);
        assert.ok(res.isOk);
        assert.deepEqual(axios.syncs.at(-1)!.body, { enabled: false, instance: null, keys: [] });
        assert.equal(repo.servers.length, 0);
    });

    it('node payload is disabled when settings are off', async () => {
        await enable();
        await service.createServer({ nodeUuid: NODE_UUID });
        await service.updateSettings({ enabled: false });
        const payload = await service.getNodePayload(NODE_UUID);
        assert.deepEqual(payload, { enabled: false, instance: null, keys: [] });
        assert.equal(await service.getNodePayload(NODE2_UUID), null);
    });
});
