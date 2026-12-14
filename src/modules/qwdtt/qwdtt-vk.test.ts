import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { QwdttVkClient, VkTransportError, type VkPoster } from './qwdtt-vk';

const COOKIES = JSON.stringify([{ name: 'remixsid', value: 'x' }]);

function poster(map: Record<string, unknown>): VkPoster {
    return async (endpoint) => {
        const key = Object.keys(map).find((k) => endpoint.includes(k));
        if (!key) {
            throw new Error(`unexpected endpoint ${endpoint}`);
        }
        return JSON.stringify(map[key]);
    };
}

describe('parseCookies', () => {
    const vk = new QwdttVkClient();

    it('accepts a Cookie header and a JSON export, and requires remixsid', () => {
        const json = vk.parseCookies('remixsid=abc; remixlang=0');
        assert.deepEqual(JSON.parse(json), [
            { name: 'remixsid', value: 'abc' },
            { name: 'remixlang', value: '0' },
        ]);
        const again = vk.parseCookies(json);
        assert.equal(again, json);
        assert.throws(() => vk.parseCookies('remixlang=0'), /remixsid/);
        assert.throws(() => vk.parseCookies(''), /empty/);
    });
});

describe('createCall / callAlive', () => {
    it('starts a call and reads the hash from the join link', async () => {
        const vk = new QwdttVkClient(
            poster({
                'act=web_token': { data: { access_token: 'tok' } },
                'method/users.get': { response: [{ id: 42 }] },
                'method/calls.start': {
                    response: { call_id: 'c1', join_link: 'https://vk.ru/call/join/AbCd' },
                },
            }),
        );
        const call = await vk.createCall(JSON.stringify([{ name: 'remixsid', value: 'x' }]));
        assert.equal(call.hash, 'AbCd');
        assert.equal(call.callId, 'c1');
    });

    it('checks liveness with a web token and treats ok_join_link as alive', async () => {
        const endpoints: string[] = [];
        const vk = new QwdttVkClient(async (endpoint, _form, headers) => {
            endpoints.push(endpoint);
            if (endpoint.includes('act=web_token')) {
                assert.match(headers.Cookie ?? '', /remixsid=/);
                return JSON.stringify({ data: { access_token: 'tok' } });
            }
            if (endpoint.includes('method/calls.getCallPreview')) {
                assert.equal(headers.Authorization, 'Bearer tok');
                return JSON.stringify({
                    response: { ok_join_link: 'https://vk.ru/call/join/AbCd' },
                });
            }
            throw new Error(`unexpected endpoint ${endpoint}`);
        });
        assert.equal(await vk.callAlive('AbCd', COOKIES), true);
        assert.equal(
            endpoints.some((endpoint) => endpoint.includes('get_anonym_token')),
            false,
        );
    });

    it('treats a not-found preview (104) as a dead call', async () => {
        const vk = new QwdttVkClient(
            poster({
                'act=web_token': { data: { access_token: 'tok' } },
                'method/calls.getCallPreview': {
                    error: { error_code: 104, error_msg: 'not found' },
                },
            }),
        );
        assert.equal(await vk.callAlive('AbCd', COOKIES), false);
    });

    it('treats a successful preview without a join link as a dead call', async () => {
        const vk = new QwdttVkClient(
            poster({
                'act=web_token': { data: { access_token: 'tok' } },
                'method/calls.getCallPreview': { response: {} },
            }),
        );
        assert.equal(await vk.callAlive('AbCd', COOKIES), false);
    });

    it('does not treat auth policy error 9005 as a dead call', async () => {
        const vk = new QwdttVkClient(
            poster({
                'act=web_token': { data: { access_token: 'tok' } },
                'method/calls.getCallPreview': {
                    error: {
                        error_code: 9005,
                        error_msg: 'Call requires auth: anonymous calls are disabled',
                    },
                },
            }),
        );
        await assert.rejects(
            () => vk.callAlive('AbCd', COOKIES),
            (error: unknown) => {
                assert.ok(error instanceof VkTransportError);
                assert.match(String(error), /9005/);
                return true;
            },
        );
    });

    it('throws when cookies are missing instead of reporting the hash as dead', async () => {
        const vk = new QwdttVkClient(poster({}));
        await assert.rejects(() => vk.callAlive('AbCd'), /cookies are not set/);
        await assert.rejects(() => vk.callAlive('AbCd', ''), /cookies are not set/);
        await assert.rejects(() => vk.callAlive('AbCd', '   '), /cookies are not set/);
    });

    it('redacts tokens from surfaced API error text', async () => {
        const vk = new QwdttVkClient(
            poster({
                'act=web_token': { data: { access_token: 'tok' } },
                'method/calls.getCallPreview': {
                    error: {
                        error_code: 5,
                        error_msg: 'User authorization failed: vk1.a.secret-token-value',
                    },
                },
            }),
        );
        await assert.rejects(
            () => vk.callAlive('AbCd', COOKIES),
            (error: unknown) => {
                assert.ok(error instanceof VkTransportError);
                assert.match(String(error), /VK API 5/);
                assert.doesNotMatch(String(error), /vk1\.a/);
                assert.match(String(error), /\[redacted\]/);
                return true;
            },
        );
    });
});
