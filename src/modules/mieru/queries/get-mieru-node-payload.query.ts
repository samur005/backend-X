import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { INodeMieruSyncRequest } from '@common/axios/mieru-node.contract';

import { MieruService } from '../mieru.service';

export class GetMieruNodePayloadQuery extends Query<INodeMieruSyncRequest | null> {
    constructor(public readonly nodeUuid: string) {
        super();
    }
}

@QueryHandler(GetMieruNodePayloadQuery)
export class GetMieruNodePayloadHandler implements IQueryHandler<GetMieruNodePayloadQuery> {
    constructor(private readonly mieruService: MieruService) {}

    async execute(query: GetMieruNodePayloadQuery): Promise<INodeMieruSyncRequest | null> {
        return this.mieruService.getNodePayload(query.nodeUuid);
    }
}
