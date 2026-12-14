import { createZodDto } from 'nestjs-zod';

import {
    DeleteNaiveInstanceCommand,
    DeleteNaiveUserCommand,
    GetNaiveCommand,
    GetNaiveInstancesCommand,
    GetNaiveNodeStatusCommand,
    GetNaiveSubscriptionPreviewCommand,
    GetNaiveUserLinkCommand,
    GetNaiveUsersCommand,
    RestartNaiveCommand,
    UpdateNaiveCommand,
    UpsertNaiveInstanceCommand,
    UpsertNaiveUserCommand,
} from '@libs/contracts/commands';

export class GetNaiveResponseDto extends createZodDto(GetNaiveCommand.ResponseSchema) {}
export class UpdateNaiveBodyDto extends createZodDto(UpdateNaiveCommand.RequestBodySchema) {}
export class UpdateNaiveResponseDto extends createZodDto(UpdateNaiveCommand.ResponseSchema) {}
export class GetNaiveInstancesResponseDto extends createZodDto(
    GetNaiveInstancesCommand.ResponseSchema,
) {}
export class UpsertNaiveInstanceBodyDto extends createZodDto(
    UpsertNaiveInstanceCommand.RequestBodySchema,
) {}
export class UpsertNaiveInstanceResponseDto extends createZodDto(
    UpsertNaiveInstanceCommand.ResponseSchema,
) {}
export class DeleteNaiveInstanceParamDto extends createZodDto(
    DeleteNaiveInstanceCommand.RequestParamSchema,
) {}
export class DeleteNaiveInstanceResponseDto extends createZodDto(
    DeleteNaiveInstanceCommand.ResponseSchema,
) {}
export class GetNaiveUsersResponseDto extends createZodDto(GetNaiveUsersCommand.ResponseSchema) {}
export class UpsertNaiveUserBodyDto extends createZodDto(
    UpsertNaiveUserCommand.RequestBodySchema,
) {}
export class UpsertNaiveUserResponseDto extends createZodDto(
    UpsertNaiveUserCommand.ResponseSchema,
) {}
export class DeleteNaiveUserParamDto extends createZodDto(
    DeleteNaiveUserCommand.RequestParamSchema,
) {}
export class DeleteNaiveUserResponseDto extends createZodDto(
    DeleteNaiveUserCommand.ResponseSchema,
) {}
export class GetNaiveUserLinkParamDto extends createZodDto(
    GetNaiveUserLinkCommand.RequestParamSchema,
) {}
export class GetNaiveUserLinkResponseDto extends createZodDto(
    GetNaiveUserLinkCommand.ResponseSchema,
) {}
export class RestartNaiveResponseDto extends createZodDto(RestartNaiveCommand.ResponseSchema) {}
export class GetNaiveNodeStatusResponseDto extends createZodDto(
    GetNaiveNodeStatusCommand.ResponseSchema,
) {}
export class GetNaiveSubscriptionPreviewResponseDto extends createZodDto(
    GetNaiveSubscriptionPreviewCommand.ResponseSchema,
) {}
