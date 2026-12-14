import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { INodeOlcrtcSyncRequest } from '@common/axios/olcrtc-node.contract';

import { OlcrtcService } from '../olcrtc.service';

export class GetOlcrtcNodePayloadQuery extends Query<INodeOlcrtcSyncRequest | null> {
    constructor(public readonly nodeUuid: string) {
        super();
    }
}

@QueryHandler(GetOlcrtcNodePayloadQuery)
export class GetOlcrtcNodePayloadHandler implements IQueryHandler<GetOlcrtcNodePayloadQuery> {
    constructor(private readonly olcrtcService: OlcrtcService) {}

    async execute(query: GetOlcrtcNodePayloadQuery): Promise<INodeOlcrtcSyncRequest | null> {
        return this.olcrtcService.getNodePayload(query.nodeUuid);
    }
}
