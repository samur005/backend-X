import { CONTROLLERS_INFO, OLCRTC_CONTROLLER } from '@contract/api';
import { ROLE } from '@contract/constants';

import { Body, Controller, HttpStatus, Param, Query, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Endpoint } from '@common/decorators/base-endpoint';
import { Roles } from '@common/decorators/roles/roles';
import { HttpExceptionFilter } from '@common/exception/http-exception.filter';
import { JwtDefaultGuard } from '@common/guards/jwt-guards/def-jwt-guard';
import { RolesGuard } from '@common/guards/roles';
import { errorHandler } from '@common/helpers/error-handler.helper';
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

import {
    CreateOlcrtcServerBodyDto,
    CreateOlcrtcServerResponseDto,
    DeleteOlcrtcServerParamDto,
    DeleteOlcrtcServerResponseDto,
    GenerateOlcrtcKeysBodyDto,
    GenerateOlcrtcKeysResponseDto,
    GenerateOlcrtcRoomBodyDto,
    GenerateOlcrtcRoomParamDto,
    GenerateOlcrtcRoomResponseDto,
    GetOlcrtcResponseDto,
    GetOlcrtcServersResponseDto,
    GetOlcrtcServerStatusParamDto,
    GetOlcrtcServerStatusResponseDto,
    GetOlcrtcUserLinksParamDto,
    GetOlcrtcUserLinksResponseDto,
    GetOlcrtcUsersQueryDto,
    GetOlcrtcUsersResponseDto,
    SyncOlcrtcResponseDto,
    UpdateOlcrtcBodyDto,
    UpdateOlcrtcResponseDto,
    UpdateOlcrtcServerBodyDto,
    UpdateOlcrtcServerParamDto,
    UpdateOlcrtcServerResponseDto,
    UpdateOlcrtcUserBodyDto,
    UpdateOlcrtcUserParamDto,
    UpdateOlcrtcUserResponseDto,
} from './dto';
import { OlcrtcService } from './olcrtc.service';

@ApiBearerAuth('Authorization')
@ApiTags(CONTROLLERS_INFO.OLCRTC.tag)
@Roles(ROLE.ADMIN)
@UseGuards(JwtDefaultGuard, RolesGuard)
@UseFilters(HttpExceptionFilter)
@Controller(OLCRTC_CONTROLLER)
export class OlcrtcController {
    constructor(private readonly olcrtcService: OlcrtcService) {}

    @Endpoint({ command: GetOlcrtcCommand, httpCode: HttpStatus.OK, type: GetOlcrtcResponseDto })
    async getView(): Promise<GetOlcrtcResponseDto> {
        return { response: errorHandler(await this.olcrtcService.getView()) };
    }

    @Endpoint({
        command: UpdateOlcrtcCommand,
        httpCode: HttpStatus.OK,
        type: UpdateOlcrtcResponseDto,
    })
    async update(@Body() body: UpdateOlcrtcBodyDto): Promise<UpdateOlcrtcResponseDto> {
        return { response: errorHandler(await this.olcrtcService.updateSettings(body)) };
    }

    @Endpoint({
        command: GetOlcrtcServersCommand,
        httpCode: HttpStatus.OK,
        type: GetOlcrtcServersResponseDto,
    })
    async listServers(): Promise<GetOlcrtcServersResponseDto> {
        return { response: errorHandler(await this.olcrtcService.listServers()) };
    }

    @Endpoint({
        command: CreateOlcrtcServerCommand,
        httpCode: HttpStatus.CREATED,
        type: CreateOlcrtcServerResponseDto,
    })
    async createServer(
        @Body() body: CreateOlcrtcServerBodyDto,
    ): Promise<CreateOlcrtcServerResponseDto> {
        return { response: errorHandler(await this.olcrtcService.createServer(body)) };
    }

    @Endpoint({
        command: UpdateOlcrtcServerCommand,
        httpCode: HttpStatus.OK,
        type: UpdateOlcrtcServerResponseDto,
    })
    async updateServer(
        @Param() param: UpdateOlcrtcServerParamDto,
        @Body() body: UpdateOlcrtcServerBodyDto,
    ): Promise<UpdateOlcrtcServerResponseDto> {
        return { response: errorHandler(await this.olcrtcService.updateServer(param.uuid, body)) };
    }

    @Endpoint({
        command: DeleteOlcrtcServerCommand,
        httpCode: HttpStatus.OK,
        type: DeleteOlcrtcServerResponseDto,
    })
    async deleteServer(
        @Param() param: DeleteOlcrtcServerParamDto,
    ): Promise<DeleteOlcrtcServerResponseDto> {
        return { response: errorHandler(await this.olcrtcService.deleteServer(param.uuid)) };
    }

    @Endpoint({
        command: GenerateOlcrtcRoomCommand,
        httpCode: HttpStatus.OK,
        type: GenerateOlcrtcRoomResponseDto,
    })
    async generateRoom(
        @Param() param: GenerateOlcrtcRoomParamDto,
        @Body() body: GenerateOlcrtcRoomBodyDto,
    ): Promise<GenerateOlcrtcRoomResponseDto> {
        return { response: errorHandler(await this.olcrtcService.generateRoom(param.uuid, body)) };
    }

    @Endpoint({
        command: GetOlcrtcServerStatusCommand,
        httpCode: HttpStatus.OK,
        type: GetOlcrtcServerStatusResponseDto,
    })
    async serverStatus(
        @Param() param: GetOlcrtcServerStatusParamDto,
    ): Promise<GetOlcrtcServerStatusResponseDto> {
        return { response: errorHandler(await this.olcrtcService.getServerStatus(param.uuid)) };
    }

    @Endpoint({ command: SyncOlcrtcCommand, httpCode: HttpStatus.OK, type: SyncOlcrtcResponseDto })
    async sync(): Promise<SyncOlcrtcResponseDto> {
        return { response: errorHandler(await this.olcrtcService.syncAll()) };
    }

    @Endpoint({
        command: GetOlcrtcUsersCommand,
        httpCode: HttpStatus.OK,
        type: GetOlcrtcUsersResponseDto,
    })
    async listUsers(@Query() query: GetOlcrtcUsersQueryDto): Promise<GetOlcrtcUsersResponseDto> {
        return { response: errorHandler(await this.olcrtcService.listUsers(query)) };
    }

    @Endpoint({
        command: GenerateOlcrtcKeysCommand,
        httpCode: HttpStatus.OK,
        type: GenerateOlcrtcKeysResponseDto,
    })
    async generateKeys(
        @Body() body: GenerateOlcrtcKeysBodyDto,
    ): Promise<GenerateOlcrtcKeysResponseDto> {
        return { response: errorHandler(await this.olcrtcService.generateKeys(body)) };
    }

    @Endpoint({
        command: UpdateOlcrtcUserCommand,
        httpCode: HttpStatus.OK,
        type: UpdateOlcrtcUserResponseDto,
    })
    async updateUser(
        @Param() param: UpdateOlcrtcUserParamDto,
        @Body() body: UpdateOlcrtcUserBodyDto,
    ): Promise<UpdateOlcrtcUserResponseDto> {
        return { response: errorHandler(await this.olcrtcService.updateUser(param.userId, body)) };
    }

    @Endpoint({
        command: GetOlcrtcUserLinksCommand,
        httpCode: HttpStatus.OK,
        type: GetOlcrtcUserLinksResponseDto,
    })
    async userLinks(
        @Param() param: GetOlcrtcUserLinksParamDto,
    ): Promise<GetOlcrtcUserLinksResponseDto> {
        return { response: errorHandler(await this.olcrtcService.getUserLinks(param.userId)) };
    }
}
