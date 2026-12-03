/**
 * Build internals.integrations.mieru (and the POST /node/mieru/sync body)
 * from panel rows. Combined Remnawave X work is AGPL-3.0-only.
 */

import {
    disabledMieruSyncRequest,
    type INodeMieruSyncRequest,
} from '@common/axios/mieru-node.contract';

import { DEFAULT_MIERU_LISTEN, mieruTransport, validateMieruCredentials } from './mieru-config';

export interface IMieruPayloadUser {
    name: string;
    password: string;
    enabled?: boolean;
}

export interface IMieruPayloadSettings {
    enabled: boolean;
    mtu: number | null;
    userHintIsMandatory: boolean;
}

export interface IMieruPayloadInstance {
    listen: string;
    listenPort: number;
    transport: string;
    trafficPatternSeed: number | null;
    trafficPatternUnlockAll: boolean;
}

export function buildMieruSyncRequest(options: {
    settings: IMieruPayloadSettings;
    instance: IMieruPayloadInstance | null;
    users: IMieruPayloadUser[];
}): INodeMieruSyncRequest {
    const { settings, instance } = options;
    if (!settings.enabled || !instance) {
        return disabledMieruSyncRequest();
    }
    const seen = new Set<string>();
    const users = [];
    for (const user of options.users) {
        if (user.enabled === false || seen.has(user.name)) {
            continue;
        }
        if (validateMieruCredentials(user.name, user.password)) {
            continue;
        }
        seen.add(user.name);
        users.push({ name: user.name, password: user.password });
    }
    const request: INodeMieruSyncRequest = {
        enabled: true,
        listen: instance.listen.trim() || DEFAULT_MIERU_LISTEN,
        listenPort: instance.listenPort,
        transport: mieruTransport(instance.transport),
        users,
    };
    if (settings.mtu !== null) {
        request.mtu = settings.mtu;
    }
    if (settings.userHintIsMandatory) {
        request.userHintIsMandatory = true;
    }
    if (instance.trafficPatternSeed !== null) {
        request.trafficPattern = { seed: instance.trafficPatternSeed };
        if (instance.trafficPatternUnlockAll) {
            request.trafficPattern.unlockAll = true;
        }
    }
    return request;
}
