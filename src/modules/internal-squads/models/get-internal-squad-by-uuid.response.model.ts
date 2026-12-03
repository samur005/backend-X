import { ConfigProfileInboundEntity } from '@modules/config-profiles/entities';

import { InternalSquadWithInfoEntity } from '../entities/internal-squad-with-info.entity';

export class GetInternalSquadByUuidResponseModel {
    public readonly uuid: string;
    public readonly viewPosition: number;
    public readonly name: string;
    public readonly tags: string[];
    public readonly includeQwdtt: boolean;
    public readonly includeAwg: boolean;
    public readonly includeOlcrtc: boolean;
    public readonly includeAnytls: boolean;
    public readonly includeMieru: boolean;
    public readonly includeNaive: boolean;
    public readonly includeTrustTunnel: boolean;
    public readonly info: {
        membersCount: number;
        inboundsCount: number;
    };
    public readonly inbounds: ConfigProfileInboundEntity[];

    public readonly createdAt: Date;
    public readonly updatedAt: Date;

    constructor(entity: InternalSquadWithInfoEntity) {
        this.uuid = entity.uuid;
        this.viewPosition = entity.viewPosition;
        this.name = entity.name;
        this.tags = entity.tags;
        this.includeQwdtt = Boolean(entity.includeQwdtt);
        this.includeAwg = Boolean(entity.includeAwg);
        this.includeOlcrtc = Boolean(entity.includeOlcrtc);
        this.includeAnytls = Boolean(entity.includeAnytls);
        this.includeMieru = Boolean(entity.includeMieru);
        this.includeNaive = Boolean(entity.includeNaive);
        this.includeTrustTunnel = Boolean(entity.includeTrustTunnel);
        this.info = {
            membersCount: Number(entity.membersCount),
            inboundsCount: Number(entity.inboundsCount),
        };
        this.inbounds = entity.inbounds;

        this.createdAt = entity.createdAt;
        this.updatedAt = entity.updatedAt;
    }
}
