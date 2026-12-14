import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';

import type { INodeSingboxNaiveInbound } from '@common/axios/singbox-node.contract';

import { NaiveService } from '../naive.service';
import { GetNaiveInboundQuery } from './get-naive-inbound.query';

@QueryHandler(GetNaiveInboundQuery)
export class GetNaiveInboundHandler implements IQueryHandler<GetNaiveInboundQuery> {
    constructor(private readonly naiveService: NaiveService) {}

    async execute(query: GetNaiveInboundQuery): Promise<INodeSingboxNaiveInbound | null> {
        return this.naiveService.getNodeInbound(query.nodeUuid);
    }
}
