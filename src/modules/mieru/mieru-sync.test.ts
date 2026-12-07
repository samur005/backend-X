/**
 * MieruService.syncChangedNodes: the cron pushes the mita payload only when
 * it changed (e.g. a user went LIMITED and left listEnabledUsers).
 * Combined Remnawave X work is AGPL-3.0-only.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MieruService } from './mieru.service';

type Row = Record<string, any>;

const node = {
    id: 1n,
    uuid: '11111111-1111-4111-8111-111111111111',
    name: 'NL',
    address: '203.0.113.10',
    port: 2222,
    proxyUrl: null,
    isDisabled: false,
};

class FakeRepo {
    users: Row[] = [
        { userId: 1n, name: 'alice', password: 'alice-pass-1234', enabled: true },
        { userId: 2n, name: 'bob', password: 'bob-pass-12345', enabled: true },
    ];
    instance = {
        uuid: 'i1',
        nodeUuid: node.uuid,
        listen: '0.0.0.0',
        listenPort: 56011,
        transport: 'TCP',
        trafficPatternSeed: null,
        trafficPatternUnlockAll: false,
        endpoint: '',
        node,
    };
    async listInstances() {
        return [this.instance];
    }
    async findInstanceByNodeUuid() {
        return this.instance;
    }
    async getOrCreateSettings() {
        return { enabled: true, mtu: null, userHintIsMandatory: false };
    }
    async listEnabledUsers() {
        return this.users;
    }
}

describe('MieruService.syncChangedNodes', () => {
    it('pushes once, then only when the payload changes', async () => {
        const repo = new FakeRepo();
        const pushed: Row[] = [];
        const axios = {
            async syncMieru(payload: Row) {
                pushed.push(payload);
                return { isOk: true, response: { error: null, running: true, pid: 1 } };
            },
        };
        const service = new MieruService(repo as any, axios as any);
        assert.equal(await service.syncChangedNodes(), 1);
        assert.equal(await service.syncChangedNodes(), 0);
        // bob hit his traffic limit: the repository no longer lists him.
        repo.users = repo.users.filter((user) => user.name !== 'bob');
        assert.equal(await service.syncChangedNodes(), 1);
        assert.deepEqual(
            pushed.map((payload) => payload.users.map((user: Row) => user.name)),
            [['alice', 'bob'], ['alice']],
        );
    });

    it('retries a node whose push failed', async () => {
        const repo = new FakeRepo();
        let ok = false;
        const axios = {
            async syncMieru() {
                return ok
                    ? { isOk: true, response: { error: null, running: true, pid: 1 } }
                    : { isOk: false, message: 'down' };
            },
        };
        const service = new MieruService(repo as any, axios as any);
        assert.equal(await service.syncChangedNodes(), 0);
        ok = true;
        assert.equal(await service.syncChangedNodes(), 1);
    });
});
