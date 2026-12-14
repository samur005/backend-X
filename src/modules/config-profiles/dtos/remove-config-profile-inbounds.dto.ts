import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { getEndpointDetails } from '@libs/contracts/constants';

export const RemoveConfigProfileInboundsCommand = {
    endpointDetails: getEndpointDetails(
        'actions/remove-inbounds',
        'post',
        'Remove selected profile inbounds and explicitly selected linked hosts',
        { scope: 'remove-inbounds', kind: 'write' },
    ),
};

export class RemoveConfigProfileInboundsDto extends createZodDto(
    z.strictObject({
        profileUuid: z.uuid(),
        expectedUpdatedAt: z.iso.datetime(),
        expectedNodeUuids: z.array(z.uuid()),
        inboundUuids: z
            .array(z.uuid())
            .min(1)
            .refine((ids) => new Set(ids).size === ids.length),
        hosts: z
            .array(
                z.strictObject({
                    uuid: z.uuid(),
                    inboundUuid: z.uuid(),
                    remark: z.string(),
                    address: z.string(),
                    port: z.number().int(),
                }),
            )
            .refine((hosts) => new Set(hosts.map((host) => host.uuid)).size === hosts.length),
    }),
) {}

export class RemoveConfigProfileInboundsResponseDto extends createZodDto(
    z.object({ response: z.object({ isDeleted: z.literal(true) }) }),
) {}
