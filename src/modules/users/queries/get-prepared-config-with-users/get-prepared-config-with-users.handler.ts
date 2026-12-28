import { Logger } from '@nestjs/common';
import { IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs';

import { fail, ok, TResult } from '@common/types';
import { ERRORS } from '@libs/contracts/constants';

import { GetConfigProfileByUuidQuery } from '@modules/config-profiles/queries/get-config-profile-by-uuid';
import { GetSnippetsQuery } from '@modules/config-profiles/queries/get-snippets';
import { UsersRepository } from '@modules/users/repositories/users.repository';

import {
    GetPreparedConfigWithUsersQuery,
    IGetPreparedConfigWithUsersResponse,
} from './get-prepared-config-with-users.query';
import { prepareXrayConfig } from './prepare-xray-config';

@QueryHandler(GetPreparedConfigWithUsersQuery)
export class GetPreparedConfigWithUsersHandler implements IQueryHandler<
    GetPreparedConfigWithUsersQuery,
    TResult<IGetPreparedConfigWithUsersResponse>
> {
    private readonly logger = new Logger(GetPreparedConfigWithUsersHandler.name);
    constructor(
        private readonly usersRepository: UsersRepository,
        private readonly queryBus: QueryBus,
    ) {}

    async execute(
        query: GetPreparedConfigWithUsersQuery,
    ): Promise<TResult<IGetPreparedConfigWithUsersResponse>> {
        try {
            const { configProfileUuid, activeInbounds } = query;

            const configProfile = await this.queryBus.execute(
                new GetConfigProfileByUuidQuery(configProfileUuid),
            );

            const snippetsResponse = await this.queryBus.execute(new GetSnippetsQuery());

            if (!configProfile.isOk || !snippetsResponse.isOk) {
                return fail(ERRORS.INTERNAL_SERVER_ERROR);
            }

            return ok(await prepareXrayConfig({
                profile: configProfile.response.config as object,
                snippets: snippetsResponse.response,
                activeInbounds,
                users: this.usersRepository.getUsersForConfigStream(activeInbounds),
                onInbound: (tag, set) => this.logger.debug(`Inbound ${tag}: hash ${set.hash64String} and ${set.size} users`),
            }));
        } catch (error) {
            this.logger.error(error);
            return fail(ERRORS.INTERNAL_SERVER_ERROR);
        }
    }
}
