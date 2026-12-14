import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { INodeAwgSyncRequest } from '@common/axios/awg-node.contract';

import { AwgService } from '../awg.service';

export class GetAwgNodePayloadQuery extends Query<INodeAwgSyncRequest | null> {
    constructor(public readonly nodeUuid: string) {
        super();
    }
}

@QueryHandler(GetAwgNodePayloadQuery)
export class GetAwgNodePayloadHandler implements IQueryHandler<GetAwgNodePayloadQuery> {
    constructor(private readonly awgService: AwgService) {}

    async execute(query: GetAwgNodePayloadQuery): Promise<INodeAwgSyncRequest | null> {
        return this.awgService.getNodePayload(query.nodeUuid);
    }
}
