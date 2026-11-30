import { AWG_CONTROLLER, CONTROLLERS_INFO } from '@contract/api';
import { ROLE } from '@contract/constants';

import { Body, Controller, HttpStatus, Param, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Endpoint } from '@common/decorators/base-endpoint';
import { Roles } from '@common/decorators/roles/roles';
import { HttpExceptionFilter } from '@common/exception/http-exception.filter';
import { JwtDefaultGuard } from '@common/guards/jwt-guards/def-jwt-guard';
import { RolesGuard } from '@common/guards/roles';
import { errorHandler } from '@common/helpers/error-handler.helper';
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

import { AwgService } from './awg.service';
import {
    DeleteAwgInstanceParamDto,
    DeleteAwgInstanceResponseDto,
    DeleteAwgUserParamDto,
    DeleteAwgUserResponseDto,
    GenerateAwgObfuscationBodyDto,
    GenerateAwgObfuscationResponseDto,
    GetAwgInstancesResponseDto,
    GetAwgNodeStatusResponseDto,
    GetAwgResponseDto,
    GetAwgSubscriptionPreviewResponseDto,
    GetAwgUserLinkParamDto,
    GetAwgUserLinkResponseDto,
    GetAwgUsersResponseDto,
    RestartAwgResponseDto,
    UpdateAwgBodyDto,
    UpdateAwgResponseDto,
    UpsertAwgInstanceBodyDto,
    UpsertAwgInstanceResponseDto,
    UpsertAwgUserBodyDto,
    UpsertAwgUserResponseDto,
} from './dto';

@ApiBearerAuth('Authorization')
@ApiTags(CONTROLLERS_INFO.AWG.tag)
@Roles(ROLE.ADMIN)
@UseGuards(JwtDefaultGuard, RolesGuard)
@UseFilters(HttpExceptionFilter)
@Controller(AWG_CONTROLLER)
export class AwgController {
    constructor(private readonly awgService: AwgService) {}

    @Endpoint({ command: GetAwgCommand, httpCode: HttpStatus.OK, type: GetAwgResponseDto })
    async getView(): Promise<GetAwgResponseDto> {
        return { response: errorHandler(await this.awgService.getView()) };
    }

    @Endpoint({ command: UpdateAwgCommand, httpCode: HttpStatus.OK, type: UpdateAwgResponseDto })
    async update(@Body() body: UpdateAwgBodyDto): Promise<UpdateAwgResponseDto> {
        return { response: errorHandler(await this.awgService.updateSettings(body)) };
    }

    @Endpoint({
        command: GetAwgInstancesCommand,
        httpCode: HttpStatus.OK,
        type: GetAwgInstancesResponseDto,
    })
    async listInstances(): Promise<GetAwgInstancesResponseDto> {
        return { response: errorHandler(await this.awgService.listInstances()) };
    }

    @Endpoint({
        command: UpsertAwgInstanceCommand,
        httpCode: HttpStatus.OK,
        type: UpsertAwgInstanceResponseDto,
    })
    async upsertInstance(
        @Body() body: UpsertAwgInstanceBodyDto,
    ): Promise<UpsertAwgInstanceResponseDto> {
        return { response: errorHandler(await this.awgService.upsertInstance(body)) };
    }

    @Endpoint({
        command: DeleteAwgInstanceCommand,
        httpCode: HttpStatus.OK,
        type: DeleteAwgInstanceResponseDto,
    })
    async deleteInstance(
        @Param() param: DeleteAwgInstanceParamDto,
    ): Promise<DeleteAwgInstanceResponseDto> {
        return { response: errorHandler(await this.awgService.deleteInstance(param.nodeUuid)) };
    }

    @Endpoint({
        command: GenerateAwgObfuscationCommand,
        httpCode: HttpStatus.OK,
        type: GenerateAwgObfuscationResponseDto,
    })
    async generateObfuscation(
        @Body() body: GenerateAwgObfuscationBodyDto,
    ): Promise<GenerateAwgObfuscationResponseDto> {
        return { response: errorHandler(this.awgService.generateObfuscationFor(body.version)) };
    }

    @Endpoint({
        command: GetAwgUsersCommand,
        httpCode: HttpStatus.OK,
        type: GetAwgUsersResponseDto,
    })
    async listUsers(): Promise<GetAwgUsersResponseDto> {
        return { response: errorHandler(await this.awgService.listUsers()) };
    }

    @Endpoint({
        command: UpsertAwgUserCommand,
        httpCode: HttpStatus.OK,
        type: UpsertAwgUserResponseDto,
    })
    async upsertUser(@Body() body: UpsertAwgUserBodyDto): Promise<UpsertAwgUserResponseDto> {
        return { response: errorHandler(await this.awgService.upsertUser(body)) };
    }

    @Endpoint({
        command: DeleteAwgUserCommand,
        httpCode: HttpStatus.OK,
        type: DeleteAwgUserResponseDto,
    })
    async deleteUser(@Param() param: DeleteAwgUserParamDto): Promise<DeleteAwgUserResponseDto> {
        return { response: errorHandler(await this.awgService.deleteUser(Number(param.userId))) };
    }

    @Endpoint({
        command: GetAwgUserLinkCommand,
        httpCode: HttpStatus.OK,
        type: GetAwgUserLinkResponseDto,
    })
    async userLink(@Param() param: GetAwgUserLinkParamDto): Promise<GetAwgUserLinkResponseDto> {
        return { response: errorHandler(await this.awgService.getUserLink(Number(param.userId))) };
    }

    @Endpoint({ command: RestartAwgCommand, httpCode: HttpStatus.OK, type: RestartAwgResponseDto })
    async restart(): Promise<RestartAwgResponseDto> {
        return { response: errorHandler(await this.awgService.restartAndStatus()) };
    }

    @Endpoint({
        command: GetAwgNodeStatusCommand,
        httpCode: HttpStatus.OK,
        type: GetAwgNodeStatusResponseDto,
    })
    async nodeStatus(): Promise<GetAwgNodeStatusResponseDto> {
        return { response: errorHandler(await this.awgService.nodeStatuses()) };
    }

    @Endpoint({
        command: GetAwgSubscriptionPreviewCommand,
        httpCode: HttpStatus.OK,
        type: GetAwgSubscriptionPreviewResponseDto,
    })
    async subscriptionPreview(): Promise<GetAwgSubscriptionPreviewResponseDto> {
        return { response: errorHandler(await this.awgService.getAdminSubscriptionPreview()) };
    }
}
