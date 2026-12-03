import { MIERU_CONTROLLER, CONTROLLERS_INFO } from '@contract/api';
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

import {
    DeleteMieruInstanceParamDto,
    DeleteMieruInstanceResponseDto,
    DeleteMieruUserParamDto,
    DeleteMieruUserResponseDto,
    GetMieruInstancesResponseDto,
    GetMieruNodeStatusResponseDto,
    GetMieruResponseDto,
    GetMieruSubscriptionPreviewResponseDto,
    GetMieruUserLinkParamDto,
    GetMieruUserLinkResponseDto,
    GetMieruUsersResponseDto,
    RestartMieruResponseDto,
    UpdateMieruBodyDto,
    UpdateMieruResponseDto,
    UpsertMieruInstanceBodyDto,
    UpsertMieruInstanceResponseDto,
    UpsertMieruUserBodyDto,
    UpsertMieruUserResponseDto,
} from './dto';
import { MieruService } from './mieru.service';

@ApiBearerAuth('Authorization')
@ApiTags(CONTROLLERS_INFO.MIERU.tag)
@Roles(ROLE.ADMIN)
@UseGuards(JwtDefaultGuard, RolesGuard)
@UseFilters(HttpExceptionFilter)
@Controller(MIERU_CONTROLLER)
export class MieruController {
    constructor(private readonly mieruService: MieruService) {}

    @Endpoint({ command: GetMieruCommand, httpCode: HttpStatus.OK, type: GetMieruResponseDto })
    async getView(): Promise<GetMieruResponseDto> {
        return { response: errorHandler(await this.mieruService.getView()) };
    }

    @Endpoint({
        command: UpdateMieruCommand,
        httpCode: HttpStatus.OK,
        type: UpdateMieruResponseDto,
    })
    async update(@Body() body: UpdateMieruBodyDto): Promise<UpdateMieruResponseDto> {
        return { response: errorHandler(await this.mieruService.updateSettings(body)) };
    }

    @Endpoint({
        command: GetMieruInstancesCommand,
        httpCode: HttpStatus.OK,
        type: GetMieruInstancesResponseDto,
    })
    async listInstances(): Promise<GetMieruInstancesResponseDto> {
        return { response: errorHandler(await this.mieruService.listInstances()) };
    }

    @Endpoint({
        command: UpsertMieruInstanceCommand,
        httpCode: HttpStatus.OK,
        type: UpsertMieruInstanceResponseDto,
    })
    async upsertInstance(
        @Body() body: UpsertMieruInstanceBodyDto,
    ): Promise<UpsertMieruInstanceResponseDto> {
        return { response: errorHandler(await this.mieruService.upsertInstance(body)) };
    }

    @Endpoint({
        command: DeleteMieruInstanceCommand,
        httpCode: HttpStatus.OK,
        type: DeleteMieruInstanceResponseDto,
    })
    async deleteInstance(
        @Param() param: DeleteMieruInstanceParamDto,
    ): Promise<DeleteMieruInstanceResponseDto> {
        return { response: errorHandler(await this.mieruService.deleteInstance(param.nodeUuid)) };
    }

    @Endpoint({
        command: GetMieruUsersCommand,
        httpCode: HttpStatus.OK,
        type: GetMieruUsersResponseDto,
    })
    async listUsers(): Promise<GetMieruUsersResponseDto> {
        return { response: errorHandler(await this.mieruService.listUsers()) };
    }

    @Endpoint({
        command: UpsertMieruUserCommand,
        httpCode: HttpStatus.OK,
        type: UpsertMieruUserResponseDto,
    })
    async upsertUser(@Body() body: UpsertMieruUserBodyDto): Promise<UpsertMieruUserResponseDto> {
        return { response: errorHandler(await this.mieruService.upsertUser(body)) };
    }

    @Endpoint({
        command: DeleteMieruUserCommand,
        httpCode: HttpStatus.OK,
        type: DeleteMieruUserResponseDto,
    })
    async deleteUser(@Param() param: DeleteMieruUserParamDto): Promise<DeleteMieruUserResponseDto> {
        return { response: errorHandler(await this.mieruService.deleteUser(param.userId)) };
    }

    @Endpoint({
        command: GetMieruUserLinkCommand,
        httpCode: HttpStatus.OK,
        type: GetMieruUserLinkResponseDto,
    })
    async userLink(@Param() param: GetMieruUserLinkParamDto): Promise<GetMieruUserLinkResponseDto> {
        return { response: errorHandler(await this.mieruService.getUserLink(param.userId)) };
    }

    @Endpoint({
        command: RestartMieruCommand,
        httpCode: HttpStatus.OK,
        type: RestartMieruResponseDto,
    })
    async restart(): Promise<RestartMieruResponseDto> {
        return { response: errorHandler(await this.mieruService.restartAndStatus()) };
    }

    @Endpoint({
        command: GetMieruNodeStatusCommand,
        httpCode: HttpStatus.OK,
        type: GetMieruNodeStatusResponseDto,
    })
    async nodeStatus(): Promise<GetMieruNodeStatusResponseDto> {
        return { response: errorHandler(await this.mieruService.nodeStatuses()) };
    }

    @Endpoint({
        command: GetMieruSubscriptionPreviewCommand,
        httpCode: HttpStatus.OK,
        type: GetMieruSubscriptionPreviewResponseDto,
    })
    async subscriptionPreview(): Promise<GetMieruSubscriptionPreviewResponseDto> {
        return { response: errorHandler(await this.mieruService.getAdminSubscriptionPreview()) };
    }
}
