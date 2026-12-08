import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';

import { MieruService } from '../mieru.service';

export class GetMieruUserLinkQuery extends Query<IOrderedSubscriptionEntry[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetMieruUserLinkQuery)
export class GetMieruUserLinkHandler implements IQueryHandler<GetMieruUserLinkQuery> {
    constructor(private readonly mieruService: MieruService) {}

    async execute(query: GetMieruUserLinkQuery): Promise<IOrderedSubscriptionEntry[]> {
        return this.mieruService.getPublicLinkEntriesForUser(query.userId);
    }
}
