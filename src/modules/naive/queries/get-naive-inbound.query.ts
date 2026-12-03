import { Query } from '@nestjs/cqrs';

import type { INodeSingboxNaiveInbound } from '@common/axios/singbox-node.contract';

/**
 * The naive section of a node's sing-box payload (null: naive is off or has
 * no inbound there). Kept free of service imports, so the AnyTLS module can
 * ask for it without an import cycle.
 */
export class GetNaiveInboundQuery extends Query<INodeSingboxNaiveInbound | null> {
    constructor(public readonly nodeUuid: string) {
        super();
    }
}
