import { HashedSet } from '@remnawave/hashed-set';
import { XRayConfig } from '@common/helpers/xray-config/xray-config.validator';
import { UserForConfigEntity } from '@modules/users/entities/users-for-config';
import type { IGetPreparedConfigWithUsersResponse } from './get-prepared-config-with-users.query';

// Exact preparation sequence shared by ordinary product StartNode and
// private generation-held snapshot. No I/O added; caller controls user stream.
export async function prepareXrayConfig(input:{profile:object;snippets:Iterable<{name:string;snippet:unknown}>;activeInbounds:Iterable<{tag:string}>;users:AsyncIterable<UserForConfigEntity[]>;onInbound?:(tag:string,set:HashedSet)=>void}):Promise<IGetPreparedConfigWithUsersResponse>{
 const config=new XRayConfig(input.profile);const sets=new Map<string,HashedSet>();const snippets=new Map<string,unknown>();
 try{
  for(const s of input.snippets)snippets.set(s.name,s.snippet);
  const active=new Set(Array.from(input.activeInbounds,i=>i.tag));
  config.cleanInboundClients(true);config.processCertificates();config.replaceSnippets(snippets);
  const configHash=config.getConfigHash();config.leaveInbounds(active);
  for await(const batch of input.users)config.includeUserBatch(batch,sets);
  for(const [tag,set] of sets)input.onInbound?.(tag,set);
  return {config:config.getConfig(),hashesPayload:{emptyConfig:configHash,inbounds:Array.from(sets.entries()).map(([tag,set])=>({usersCount:set.size,hash:set.hash64String,tag}))}};
 }finally{for(const [,set] of sets)set.clear();sets.clear();snippets.clear();}
}
