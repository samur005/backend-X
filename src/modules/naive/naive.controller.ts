import { NAIVE_CONTROLLER, CONTROLLERS_INFO } from '@contract/api';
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

import {
    DeleteNaiveInstanceParamDto,
    DeleteNaiveInstanceResponseDto,
    DeleteNaiveUserParamDto,
    DeleteNaiveUserResponseDto,
    GetNaiveInstancesResponseDto,
    GetNaiveNodeStatusResponseDto,
    GetNaiveResponseDto,
    GetNaiveSubscriptionPreviewResponseDto,
    GetNaiveUserLinkParamDto,
    GetNaiveUserLinkResponseDto,
    GetNaiveUsersResponseDto,
    RestartNaiveResponseDto,
    UpdateNaiveBodyDto,
    UpdateNaiveResponseDto,
    UpsertNaiveInstanceBodyDto,
    UpsertNaiveInstanceResponseDto,
    UpsertNaiveUserBodyDto,
    UpsertNaiveUserResponseDto,
} from './dto';
import { NaiveService } from './naive.service';

@ApiBearerAuth('Authorization')
@ApiTags(CONTROLLERS_INFO.NAIVE.tag)
@Roles(ROLE.ADMIN)
@UseGuards(JwtDefaultGuard, RolesGuard)
@UseFilters(HttpExceptionFilter)
@Controller(NAIVE_CONTROLLER)
export class NaiveController {
    constructor(private readonly naiveService: NaiveService) {}

    @Endpoint({ command: GetNaiveCommand, httpCode: HttpStatus.OK, type: GetNaiveResponseDto })
    async getView(): Promise<GetNaiveResponseDto> {
        return { response: errorHandler(await this.naiveService.getView()) };
    }

    @Endpoint({
        command: UpdateNaiveCommand,
        httpCode: HttpStatus.OK,
        type: UpdateNaiveResponseDto,
    })
    async update(@Body() body: UpdateNaiveBodyDto): Promise<UpdateNaiveResponseDto> {
        return { response: errorHandler(await this.naiveService.updateSettings(body)) };
    }

    @Endpoint({
        command: GetNaiveInstancesCommand,
        httpCode: HttpStatus.OK,
        type: GetNaiveInstancesResponseDto,
    })
    async listInstances(): Promise<GetNaiveInstancesResponseDto> {
        return { response: errorHandler(await this.naiveService.listInstances()) };
    }

    @Endpoint({
        command: UpsertNaiveInstanceCommand,
        httpCode: HttpStatus.OK,
        type: UpsertNaiveInstanceResponseDto,
    })
    async upsertInstance(
        @Body() body: UpsertNaiveInstanceBodyDto,
    ): Promise<UpsertNaiveInstanceResponseDto> {
        return { response: errorHandler(await this.naiveService.upsertInstance(body)) };
    }

    @Endpoint({
        command: DeleteNaiveInstanceCommand,
        httpCode: HttpStatus.OK,
        type: DeleteNaiveInstanceResponseDto,
    })
    async deleteInstance(
        @Param() param: DeleteNaiveInstanceParamDto,
    ): Promise<DeleteNaiveInstanceResponseDto> {
        return { response: errorHandler(await this.naiveService.deleteInstance(param.nodeUuid)) };
    }

    @Endpoint({
        command: GetNaiveUsersCommand,
        httpCode: HttpStatus.OK,
        type: GetNaiveUsersResponseDto,
    })
    async listUsers(): Promise<GetNaiveUsersResponseDto> {
        return { response: errorHandler(await this.naiveService.listUsers()) };
    }

    @Endpoint({
        command: UpsertNaiveUserCommand,
        httpCode: HttpStatus.OK,
        type: UpsertNaiveUserResponseDto,
    })
    async upsertUser(@Body() body: UpsertNaiveUserBodyDto): Promise<UpsertNaiveUserResponseDto> {
        return { response: errorHandler(await this.naiveService.upsertUser(body)) };
    }

    @Endpoint({
        command: DeleteNaiveUserCommand,
        httpCode: HttpStatus.OK,
        type: DeleteNaiveUserResponseDto,
    })
    async deleteUser(@Param() param: DeleteNaiveUserParamDto): Promise<DeleteNaiveUserResponseDto> {
        return { response: errorHandler(await this.naiveService.deleteUser(param.userId)) };
    }

    @Endpoint({
        command: GetNaiveUserLinkCommand,
        httpCode: HttpStatus.OK,
        type: GetNaiveUserLinkResponseDto,
    })
    async userLink(@Param() param: GetNaiveUserLinkParamDto): Promise<GetNaiveUserLinkResponseDto> {
        return { response: errorHandler(await this.naiveService.getUserLink(param.userId)) };
    }

    @Endpoint({
        command: RestartNaiveCommand,
        httpCode: HttpStatus.OK,
        type: RestartNaiveResponseDto,
    })
    async restart(): Promise<RestartNaiveResponseDto> {
        return { response: errorHandler(await this.naiveService.restartAndStatus()) };
    }

    @Endpoint({
        command: GetNaiveNodeStatusCommand,
        httpCode: HttpStatus.OK,
        type: GetNaiveNodeStatusResponseDto,
    })
    async nodeStatus(): Promise<GetNaiveNodeStatusResponseDto> {
        return { response: errorHandler(await this.naiveService.nodeStatuses()) };
    }

    @Endpoint({
        command: GetNaiveSubscriptionPreviewCommand,
        httpCode: HttpStatus.OK,
        type: GetNaiveSubscriptionPreviewResponseDto,
    })
    async subscriptionPreview(): Promise<GetNaiveSubscriptionPreviewResponseDto> {
        return { response: errorHandler(await this.naiveService.getAdminSubscriptionPreview()) };
    }
}
