import { InternalSquads } from '@prisma/client';

export class InternalSquadEntity implements InternalSquads {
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

    public createdAt: Date;
    public updatedAt: Date;

    constructor(internalSquad: Partial<InternalSquads>) {
        Object.assign(this, internalSquad);
        return this;
    }
}
