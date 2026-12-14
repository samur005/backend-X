import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { INodeSingboxSyncRequest } from '@common/axios/singbox-node.contract';

import { AnytlsService } from '../anytls.service';

export class GetAnytlsNodePayloadQuery extends Query<INodeSingboxSyncRequest | null> {
    constructor(public readonly nodeUuid: string) {
        super();
    }
}

@QueryHandler(GetAnytlsNodePayloadQuery)
export class GetAnytlsNodePayloadHandler implements IQueryHandler<GetAnytlsNodePayloadQuery> {
    constructor(private readonly anytlsService: AnytlsService) {}

    async execute(query: GetAnytlsNodePayloadQuery): Promise<INodeSingboxSyncRequest | null> {
        return this.anytlsService.getNodePayload(query.nodeUuid);
    }
}
