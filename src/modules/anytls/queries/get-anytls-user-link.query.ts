import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { AnytlsService } from '../anytls.service';

export class GetAnytlsUserLinkQuery extends Query<string[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetAnytlsUserLinkQuery)
export class GetAnytlsUserLinkHandler implements IQueryHandler<GetAnytlsUserLinkQuery> {
    constructor(private readonly anytlsService: AnytlsService) {}

    async execute(query: GetAnytlsUserLinkQuery): Promise<string[]> {
        return this.anytlsService.getPublicLinksForUser(query.userId);
    }
}
