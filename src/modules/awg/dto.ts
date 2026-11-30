import { createZodDto } from 'nestjs-zod';

import {
    DeleteAwgInstanceCommand,
    DeleteAwgUserCommand,
    GenerateAwgObfuscationCommand,
    GetAwgCommand,
    GetAwgInstancesCommand,
    GetAwgNodeStatusCommand,
    GetAwgSubscriptionPreviewCommand,
    GetAwgUserLinkCommand,
    GetAwgUsersCommand,
    RestartAwgCommand,
    UpdateAwgCommand,
    UpsertAwgInstanceCommand,
    UpsertAwgUserCommand,
} from '@libs/contracts/commands';

export class GetAwgResponseDto extends createZodDto(GetAwgCommand.ResponseSchema) {}
export class UpdateAwgBodyDto extends createZodDto(UpdateAwgCommand.RequestBodySchema) {}
export class UpdateAwgResponseDto extends createZodDto(UpdateAwgCommand.ResponseSchema) {}
export class GetAwgInstancesResponseDto extends createZodDto(
    GetAwgInstancesCommand.ResponseSchema,
) {}
export class UpsertAwgInstanceBodyDto extends createZodDto(
    UpsertAwgInstanceCommand.RequestBodySchema,
) {}
export class UpsertAwgInstanceResponseDto extends createZodDto(
    UpsertAwgInstanceCommand.ResponseSchema,
) {}
export class DeleteAwgInstanceParamDto extends createZodDto(
    DeleteAwgInstanceCommand.RequestParamSchema,
) {}
export class DeleteAwgInstanceResponseDto extends createZodDto(
    DeleteAwgInstanceCommand.ResponseSchema,
) {}
export class GenerateAwgObfuscationBodyDto extends createZodDto(
    GenerateAwgObfuscationCommand.RequestBodySchema,
) {}
export class GenerateAwgObfuscationResponseDto extends createZodDto(
    GenerateAwgObfuscationCommand.ResponseSchema,
) {}
export class GetAwgUsersResponseDto extends createZodDto(GetAwgUsersCommand.ResponseSchema) {}
export class UpsertAwgUserBodyDto extends createZodDto(UpsertAwgUserCommand.RequestBodySchema) {}
export class UpsertAwgUserResponseDto extends createZodDto(UpsertAwgUserCommand.ResponseSchema) {}
export class DeleteAwgUserParamDto extends createZodDto(DeleteAwgUserCommand.RequestParamSchema) {}
export class DeleteAwgUserResponseDto extends createZodDto(DeleteAwgUserCommand.ResponseSchema) {}
export class GetAwgUserLinkParamDto extends createZodDto(
    GetAwgUserLinkCommand.RequestParamSchema,
) {}
export class GetAwgUserLinkResponseDto extends createZodDto(GetAwgUserLinkCommand.ResponseSchema) {}
export class RestartAwgResponseDto extends createZodDto(RestartAwgCommand.ResponseSchema) {}
export class GetAwgNodeStatusResponseDto extends createZodDto(
    GetAwgNodeStatusCommand.ResponseSchema,
) {}
export class GetAwgSubscriptionPreviewResponseDto extends createZodDto(
    GetAwgSubscriptionPreviewCommand.ResponseSchema,
) {}
