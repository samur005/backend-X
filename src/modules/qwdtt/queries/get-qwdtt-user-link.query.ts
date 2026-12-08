import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';

import { QwdttService } from '../qwdtt.service';

export class GetQwdttUserLinkQuery extends Query<IOrderedSubscriptionEntry[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetQwdttUserLinkQuery)
export class GetQwdttUserLinkHandler implements IQueryHandler<GetQwdttUserLinkQuery> {
    constructor(private readonly qwdttService: QwdttService) {}

    async execute(query: GetQwdttUserLinkQuery): Promise<IOrderedSubscriptionEntry[]> {
        return this.qwdttService.getPublicLinkEntriesForUser(query.userId);
    }
}
