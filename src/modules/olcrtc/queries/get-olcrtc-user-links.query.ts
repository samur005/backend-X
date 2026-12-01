import { IQueryHandler, Query, QueryHandler } from '@nestjs/cqrs';

import { OlcrtcService } from '../olcrtc.service';

export class GetOlcrtcUserLinksQuery extends Query<string[]> {
    constructor(public readonly userId: bigint) {
        super();
    }
}

@QueryHandler(GetOlcrtcUserLinksQuery)
export class GetOlcrtcUserLinksHandler implements IQueryHandler<GetOlcrtcUserLinksQuery> {
    constructor(private readonly olcrtcService: OlcrtcService) {}

    async execute(query: GetOlcrtcUserLinksQuery): Promise<string[]> {
        return this.olcrtcService.getPublicLinksForUser(query.userId);
    }
}
