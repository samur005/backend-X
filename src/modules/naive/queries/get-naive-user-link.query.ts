import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { NaiveService } from '../naive.service';

export class GetNaiveUserLinkQuery extends Query<string[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetNaiveUserLinkQuery)
export class GetNaiveUserLinkHandler implements IQueryHandler<GetNaiveUserLinkQuery> {
    constructor(private readonly naiveService: NaiveService) {}

    async execute(query: GetNaiveUserLinkQuery): Promise<string[]> {
        return this.naiveService.getPublicLinksForUser(query.userId);
    }
}
