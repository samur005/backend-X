import type { Response } from 'express';

import { ROLE } from '@contract/constants';
import { pipeline } from 'node:stream/promises';

import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    Header,
    HttpCode,
    HttpStatus,
    NotFoundException,
    Param,
    Post,
    Res,
    ServiceUnavailableException,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController } from '@nestjs/swagger';

import { GetJWTPayload } from '@common/decorators/get-jwt-payload';
import { Roles } from '@common/decorators/roles/roles';
import { JwtDefaultGuard } from '@common/guards/jwt-guards/def-jwt-guard';
import { RolesGuard } from '@common/guards/roles/roles.guard';

import {
    isMaintenanceAdmin,
    MaintenanceInputError,
    MaintenanceResponse,
    MaintenanceTransport,
    MaintenanceTransportError,
    validateBackupId,
} from './maintenance.transport';

@ApiBearerAuth('Authorization')
@ApiExcludeController()
@Roles(ROLE.ADMIN)
@UseGuards(JwtDefaultGuard, RolesGuard)
@Controller('maintenance')
export class MaintenanceController {
    constructor(private readonly transport: MaintenanceTransport) {}

    private assertAdmin(payload: unknown): void {
        // ROLE.API is intentionally never accepted, irrespective of its scopes.
        // JwtDefaultGuard has already authenticated the payload.
        if (!isMaintenanceAdmin(payload)) throw new ForbiddenException('Forbidden');
    }

    @Post('execute')
    @Header('Cache-Control','no-store')
    @HttpCode(HttpStatus.OK)
    async execute(
        @Body() body: unknown,
        @GetJWTPayload() auth: unknown,
    ): Promise<MaintenanceResponse> {
        this.assertAdmin(auth);
        try {
            return await this.transport.execute(body);
        } catch (error) {
            if (error instanceof MaintenanceInputError)
                throw new BadRequestException(error.message);
            if (error instanceof MaintenanceTransportError) {
                return { ok: false, error: error.message };
            }
            throw new ServiceUnavailableException('Maintenance service unavailable');
        }
    }

    @Get('download/:id')
    async download(
        @Param('id') id: string,
        @GetJWTPayload() auth: unknown,
        @Res() res: Response,
    ): Promise<void> {
        this.assertAdmin(auth);
        try {
            validateBackupId(id);
        } catch {
            throw new BadRequestException('Invalid backup ID');
        }
        let download;
        try {
            download = await this.transport.download(id);
        } catch (error) {
            if (error instanceof MaintenanceInputError) throw new NotFoundException(error.message);
            throw new ServiceUnavailableException('Backup download unavailable');
        }

        // All forwarded metadata is validated by the transport. Never forward
        // arbitrary host headers or permit an externally supplied filename.
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader('Content-Disposition', 'attachment; filename="' + download.filename + '"');
        res.setHeader('Content-Length', download.byteLength);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        const close = () => {
            if (!res.writableFinished) download.stream.destroy();
        };
        res.once('close', close);
        try {
            // pipeline propagates network errors and downstream cancellation to
            // the host stream; no backup bytes are buffered in memory.
            await pipeline(download.stream, res);
        } catch {
            // A partial response must not be presented as a complete backup.
            res.destroy();
        } finally {
            res.off('close', close);
        }
    }
}
