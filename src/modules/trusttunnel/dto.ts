import { createZodDto } from 'nestjs-zod';

import {
    DeleteTrustTunnelInstanceCommand,
    DeleteTrustTunnelUserCommand,
    GetTrustTunnelCommand,
    GetTrustTunnelInstancesCommand,
    GetTrustTunnelNodeStatusCommand,
    GetTrustTunnelSubscriptionPreviewCommand,
    GetTrustTunnelUserLinkCommand,
    GetTrustTunnelUsersCommand,
    RestartTrustTunnelCommand,
    UpdateTrustTunnelCommand,
    UpsertTrustTunnelInstanceCommand,
    UpsertTrustTunnelUserCommand,
} from '@libs/contracts/commands';

export class GetTrustTunnelResponseDto extends createZodDto(GetTrustTunnelCommand.ResponseSchema) {}
export class UpdateTrustTunnelBodyDto extends createZodDto(
    UpdateTrustTunnelCommand.RequestBodySchema,
) {}
export class UpdateTrustTunnelResponseDto extends createZodDto(
    UpdateTrustTunnelCommand.ResponseSchema,
) {}
export class GetTrustTunnelInstancesResponseDto extends createZodDto(
    GetTrustTunnelInstancesCommand.ResponseSchema,
) {}
export class UpsertTrustTunnelInstanceBodyDto extends createZodDto(
    UpsertTrustTunnelInstanceCommand.RequestBodySchema,
) {}
export class UpsertTrustTunnelInstanceResponseDto extends createZodDto(
    UpsertTrustTunnelInstanceCommand.ResponseSchema,
) {}
export class DeleteTrustTunnelInstanceParamDto extends createZodDto(
    DeleteTrustTunnelInstanceCommand.RequestParamSchema,
) {}
export class DeleteTrustTunnelInstanceResponseDto extends createZodDto(
    DeleteTrustTunnelInstanceCommand.ResponseSchema,
) {}
export class GetTrustTunnelUsersResponseDto extends createZodDto(
    GetTrustTunnelUsersCommand.ResponseSchema,
) {}
export class UpsertTrustTunnelUserBodyDto extends createZodDto(
    UpsertTrustTunnelUserCommand.RequestBodySchema,
) {}
export class UpsertTrustTunnelUserResponseDto extends createZodDto(
    UpsertTrustTunnelUserCommand.ResponseSchema,
) {}
export class DeleteTrustTunnelUserParamDto extends createZodDto(
    DeleteTrustTunnelUserCommand.RequestParamSchema,
) {}
export class DeleteTrustTunnelUserResponseDto extends createZodDto(
    DeleteTrustTunnelUserCommand.ResponseSchema,
) {}
export class GetTrustTunnelUserLinkParamDto extends createZodDto(
    GetTrustTunnelUserLinkCommand.RequestParamSchema,
) {}
export class GetTrustTunnelUserLinkResponseDto extends createZodDto(
    GetTrustTunnelUserLinkCommand.ResponseSchema,
) {}
export class RestartTrustTunnelResponseDto extends createZodDto(
    RestartTrustTunnelCommand.ResponseSchema,
) {}
export class GetTrustTunnelNodeStatusResponseDto extends createZodDto(
    GetTrustTunnelNodeStatusCommand.ResponseSchema,
) {}
export class GetTrustTunnelSubscriptionPreviewResponseDto extends createZodDto(
    GetTrustTunnelSubscriptionPreviewCommand.ResponseSchema,
) {}
