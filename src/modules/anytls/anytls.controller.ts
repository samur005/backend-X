import { ANYTLS_CONTROLLER, CONTROLLERS_INFO } from '@contract/api';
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

import { AnytlsService } from './anytls.service';
import {
    DeleteAnytlsInstanceParamDto,
    DeleteAnytlsInstanceResponseDto,
    DeleteAnytlsUserParamDto,
    DeleteAnytlsUserResponseDto,
    GetAnytlsInstancesResponseDto,
    GetAnytlsNodeStatusResponseDto,
    GetAnytlsResponseDto,
    GetAnytlsSubscriptionPreviewResponseDto,
    GetAnytlsUserLinkParamDto,
    GetAnytlsUserLinkResponseDto,
    GetAnytlsUsersResponseDto,
    RestartAnytlsResponseDto,
    UpdateAnytlsBodyDto,
    UpdateAnytlsResponseDto,
    UpsertAnytlsInstanceBodyDto,
    UpsertAnytlsInstanceResponseDto,
    UpsertAnytlsUserBodyDto,
    UpsertAnytlsUserResponseDto,
} from './dto';

@ApiBearerAuth('Authorization')
@ApiTags(CONTROLLERS_INFO.ANYTLS.tag)
@Roles(ROLE.ADMIN)
@UseGuards(JwtDefaultGuard, RolesGuard)
@UseFilters(HttpExceptionFilter)
@Controller(ANYTLS_CONTROLLER)
export class AnytlsController {
    constructor(private readonly anytlsService: AnytlsService) {}

    @Endpoint({ command: GetAnytlsCommand, httpCode: HttpStatus.OK, type: GetAnytlsResponseDto })
    async getView(): Promise<GetAnytlsResponseDto> {
        return { response: errorHandler(await this.anytlsService.getView()) };
    }

    @Endpoint({
        command: UpdateAnytlsCommand,
        httpCode: HttpStatus.OK,
        type: UpdateAnytlsResponseDto,
    })
    async update(@Body() body: UpdateAnytlsBodyDto): Promise<UpdateAnytlsResponseDto> {
        return { response: errorHandler(await this.anytlsService.updateSettings(body)) };
    }

    @Endpoint({
        command: GetAnytlsInstancesCommand,
        httpCode: HttpStatus.OK,
        type: GetAnytlsInstancesResponseDto,
    })
    async listInstances(): Promise<GetAnytlsInstancesResponseDto> {
        return { response: errorHandler(await this.anytlsService.listInstances()) };
    }

    @Endpoint({
        command: UpsertAnytlsInstanceCommand,
        httpCode: HttpStatus.OK,
        type: UpsertAnytlsInstanceResponseDto,
    })
    async upsertInstance(
        @Body() body: UpsertAnytlsInstanceBodyDto,
    ): Promise<UpsertAnytlsInstanceResponseDto> {
        return { response: errorHandler(await this.anytlsService.upsertInstance(body)) };
    }

    @Endpoint({
        command: DeleteAnytlsInstanceCommand,
        httpCode: HttpStatus.OK,
        type: DeleteAnytlsInstanceResponseDto,
    })
    async deleteInstance(
        @Param() param: DeleteAnytlsInstanceParamDto,
    ): Promise<DeleteAnytlsInstanceResponseDto> {
        return { response: errorHandler(await this.anytlsService.deleteInstance(param.nodeUuid)) };
    }

    @Endpoint({
        command: GetAnytlsUsersCommand,
        httpCode: HttpStatus.OK,
        type: GetAnytlsUsersResponseDto,
    })
    async listUsers(): Promise<GetAnytlsUsersResponseDto> {
        return { response: errorHandler(await this.anytlsService.listUsers()) };
    }

    @Endpoint({
        command: UpsertAnytlsUserCommand,
        httpCode: HttpStatus.OK,
        type: UpsertAnytlsUserResponseDto,
    })
    async upsertUser(@Body() body: UpsertAnytlsUserBodyDto): Promise<UpsertAnytlsUserResponseDto> {
        return { response: errorHandler(await this.anytlsService.upsertUser(body)) };
    }

    @Endpoint({
        command: DeleteAnytlsUserCommand,
        httpCode: HttpStatus.OK,
        type: DeleteAnytlsUserResponseDto,
    })
    async deleteUser(
        @Param() param: DeleteAnytlsUserParamDto,
    ): Promise<DeleteAnytlsUserResponseDto> {
        return { response: errorHandler(await this.anytlsService.deleteUser(param.userId)) };
    }

    @Endpoint({
        command: GetAnytlsUserLinkCommand,
        httpCode: HttpStatus.OK,
        type: GetAnytlsUserLinkResponseDto,
    })
    async userLink(
        @Param() param: GetAnytlsUserLinkParamDto,
    ): Promise<GetAnytlsUserLinkResponseDto> {
        return { response: errorHandler(await this.anytlsService.getUserLink(param.userId)) };
    }

    @Endpoint({
        command: RestartAnytlsCommand,
        httpCode: HttpStatus.OK,
        type: RestartAnytlsResponseDto,
    })
    async restart(): Promise<RestartAnytlsResponseDto> {
        return { response: errorHandler(await this.anytlsService.restartAndStatus()) };
    }

    @Endpoint({
        command: GetAnytlsNodeStatusCommand,
        httpCode: HttpStatus.OK,
        type: GetAnytlsNodeStatusResponseDto,
    })
    async nodeStatus(): Promise<GetAnytlsNodeStatusResponseDto> {
        return { response: errorHandler(await this.anytlsService.nodeStatuses()) };
    }

    @Endpoint({
        command: GetAnytlsSubscriptionPreviewCommand,
        httpCode: HttpStatus.OK,
        type: GetAnytlsSubscriptionPreviewResponseDto,
    })
    async subscriptionPreview(): Promise<GetAnytlsSubscriptionPreviewResponseDto> {
        return { response: errorHandler(await this.anytlsService.getAdminSubscriptionPreview()) };
    }
}
