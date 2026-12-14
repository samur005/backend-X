/**
 * AwgService against an in-memory repository and a fake node client: squad
 * and manual access, instance provisioning, node payloads, subscription
 * output and traffic accounting. Combined Remnawave X work is AGPL-3.0-only.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, it } from 'node:test';

import { decodeAwgVpnUri } from './awg-links';
import { AwgService } from './awg.service';

type Row = Record<string, any>;

const NODE_UUID = '11111111-1111-4111-8111-111111111111';
const NODE2_UUID = '22222222-2222-4222-8222-222222222222';
const HOST_UUID = '33333333-3333-4333-8333-333333333333';

class FakeRepo {
    settings: Row = {
        id: 1,
        enabled: true,
        remark: 'AmneziaWG',
        defaultVersion: '2.0',
        dns: '1.1.1.1, 8.8.8.8',
        keepalive: 25,
        allowedIps: '0.0.0.0/0, ::/0',
        mtu: 0,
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
            address: '172.18.0.5',
            port: 2222,
            proxyUrl: null,
            isDisabled: false,
        },
    ];
    users: Row[] = [
        { id: 1n, username: 'alice', shortUuid: 'aliceSub', status: 'ACTIVE' },
        { id: 2n, username: 'bob', shortUuid: 'bobSub', status: 'ACTIVE' },
        { id: 3n, username: 'carol', shortUuid: 'carolSub', status: 'ACTIVE' },
    ];
    squadMembers = new Set<string>(['1']);
    instances: Row[] = [];
    peers: Row[] = [];
    hosts: Row[] = [];
    traffic = new Map<string, bigint>();

    private node(uuid: string) {
        return this.nodes.find((n) => n.uuid === uuid)!;
    }
    private withNode(instance: Row) {
        return {
            ...instance,
            node: this.node(instance.nodeUuid),
            _count: { peers: this.peers.filter((p) => p.instanceUuid === instance.uuid).length },
        };
    }
    private withRefs(peer: Row) {
        const instance = this.instances.find((i) => i.uuid === peer.instanceUuid)!;
        return {
            ...peer,
            user: this.users.find((u) => u.id === peer.userId)!,
            instance: { ...instance, node: this.node(instance.nodeUuid) },
        };
    }

    async getOrCreateSettings() {
        return { ...this.settings };
    }
    async updateSettings(data: Row) {
        Object.assign(this.settings, data);
        return { ...this.settings };
    }
    async listInstances() {
        return this.instances.map((i) => this.withNode(i));
    }
    async findInstanceByNodeUuid(nodeUuid: string) {
        const i = this.instances.find((row) => row.nodeUuid === nodeUuid);
        return i ? this.withNode(i) : null;
    }
    async createInstance(data: Row) {
        const row = { uuid: randomUUID(), listen: '::', createdAt: new Date(), ...data };
        this.instances.push(row);
        return { ...row };
    }
    async updateInstance(uuid: string, data: Row) {
        const row = this.instances.find((i) => i.uuid === uuid)!;
        Object.assign(row, data);
        return { ...row };
    }
    async deleteInstanceByNodeUuid(nodeUuid: string) {
        const i = this.instances.find((row) => row.nodeUuid === nodeUuid);
        this.instances = this.instances.filter((row) => row.nodeUuid !== nodeUuid);
        this.peers = this.peers.filter((p) => p.instanceUuid !== i?.uuid);
    }
    async findNodeByUuid(uuid: string) {
        return this.nodes.find((n) => n.uuid === uuid) ?? null;
    }
    async listPeers() {
        return this.peers.map((p) => this.withRefs(p));
    }
    async listPeersByInstance(instanceUuid: string) {
        return this.peers
            .filter((p) => p.instanceUuid === instanceUuid)
            .map((p) => this.withRefs(p));
    }
    async listPeersByUser(userId: bigint) {
        return this.peers.filter((p) => p.userId === userId).map((p) => this.withRefs(p));
    }
    async listAddresses(instanceUuid: string) {
        return this.peers.filter((p) => p.instanceUuid === instanceUuid).map((p) => p.address);
    }
    async createPeer(data: Row) {
        if (
            this.peers.some(
                (p) => p.instanceUuid === data.instanceUuid && p.address === data.address,
            )
        ) {
            throw new Error('unique address');
        }
        const row = {
            uuid: randomUUID(),
            createdAt: new Date(),
            lastRxBytes: null,
            lastTxBytes: null,
            reportedRxBytes: 0n,
            reportedTxBytes: 0n,
            ...data,
        };
        this.peers.push(row);
        return { ...row };
    }
    async updatePeer(uuid: string, data: Row) {
        const row = this.peers.find((p) => p.uuid === uuid)!;
        Object.assign(row, data);
        return { ...row };
    }
    async deletePeersByUser(userId: bigint) {
        this.peers = this.peers.filter((p) => p.userId !== userId);
    }
    async listUserIdsInAwgSquads() {
        return [...this.squadMembers].map((id) => BigInt(id));
    }
    async listUserSquads(userId: bigint) {
        return this.squadMembers.has(userId.toString())
            ? [{ internalSquadUuid: 'sq', internalSquad: { uuid: 'sq', includeAwg: true } }]
            : [];
    }
    async listAwgHosts() {
        return this.hosts.map((h) => ({
            ...h,
            nodes: h.nodes.map((nodeUuid: string) => ({ nodeUuid, node: this.node(nodeUuid) })),
        }));
    }
    async findPanelUserIdByShortUuid(shortUuid: string) {
        return this.users.find((u) => u.shortUuid === shortUuid)?.id ?? null;
    }
    async findUserById(userId: bigint) {
        return this.users.find((u) => u.id === userId) ?? null;
    }
    async findUserByUsernameOrId(opts: { userId?: number; username?: string }) {
        return (
            this.users.find(
                (u) =>
                    (opts.userId !== undefined && u.id === BigInt(opts.userId)) ||
                    u.username === opts.username,
            ) ?? null
        );
    }
    async setPeerCounters(uuid: string, data: Row) {
        const row = this.peers.find((p) => p.uuid === uuid)!;
        row.lastRxBytes = data.lastRxBytes;
        row.lastTxBytes = data.lastTxBytes;
        row.reportedRxBytes += data.addRx;
        row.reportedTxBytes += data.addTx;
    }
    async addUserTraffic(userId: bigint, delta: bigint) {
        this.traffic.set(userId.toString(), (this.traffic.get(userId.toString()) ?? 0n) + delta);
    }
    async addNodeUserUsage() {}
}

class FakeAxios {
    syncs: { address: string; body: any }[] = [];
    trafficByAddress = new Map<
        string,
        { publicKey: string; rxBytes: number; txBytes: number; lastHandshake: number }[]
    >();
    async syncAwg(body: any, opts: { address: string }) {
        this.syncs.push({ address: opts.address, body: JSON.parse(JSON.stringify(body)) });
        return { isOk: true, response: { error: null, running: body.enabled, iface: 'rxawg0' } };
    }
    async getAwgStatus() {
        return {
            isOk: true,
            response: {
                supported: true,
                enabled: true,
                running: true,
                iface: 'rxawg0',
                peers: 1,
                online: 0,
                egress: 'sidecar-nat',
            },
        };
    }
    async getAwgTraffic(opts: { address: string }) {
        return { isOk: true, response: { peers: this.trafficByAddress.get(opts.address) ?? [] } };
    }
}

let repo: FakeRepo;
let axios: FakeAxios;
let service: AwgService;

beforeEach(() => {
    repo = new FakeRepo();
    axios = new FakeAxios();
    service = new AwgService(repo as any, axios as any);
});

function lastSyncFor(address: string) {
    return [...axios.syncs].reverse().find((s) => s.address === address)?.body;
}

describe('AwgService instances', () => {
    it('creates a server with keys, a free subnet and peers for squad members', async () => {
        const res = await service.upsertInstance({ nodeUuid: NODE_UUID });
        assert.ok(res.isOk);
        const view = (res as any).response;
        assert.equal(view.subnet, '10.8.1.0/24');
        assert.equal(view.serverAddress, '10.8.1.1');
        assert.equal(view.listenPort, 51820);
        assert.equal(view.version, '2.0');
        assert.ok(view.obfuscation.jc > 0);
        assert.equal(view.peers, 1);
        assert.ok(!('privateKey' in view));

        const body = lastSyncFor('203.0.113.10');
        assert.equal(body.enabled, true);
        assert.equal(body.instance.privateKey, repo.instances[0].privateKey);
        assert.equal(body.instance.obfuscation.jc, view.obfuscation.jc);
        assert.deepEqual(
            body.peers.map((p: any) => p.address),
            ['10.8.1.2'],
        );
        assert.ok(!JSON.stringify(body).includes(repo.peers[0].privateKey));
    });

    it('picks a non-overlapping subnet for the second node', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const res = await service.upsertInstance({ nodeUuid: NODE2_UUID });
        assert.equal((res as any).response.subnet, '10.8.2.0/24');
        const clash = await service.upsertInstance({
            nodeUuid: NODE2_UUID,
            subnet: '10.8.1.128/25',
        });
        assert.equal(clash.isOk, false);
        assert.equal((clash as any).code, 'A271');
    });

    it('rejects invalid config with the validation message', async () => {
        const res = await service.upsertInstance({ nodeUuid: NODE_UUID, subnet: '10.8.1.0/30' });
        assert.equal(res.isOk, false);
        assert.equal((res as any).code, 'A271');
        assert.match((res as any).message, /prefix length/);
        const missing = await service.upsertInstance({ nodeUuid: randomUUID() });
        assert.equal((missing as any).code, 'A269');
    });

    it('regenerates obfuscation when the version changes and keeps keys', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const before = { ...repo.instances[0] };
        const res = await service.upsertInstance({
            nodeUuid: NODE_UUID,
            version: '3.1',
            regenerateObfuscation: true,
        });
        assert.ok(res.isOk);
        assert.equal(repo.instances[0].version, '3.1');
        assert.ok(repo.instances[0].headerProtectionKey);
        assert.equal(repo.instances[0].privateKey, before.privateKey);
        await service.upsertInstance({ nodeUuid: NODE_UUID, regenerateKeys: true });
        assert.notEqual(repo.instances[0].privateKey, before.privateKey);
    });

    it('re-addresses peers when the subnet changes', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        await service.upsertInstance({ nodeUuid: NODE_UUID, subnet: '10.9.0.0/24' });
        assert.equal(repo.peers[0].address, '10.9.0.2');
    });

    it('stops the sidecar when the server is removed', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const res = await service.deleteInstance(NODE_UUID);
        assert.ok(res.isOk);
        assert.deepEqual(lastSyncFor('203.0.113.10'), {
            enabled: false,
            instance: null,
            peers: [],
        });
        assert.equal(repo.peers.length, 0);
    });
});

describe('AwgService access', () => {
    it('detaches auto-granted peers when the user leaves the squad and keeps the keys', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const key = repo.peers[0].privateKey;
        repo.squadMembers.clear();
        await service.syncAccessFromSquads();
        assert.equal(repo.peers[0].bound, false);
        assert.deepEqual(lastSyncFor('203.0.113.10').peers, []);
        repo.squadMembers.add('1');
        await service.syncAccessFromSquads();
        assert.equal(repo.peers[0].bound, true);
        assert.equal(repo.peers[0].privateKey, key);
        assert.equal(lastSyncFor('203.0.113.10').peers.length, 1);
    });

    it('keeps a manual grant outside squads and extends it to new nodes', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const res = await service.upsertUser({ username: 'bob' });
        assert.ok(res.isOk);
        assert.equal((res as any).response.grantedManually, true);
        await service.syncAccessFromSquads();
        const bob = repo.peers.filter((p) => p.userId === 2n);
        assert.equal(bob.length, 1);
        assert.equal(bob[0].bound, true);
        await service.upsertInstance({ nodeUuid: NODE2_UUID });
        assert.equal(repo.peers.filter((p) => p.userId === 2n).length, 2);
    });

    it('refuses a manual grant before any server exists', async () => {
        const res = await service.upsertUser({ username: 'bob' });
        assert.equal((res as any).code, 'A270');
    });

    it('rotates keys on request and disables via enabled=false', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const before = repo.peers[0].publicKey;
        await service.upsertUser({ userId: 1, rotateKeys: true });
        assert.notEqual(repo.peers[0].publicKey, before);
        await service.upsertUser({ userId: 1, enabled: false });
        assert.deepEqual(lastSyncFor('203.0.113.10').peers, []);
    });

    it('drops inactive users from the node payload via the cron diff', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        assert.equal(await service.syncChangedNodes(), 0);
        repo.users[0].status = 'LIMITED';
        assert.equal(await service.syncChangedNodes(), 1);
        assert.deepEqual(lastSyncFor('203.0.113.10').peers, []);
        assert.equal(await service.syncChangedNodes(), 0);
    });

    it('lists access per user with peers per node', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const res = await service.listUsers();
        const rows = (res as any).response;
        assert.equal(rows.length, 1);
        assert.equal(rows[0].username, 'alice');
        assert.equal(rows[0].peers[0].nodeName, 'NL');
        assert.ok(!JSON.stringify(rows).includes(repo.peers[0].privateKey));
    });
});

describe('AwgService subscription', () => {
    it('falls back to the public node address when there is no AWG host', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const links = await service.getPublicLinksForUser(1n);
        assert.equal(links.length, 1);
        const env = decodeAwgVpnUri(links[0]) as any;
        assert.equal(env.hostName, '203.0.113.10');
        assert.equal(env.description, 'NL');
    });

    it('skips nodes with a private address unless an endpoint is set', async () => {
        await service.upsertInstance({ nodeUuid: NODE2_UUID });
        assert.deepEqual(await service.getPublicLinksForUser(1n), []);
        await service.upsertInstance({ nodeUuid: NODE2_UUID, endpoint: 'de.example.com' });
        const links = await service.getPublicLinksForUser(1n);
        assert.equal((decodeAwgVpnUri(links[0]) as any).hostName, 'de.example.com');
    });

    it('uses is_awg hosts bound to the node and serves the .conf by host', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL AWG',
            address: 'nl.example.com',
            port: 443,
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        const doc = JSON.parse((await service.getPublicDocument('aliceSub'))!);
        assert.equal(doc.profiles.length, 1);
        assert.equal(doc.profiles[0].name, 'NL AWG');
        assert.equal(doc.profiles[0].endpoint, 'nl.example.com:443');
        const env = decodeAwgVpnUri(doc.profiles[0].vpn) as {
            description: string;
            hostName: string;
        };
        assert.equal(env.description, 'NL AWG');
        assert.equal(env.hostName, 'nl.example.com');
        assert.notEqual(env.description, `AmneziaWG NL · ${env.hostName}`);
        const file = await service.getPublicConf('aliceSub', HOST_UUID);
        assert.equal(file?.filename, 'NL_AWG.conf');
        assert.ok(file?.conf.includes('Endpoint = nl.example.com:443'));
        assert.ok(file?.conf.includes(`PrivateKey = ${repo.peers[0].privateKey}`));
        assert.equal(await service.getPublicConf('aliceSub', randomUUID()), null);
    });

    it('does not fall back to a raw node profile when every is_awg host is disabled', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL AWG',
            address: 'nl.example.com',
            port: 443,
            isDisabled: true,
            isHidden: false,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        assert.deepEqual(await service.getPublicLinksForUser(1n), []);
        assert.equal(await service.getPublicDocument('aliceSub'), null);
    });

    it('does not fall back when the is_awg host is hidden or not in the user squad', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL AWG',
            address: 'nl.example.com',
            port: 443,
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

    it('uses the is_awg host remark as the vpn:// description, not AmneziaWG + node + address', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.nodes[0].name = '🇪🇪 Эстония';
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: '🇪🇪 Эстония',
            address: 'est.example.com',
            port: 51820,
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        const links = await service.getPublicLinksForUser(1n);
        assert.equal(links.length, 1);
        const env = decodeAwgVpnUri(links[0]) as { description: string; hostName: string };
        assert.equal(env.hostName, 'est.example.com');
        assert.equal(env.description, '🇪🇪 Эстония');
        assert.notEqual(env.description, 'AmneziaWG 🇪🇪 Эстония · est.example.com');
    });

    it('returns nothing for users without access, inactive users or when AWG is off', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        assert.equal(await service.getPublicDocument('carolSub'), null);
        repo.users[0].status = 'EXPIRED';
        assert.equal(await service.getPublicDocument('aliceSub'), null);
        repo.users[0].status = 'ACTIVE';
        repo.settings.enabled = false;
        assert.deepEqual(await service.getPublicLinksForUser(1n), []);
    });

    it('lazily provisions a new squad member on first fetch and pushes the peer', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.squadMembers.add('3');
        const links = await service.getPublicLinksForUser(3n);
        assert.equal(links.length, 1);
        assert.equal(lastSyncFor('203.0.113.10').peers.length, 2);
    });

    it('getUserLink returns the same .conf profiles as the public subscription', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL AWG',
            address: 'nl.example.com',
            port: 443,
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'DENY',
            internalSquads: [],
            nodes: [NODE_UUID],
        });
        const res = await service.getUserLink(1);
        assert.ok(res.isOk);
        const body = (res as any).response;
        assert.equal(body.configs.length, 1);
        assert.equal(body.configs[0].remark, 'NL AWG');
        assert.equal(body.configs[0].filename, 'NL_AWG.conf');
        assert.equal(body.configs[0].hostUuid, HOST_UUID);
        assert.equal(body.configs[0].endpoint, 'nl.example.com:443');
        assert.ok(body.configs[0].conf.includes('Endpoint = nl.example.com:443'));
        assert.ok(body.configs[0].conf.includes(`PrivateKey = ${repo.peers[0].privateKey}`));
        assert.equal(body.link, body.configs[0].vpn);
        assert.equal(body.link, (await service.getPublicLinksForUser(1n))[0]);
    });

    it('getUserLink returns [] for a user without AWG peers and 404 for an unknown user', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const empty = await service.getUserLink(2);
        assert.ok(empty.isOk);
        assert.deepEqual((empty as any).response, { link: '', configs: [] });
        const missing = await service.getUserLink(999);
        assert.equal(missing.isOk, false);
        assert.equal((missing as any).code, 'A268');
    });

    it('getUserLink does not fall back to a raw node profile when the host is out of squad', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        repo.hosts.push({
            uuid: HOST_UUID,
            remark: 'NL AWG',
            address: 'nl.example.com',
            port: 443,
            isDisabled: false,
            isHidden: false,
            internalSquadsMode: 'ALLOW_ONLY',
            internalSquads: [{ squadUuid: 'other-squad' }],
            nodes: [NODE_UUID],
        });
        const res = await service.getUserLink(1);
        assert.ok(res.isOk);
        assert.deepEqual((res as any).response, { link: '', configs: [] });
    });

    it('masks keys in the admin preview', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const res = await service.getAdminSubscriptionPreview();
        const doc = (res as any).response.document as string;
        assert.ok(!doc.includes(repo.peers[0].privateKey));
        assert.ok(doc.includes('vpn://••••'));
    });
});

describe('AwgService traffic', () => {
    it('charges per-peer deltas only, never the cumulative counter again', async () => {
        await service.upsertInstance({ nodeUuid: NODE_UUID });
        const pub = repo.peers[0].publicKey;
        const set = (rx: number, tx: number) =>
            axios.trafficByAddress.set('203.0.113.10', [
                { publicKey: pub, rxBytes: rx, txBytes: tx, lastHandshake: 1700000000 },
            ]);
        set(1000, 5000);
        await service.collectTraffic();
        assert.equal(repo.traffic.get('1') ?? 0n, 0n);
        set(1500, 7000);
        await service.collectTraffic();
        await service.collectTraffic();
        assert.equal(repo.traffic.get('1'), 2500n);
        set(100, 100); // sidecar restarted
        await service.collectTraffic();
        assert.equal(repo.traffic.get('1'), 2700n);
        assert.equal(repo.peers[0].reportedRxBytes, 600n);
        assert.equal(repo.peers[0].reportedTxBytes, 2100n);
    });
});
