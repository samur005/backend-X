import { createZodDto } from 'nestjs-zod';

import {
    DeleteAnytlsInstanceCommand,
    DeleteAnytlsUserCommand,
    GetAnytlsCommand,
    GetAnytlsInstancesCommand,
    GetAnytlsNodeStatusCommand,
    GetAnytlsSubscriptionPreviewCommand,
    GetAnytlsUserLinkCommand,
    GetAnytlsUsersCommand,
    RestartAnytlsCommand,
    UpdateAnytlsCommand,
    UpsertAnytlsInstanceCommand,
    UpsertAnytlsUserCommand,
} from '@libs/contracts/commands';

export class GetAnytlsResponseDto extends createZodDto(GetAnytlsCommand.ResponseSchema) {}
export class UpdateAnytlsBodyDto extends createZodDto(UpdateAnytlsCommand.RequestBodySchema) {}
export class UpdateAnytlsResponseDto extends createZodDto(UpdateAnytlsCommand.ResponseSchema) {}
export class GetAnytlsInstancesResponseDto extends createZodDto(
    GetAnytlsInstancesCommand.ResponseSchema,
) {}
export class UpsertAnytlsInstanceBodyDto extends createZodDto(
    UpsertAnytlsInstanceCommand.RequestBodySchema,
) {}
export class UpsertAnytlsInstanceResponseDto extends createZodDto(
    UpsertAnytlsInstanceCommand.ResponseSchema,
) {}
export class DeleteAnytlsInstanceParamDto extends createZodDto(
    DeleteAnytlsInstanceCommand.RequestParamSchema,
) {}
export class DeleteAnytlsInstanceResponseDto extends createZodDto(
    DeleteAnytlsInstanceCommand.ResponseSchema,
) {}
export class GetAnytlsUsersResponseDto extends createZodDto(GetAnytlsUsersCommand.ResponseSchema) {}
export class UpsertAnytlsUserBodyDto extends createZodDto(
    UpsertAnytlsUserCommand.RequestBodySchema,
) {}
export class UpsertAnytlsUserResponseDto extends createZodDto(
    UpsertAnytlsUserCommand.ResponseSchema,
) {}
export class DeleteAnytlsUserParamDto extends createZodDto(
    DeleteAnytlsUserCommand.RequestParamSchema,
) {}
export class DeleteAnytlsUserResponseDto extends createZodDto(
    DeleteAnytlsUserCommand.ResponseSchema,
) {}
export class GetAnytlsUserLinkParamDto extends createZodDto(
    GetAnytlsUserLinkCommand.RequestParamSchema,
) {}
export class GetAnytlsUserLinkResponseDto extends createZodDto(
    GetAnytlsUserLinkCommand.ResponseSchema,
) {}
export class RestartAnytlsResponseDto extends createZodDto(RestartAnytlsCommand.ResponseSchema) {}
export class GetAnytlsNodeStatusResponseDto extends createZodDto(
    GetAnytlsNodeStatusCommand.ResponseSchema,
) {}
export class GetAnytlsSubscriptionPreviewResponseDto extends createZodDto(
    GetAnytlsSubscriptionPreviewCommand.ResponseSchema,
) {}
