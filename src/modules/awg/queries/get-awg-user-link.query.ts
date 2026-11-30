import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { AwgService } from '../awg.service';

export class GetAwgUserLinkQuery extends Query<string[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetAwgUserLinkQuery)
export class GetAwgUserLinkHandler implements IQueryHandler<GetAwgUserLinkQuery> {
    constructor(private readonly awgService: AwgService) {}

    async execute(query: GetAwgUserLinkQuery): Promise<string[]> {
        return this.awgService.getPublicLinksForUser(query.userId);
    }
}
