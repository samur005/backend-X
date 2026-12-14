import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { IOrderedSubscriptionEntry } from '@common/utils/subscription-order/subscription-order.util';

import { OlcrtcService } from '../olcrtc.service';

export class GetOlcrtcUserLinksQuery extends Query<IOrderedSubscriptionEntry[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetOlcrtcUserLinksQuery)
export class GetOlcrtcUserLinksHandler implements IQueryHandler<GetOlcrtcUserLinksQuery> {
    constructor(private readonly olcrtcService: OlcrtcService) {}

    async execute(query: GetOlcrtcUserLinksQuery): Promise<IOrderedSubscriptionEntry[]> {
        return this.olcrtcService.getPublicLinkEntriesForUser(query.userId);
    }
}
