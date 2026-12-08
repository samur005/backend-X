import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { XrayConfig } from 'xray-typed';

import { validateConfigProfileInbounds } from './config-profile-inbounds.validation';

const KEY = Buffer.alloc(32, 7).toString('base64url');

const realityInbound = (reality: Record<string, unknown>) => ({
    tag: 'R',
    port: 443,
    protocol: 'vless',
    settings: { clients: [], decryption: 'none' },
    streamSettings: { network: 'tcp', security: 'reality', realitySettings: reality },
});

const cfg = (inbounds: unknown[]): XrayConfig => ({ inbounds }) as unknown as XrayConfig;

describe('validateConfigProfileInbounds', () => {
    it('accepts a complete REALITY inbound', () => {
        assert.doesNotThrow(() =>
            validateConfigProfileInbounds(
                cfg([
                    realityInbound({
                        privateKey: KEY,
                        shortIds: ['', 'abcd'],
                        serverNames: ['www.google.com'],
                        target: 'www.google.com:443',
                    }),
                ]),
            ),
        );
    });

    it('accepts legacy dest instead of target', () => {
        assert.doesNotThrow(() =>
            validateConfigProfileInbounds(
                cfg([
                    realityInbound({
                        privateKey: KEY,
                        shortIds: ['abcd'],
                        serverNames: ['www.google.com'],
                        dest: 'www.google.com:443',
                    }),
                ]),
            ),
        );
    });

    it('rejects REALITY without privateKey / shortIds / serverNames / target', () => {
        assert.throws(() => validateConfigProfileInbounds(cfg([realityInbound({})])), /privateKey/);
        assert.throws(
            () => validateConfigProfileInbounds(cfg([realityInbound({ privateKey: KEY })])),
            /shortId/,
        );
        assert.throws(
            () =>
                validateConfigProfileInbounds(
                    cfg([realityInbound({ privateKey: KEY, shortIds: ['abc'] })]),
                ),
            /shortId/,
        );
        assert.throws(
            () =>
                validateConfigProfileInbounds(
                    cfg([realityInbound({ privateKey: KEY, shortIds: ['ab'] })]),
                ),
            /serverName/,
        );
        assert.throws(
            () =>
                validateConfigProfileInbounds(
                    cfg([
                        realityInbound({
                            privateKey: KEY,
                            shortIds: ['ab'],
                            serverNames: ['a.com'],
                        }),
                    ]),
                ),
            /target/,
        );
    });

    it('rejects a REALITY privateKey that is not 32 bytes', () => {
        assert.throws(
            () =>
                validateConfigProfileInbounds(
                    cfg([
                        realityInbound({
                            privateKey: 'c2hvcnQ',
                            shortIds: ['ab'],
                            serverNames: ['a.com'],
                            target: 'a.com:443',
                        }),
                    ]),
                ),
            /32 bytes/,
        );
    });

    it('checks security values', () => {
        assert.throws(
            () =>
                validateConfigProfileInbounds(
                    cfg([{ tag: 'X', port: 1, streamSettings: { security: 'xtls' } }]),
                ),
            /security/,
        );
    });

    it('checks port values', () => {
        assert.doesNotThrow(() =>
            validateConfigProfileInbounds(cfg([{ tag: 'A', port: '1000-2000,3000' }])),
        );
        assert.throws(
            () => validateConfigProfileInbounds(cfg([{ tag: 'A', port: 70000 }])),
            /port/,
        );
        assert.throws(
            () => validateConfigProfileInbounds(cfg([{ tag: 'A', port: 'abc' }])),
            /port/,
        );
    });
});
