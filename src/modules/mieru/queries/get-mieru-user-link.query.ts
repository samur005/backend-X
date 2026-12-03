import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { MieruService } from '../mieru.service';

export class GetMieruUserLinkQuery extends Query<string[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetMieruUserLinkQuery)
export class GetMieruUserLinkHandler implements IQueryHandler<GetMieruUserLinkQuery> {
    constructor(private readonly mieruService: MieruService) {}

    async execute(query: GetMieruUserLinkQuery): Promise<string[]> {
        return this.mieruService.getPublicLinksForUser(query.userId);
    }
}
