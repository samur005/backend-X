import {createHash} from 'node:crypto';
/** Public, credential-free immutable scope from a dedicated DB row. */
export type MixedIsolatedScope=Readonly<{
 nodeUuid:string;address:string;serverPin:string;caPin:string;clientPin:string;jwtPin:string;scopeDigest:string;
}>;
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const pin=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function mixedIsolatedScopeDigest(scope:Omit<MixedIsolatedScope,'scopeDigest'>):string{
 return createHash('sha256').update(JSON.stringify(['rwx-isolated-node-mixed-v2',scope.nodeUuid,scope.address,2222,scope.serverPin,scope.caPin,scope.clientPin,scope.jwtPin])).digest('hex');
}
export function mixedIsolatedScopeValid(s:unknown,node:string,address:string,port:number|null):s is MixedIsolatedScope{
 if(!s||typeof s!=='object'||Array.isArray(s))return false;
 const a=s as MixedIsolatedScope;
 return Object.keys(a).sort().join(',')==='address,caPin,clientPin,jwtPin,nodeUuid,scopeDigest,serverPin'&&
 uuid(a.nodeUuid)&&a.nodeUuid===node&&a.address===address&&typeof address==='string'&&address.length>0&&address.length<=253&&port===2222&&
 [a.serverPin,a.caPin,a.clientPin,a.jwtPin,a.scopeDigest].every(pin)&&new Set([a.serverPin,a.caPin,a.clientPin,a.jwtPin]).size===4&&
 a.scopeDigest===mixedIsolatedScopeDigest(a);
}
