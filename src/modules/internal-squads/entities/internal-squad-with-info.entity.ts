import { InternalSquads } from '@prisma/client';

import { ConfigProfileInboundEntity } from '@modules/config-profiles/entities';

export class InternalSquadWithInfoEntity implements InternalSquads {
    public uuid: string;
    public viewPosition: number;
    public name: string;
    public tags: string[];
    public includeQwdtt: boolean;
    public includeAwg: boolean;
    public includeOlcrtc: boolean;
    public includeAnytls: boolean;
    public includeMieru: boolean;
    public includeNaive: boolean;
    public includeTrustTunnel: boolean;

    public membersCount: number | string | bigint | null;
    public inboundsCount: number | string | bigint | null;

    public inbounds: ConfigProfileInboundEntity[];

    public createdAt: Date;
    public updatedAt: Date;

    constructor(internalSquad: Partial<InternalSquadWithInfoEntity>) {
        Object.assign(this, internalSquad);

        this.membersCount = Number(this.membersCount) || 0;
        this.inboundsCount = Number(this.inboundsCount) || 0;
        this.includeQwdtt = Boolean(this.includeQwdtt);
        this.includeAwg = Boolean(this.includeAwg);
        this.includeOlcrtc = Boolean(this.includeOlcrtc);
        this.includeAnytls = Boolean(this.includeAnytls);
        this.includeMieru = Boolean(this.includeMieru);
        this.includeNaive = Boolean(this.includeNaive);
        this.includeTrustTunnel = Boolean(this.includeTrustTunnel);

        return this;
    }
}
