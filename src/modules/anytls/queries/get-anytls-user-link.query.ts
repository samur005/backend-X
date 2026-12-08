import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';

import { AnytlsService } from '../anytls.service';

export class GetAnytlsUserLinkQuery extends Query<IOrderedSubscriptionEntry[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetAnytlsUserLinkQuery)
export class GetAnytlsUserLinkHandler implements IQueryHandler<GetAnytlsUserLinkQuery> {
    constructor(private readonly anytlsService: AnytlsService) {}

    async execute(query: GetAnytlsUserLinkQuery): Promise<IOrderedSubscriptionEntry[]> {
        return this.anytlsService.getPublicLinkEntriesForUser(query.userId);
    }
}
