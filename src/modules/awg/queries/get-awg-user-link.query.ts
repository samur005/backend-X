import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';

import { AwgService } from '../awg.service';

export class GetAwgUserLinkQuery extends Query<IOrderedSubscriptionEntry[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetAwgUserLinkQuery)
export class GetAwgUserLinkHandler implements IQueryHandler<GetAwgUserLinkQuery> {
    constructor(private readonly awgService: AwgService) {}

    async execute(query: GetAwgUserLinkQuery): Promise<IOrderedSubscriptionEntry[]> {
        return this.awgService.getPublicLinkEntriesForUser(query.userId);
    }
}
