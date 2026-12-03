import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { TrustTunnelService } from '../trusttunnel.service';

export class GetTrustTunnelUserLinkQuery extends Query<string[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetTrustTunnelUserLinkQuery)
export class GetTrustTunnelUserLinkHandler implements IQueryHandler<GetTrustTunnelUserLinkQuery> {
    constructor(private readonly trusttunnelService: TrustTunnelService) {}

    async execute(query: GetTrustTunnelUserLinkQuery): Promise<string[]> {
        return this.trusttunnelService.getPublicLinksForUser(query.userId);
    }
}
