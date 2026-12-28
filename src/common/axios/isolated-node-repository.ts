/** Internal-only NEW inactive node creation primitive. No public controller,
 * no default caller or conversion of existing records. Credential identity
 * must be independently approved and actual target verification is separate.
 */
import type {PrismaService} from '../database/prisma.service';
import {IsolatedScope,isolatedScopeValid} from './isolated-scope';
import {validManagedAddress} from './managed-route-core';
export class IsolatedNodeRepository{
 constructor(private readonly db:PrismaService){}
 async createInactive(name:string,scope:IsolatedScope):Promise<boolean>{
  if(typeof name!=='string'||name!==name.trim()||name.length<1||name.length>128||!isolatedScopeValid(scope,scope.nodeUuid,scope.address,2222)||!validManagedAddress(scope.address))
   throw Error('Isolated node creation refused');
  const r=await this.db.$queryRaw<{created:boolean}[]>`
   SELECT public.rwx_management_create_isolated_new(${scope.nodeUuid}::uuid,${name}::text,${scope.address}::text,${scope.serverPin}::text,${scope.caPin}::text,${scope.clientPin}::text,${scope.jwtPin}::text,${scope.scopeDigest}::text) AS created
  `;
  if(r.length!==1||typeof r[0].created!=='boolean')throw Error('Isolated node creation outcome unknown');
  return r[0].created;
 }
}
