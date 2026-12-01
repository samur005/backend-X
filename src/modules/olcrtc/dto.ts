import { createZodDto } from 'nestjs-zod';

import {
    CreateOlcrtcServerCommand,
    DeleteOlcrtcServerCommand,
    GenerateOlcrtcKeysCommand,
    GenerateOlcrtcRoomCommand,
    GetOlcrtcCommand,
    GetOlcrtcServersCommand,
    GetOlcrtcServerStatusCommand,
    GetOlcrtcUserLinksCommand,
    GetOlcrtcUsersCommand,
    SyncOlcrtcCommand,
    UpdateOlcrtcCommand,
    UpdateOlcrtcServerCommand,
    UpdateOlcrtcUserCommand,
} from '@libs/contracts/commands';

export class GetOlcrtcResponseDto extends createZodDto(GetOlcrtcCommand.ResponseSchema) {}
export class UpdateOlcrtcBodyDto extends createZodDto(UpdateOlcrtcCommand.RequestBodySchema) {}
export class UpdateOlcrtcResponseDto extends createZodDto(UpdateOlcrtcCommand.ResponseSchema) {}
export class GetOlcrtcServersResponseDto extends createZodDto(
    GetOlcrtcServersCommand.ResponseSchema,
) {}
export class CreateOlcrtcServerBodyDto extends createZodDto(
    CreateOlcrtcServerCommand.RequestBodySchema,
) {}
export class CreateOlcrtcServerResponseDto extends createZodDto(
    CreateOlcrtcServerCommand.ResponseSchema,
) {}
export class UpdateOlcrtcServerParamDto extends createZodDto(
    UpdateOlcrtcServerCommand.RequestParamSchema,
) {}
export class UpdateOlcrtcServerBodyDto extends createZodDto(
    UpdateOlcrtcServerCommand.RequestBodySchema,
) {}
export class UpdateOlcrtcServerResponseDto extends createZodDto(
    UpdateOlcrtcServerCommand.ResponseSchema,
) {}
export class DeleteOlcrtcServerParamDto extends createZodDto(
    DeleteOlcrtcServerCommand.RequestParamSchema,
) {}
export class DeleteOlcrtcServerResponseDto extends createZodDto(
    DeleteOlcrtcServerCommand.ResponseSchema,
) {}
export class GenerateOlcrtcRoomParamDto extends createZodDto(
    GenerateOlcrtcRoomCommand.RequestParamSchema,
) {}
export class GenerateOlcrtcRoomBodyDto extends createZodDto(
    GenerateOlcrtcRoomCommand.RequestBodySchema,
) {}
export class GenerateOlcrtcRoomResponseDto extends createZodDto(
    GenerateOlcrtcRoomCommand.ResponseSchema,
) {}
export class GetOlcrtcServerStatusParamDto extends createZodDto(
    GetOlcrtcServerStatusCommand.RequestParamSchema,
) {}
export class GetOlcrtcServerStatusResponseDto extends createZodDto(
    GetOlcrtcServerStatusCommand.ResponseSchema,
) {}
export class SyncOlcrtcResponseDto extends createZodDto(SyncOlcrtcCommand.ResponseSchema) {}
export class GetOlcrtcUsersQueryDto extends createZodDto(
    GetOlcrtcUsersCommand.RequestQuerySchema,
) {}
export class GetOlcrtcUsersResponseDto extends createZodDto(GetOlcrtcUsersCommand.ResponseSchema) {}
export class GenerateOlcrtcKeysBodyDto extends createZodDto(
    GenerateOlcrtcKeysCommand.RequestBodySchema,
) {}
export class GenerateOlcrtcKeysResponseDto extends createZodDto(
    GenerateOlcrtcKeysCommand.ResponseSchema,
) {}
export class UpdateOlcrtcUserParamDto extends createZodDto(
    UpdateOlcrtcUserCommand.RequestParamSchema,
) {}
export class UpdateOlcrtcUserBodyDto extends createZodDto(
    UpdateOlcrtcUserCommand.RequestBodySchema,
) {}
export class UpdateOlcrtcUserResponseDto extends createZodDto(
    UpdateOlcrtcUserCommand.ResponseSchema,
) {}
export class GetOlcrtcUserLinksParamDto extends createZodDto(
    GetOlcrtcUserLinksCommand.RequestParamSchema,
) {}
export class GetOlcrtcUserLinksResponseDto extends createZodDto(
    GetOlcrtcUserLinksCommand.ResponseSchema,
) {}
