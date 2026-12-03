import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { INodeTrustTunnelSyncRequest } from '@common/axios/trusttunnel-node.contract';

import { TrustTunnelService } from '../trusttunnel.service';

export class GetTrustTunnelNodePayloadQuery extends Query<INodeTrustTunnelSyncRequest | null> {
    constructor(public readonly nodeUuid: string) {
        super();
    }
}

@QueryHandler(GetTrustTunnelNodePayloadQuery)
export class GetTrustTunnelNodePayloadHandler implements IQueryHandler<GetTrustTunnelNodePayloadQuery> {
    constructor(private readonly trusttunnelService: TrustTunnelService) {}

    async execute(
        query: GetTrustTunnelNodePayloadQuery,
    ): Promise<INodeTrustTunnelSyncRequest | null> {
        return this.trusttunnelService.getNodePayload(query.nodeUuid);
    }
}
