import 'reflect-metadata';
import { describe, expect, test } from 'bun:test';
import { prepareXrayConfig } from './prepare-xray-config';

async function* emptyUsers() {}

const baseProfile = {
    inbounds: [
        {
            tag: 'MAIN_VLESS',
            listen: '0.0.0.0',
            port: 8443,
            protocol: 'vless',
            settings: { clients: [], decryption: 'none' },
            streamSettings: { network: 'tcp', security: 'none' },
        },
    ],
    outbounds: [{ tag: 'DIRECT', protocol: 'freedom' }],
};

const profileWithNewInbound = {
    inbounds: [
        ...baseProfile.inbounds,
        {
            tag: 'RWX_CASCADE_VLESS_TEST',
            listen: '127.0.0.1',
            port: 24081,
            protocol: 'vless',
            settings: { clients: [], decryption: 'none' },
            streamSettings: { network: 'tcp', security: 'none' },
        },
    ],
    outbounds: [{ tag: 'DIRECT', protocol: 'freedom' }],
};

describe('prepareXrayConfig emptyConfig hash', () => {
    test('ignores inactive inbounds and changes when an inbound becomes active with 0 users', async () => {
        const beforeProfilePatch = await prepareXrayConfig({
            profile: structuredClone(baseProfile),
            snippets: [],
            activeInbounds: [{ tag: 'MAIN_VLESS' }],
            users: emptyUsers(),
        });

        const afterProfilePatchBeforeActivate = await prepareXrayConfig({
            profile: structuredClone(profileWithNewInbound),
            snippets: [],
            activeInbounds: [{ tag: 'MAIN_VLESS' }],
            users: emptyUsers(),
        });

        const afterActivateZeroUsers = await prepareXrayConfig({
            profile: structuredClone(profileWithNewInbound),
            snippets: [],
            activeInbounds: [{ tag: 'MAIN_VLESS' }, { tag: 'RWX_CASCADE_VLESS_TEST' }],
            users: emptyUsers(),
        });

        // Adding an inactive inbound to the profile must not change this node's emptyConfig hash.
        expect(afterProfilePatchBeforeActivate.hashesPayload.emptyConfig).toBe(
            beforeProfilePatch.hashesPayload.emptyConfig,
        );

        // Activating the inbound on the node MUST change emptyConfig hash even with 0 users,
        // so node-X restarts Xray and opens the new inbound listener.
        expect(afterActivateZeroUsers.hashesPayload.emptyConfig).not.toBe(
            afterProfilePatchBeforeActivate.hashesPayload.emptyConfig,
        );

        // Removing the inbound from activeInbounds must revert emptyConfig hash back.
        const afterDeactivate = await prepareXrayConfig({
            profile: structuredClone(profileWithNewInbound),
            snippets: [],
            activeInbounds: [{ tag: 'MAIN_VLESS' }],
            users: emptyUsers(),
        });
        expect(afterDeactivate.hashesPayload.emptyConfig).toBe(
            beforeProfilePatch.hashesPayload.emptyConfig,
        );
    });
});
