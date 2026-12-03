import { createZodDto } from 'nestjs-zod';

import {
    DeleteMieruInstanceCommand,
    DeleteMieruUserCommand,
    GetMieruCommand,
    GetMieruInstancesCommand,
    GetMieruNodeStatusCommand,
    GetMieruSubscriptionPreviewCommand,
    GetMieruUserLinkCommand,
    GetMieruUsersCommand,
    RestartMieruCommand,
    UpdateMieruCommand,
    UpsertMieruInstanceCommand,
    UpsertMieruUserCommand,
} from '@libs/contracts/commands';

export class GetMieruResponseDto extends createZodDto(GetMieruCommand.ResponseSchema) {}
export class UpdateMieruBodyDto extends createZodDto(UpdateMieruCommand.RequestBodySchema) {}
export class UpdateMieruResponseDto extends createZodDto(UpdateMieruCommand.ResponseSchema) {}
export class GetMieruInstancesResponseDto extends createZodDto(
    GetMieruInstancesCommand.ResponseSchema,
) {}
export class UpsertMieruInstanceBodyDto extends createZodDto(
    UpsertMieruInstanceCommand.RequestBodySchema,
) {}
export class UpsertMieruInstanceResponseDto extends createZodDto(
    UpsertMieruInstanceCommand.ResponseSchema,
) {}
export class DeleteMieruInstanceParamDto extends createZodDto(
    DeleteMieruInstanceCommand.RequestParamSchema,
) {}
export class DeleteMieruInstanceResponseDto extends createZodDto(
    DeleteMieruInstanceCommand.ResponseSchema,
) {}
export class GetMieruUsersResponseDto extends createZodDto(GetMieruUsersCommand.ResponseSchema) {}
export class UpsertMieruUserBodyDto extends createZodDto(
    UpsertMieruUserCommand.RequestBodySchema,
) {}
export class UpsertMieruUserResponseDto extends createZodDto(
    UpsertMieruUserCommand.ResponseSchema,
) {}
export class DeleteMieruUserParamDto extends createZodDto(
    DeleteMieruUserCommand.RequestParamSchema,
) {}
export class DeleteMieruUserResponseDto extends createZodDto(
    DeleteMieruUserCommand.ResponseSchema,
) {}
export class GetMieruUserLinkParamDto extends createZodDto(
    GetMieruUserLinkCommand.RequestParamSchema,
) {}
export class GetMieruUserLinkResponseDto extends createZodDto(
    GetMieruUserLinkCommand.ResponseSchema,
) {}
export class RestartMieruResponseDto extends createZodDto(RestartMieruCommand.ResponseSchema) {}
export class GetMieruNodeStatusResponseDto extends createZodDto(
    GetMieruNodeStatusCommand.ResponseSchema,
) {}
export class GetMieruSubscriptionPreviewResponseDto extends createZodDto(
    GetMieruSubscriptionPreviewCommand.ResponseSchema,
) {}
