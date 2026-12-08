import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';

import { NaiveService } from '../naive.service';

export class GetNaiveUserLinkQuery extends Query<IOrderedSubscriptionEntry[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetNaiveUserLinkQuery)
export class GetNaiveUserLinkHandler implements IQueryHandler<GetNaiveUserLinkQuery> {
    constructor(private readonly naiveService: NaiveService) {}

    async execute(query: GetNaiveUserLinkQuery): Promise<IOrderedSubscriptionEntry[]> {
        return this.naiveService.getPublicLinkEntriesForUser(query.userId);
    }
}
