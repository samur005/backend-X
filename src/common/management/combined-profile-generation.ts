import { Prisma } from '@prisma/client';
import type { PrismaService } from '@common/database/prisma.service';

// Staged only. No Nest provider, public endpoint, or feature flag. The callback
// receives only the same actual Prisma transaction, no long node network work.
export type CombinedGeneration = string & { readonly __combinedGeneration: unique symbol };
const epoch = (value: unknown): CombinedGeneration => {
    if (typeof value !== 'bigint' || value < 1n) throw new Error('COMBINED_GENERATION_REFUSED');
    return value.toString() as CombinedGeneration;
};
const validUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
export class CombinedProfileGeneration {
    constructor(private readonly prisma: Pick<PrismaService,'$transaction'>) {}
    private async locked<T>(nodeUuid: string, readOnly: boolean, callback: (tx: Prisma.TransactionClient, generation: CombinedGeneration) => Promise<T>): Promise<T> {
        if (!validUuid(nodeUuid)) throw new Error('COMBINED_GENERATION_REFUSED');
        return this.prisma.$transaction(async tx => {
            if (readOnly) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            await tx.$executeRaw`SET LOCAL lock_timeout = '2000ms'`;
            const rows = await tx.$queryRaw<{ generation: bigint }[]>`SELECT public.rwx_plain_profile_generation_snapshot() AS generation`;
            if (rows.length !== 1) throw new Error('COMBINED_GENERATION_REFUSED');
            const generation = epoch(rows[0].generation);
            // Deliberately separate statement AFTER lock acquisition.
            const eligibility = await tx.$queryRaw<{ eligible: boolean }[]>`SELECT public.rwx_combined_profile_eligible(${nodeUuid}::uuid) AS eligible`;
            if (eligibility.length !== 1 || eligibility[0].eligible !== true) throw new Error('COMBINED_GENERATION_INELIGIBLE');
            return callback(tx,generation);
        }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 2000, timeout: 5000 });
    }
    public snapshot<T>(nodeUuid: string, read: (tx: Prisma.TransactionClient) => Promise<T>): Promise<{ generation: CombinedGeneration; snapshot: T }> {
        return this.locked(nodeUuid,true,async (tx,generation) => ({ generation,snapshot:await read(tx) }));
    }
    /** Private claim + exact profile read in same generation-held RW
     * transaction. Callback must never perform network work. */
    public claimAndRead<T>(nodeUuid:string,read:(tx:Prisma.TransactionClient,generation:CombinedGeneration)=>Promise<T>):Promise<T>{
        return this.locked(nodeUuid,false,read);
    }
    public commitIfCurrent<T>(nodeUuid: string, expected: CombinedGeneration, commit: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
        if (!/^[1-9][0-9]{0,18}$/.test(expected)) throw new Error('COMBINED_GENERATION_REFUSED');
        return this.locked(nodeUuid,false,async (tx,generation) => {
            if (generation !== expected) throw new Error('COMBINED_GENERATION_STALE');
            // Production adapter must pass only exact scoped route CAS here;
            // no API calls, user/profile mutation, or arbitrary handlers.
            const result = await commit(tx);
            const after = await tx.$queryRaw<{ generation: bigint }[]>`SELECT public.rwx_plain_profile_generation_snapshot() AS generation`;
            if (after.length !== 1 || epoch(after[0].generation) !== generation) throw new Error('COMBINED_GENERATION_CHANGED_DURING_COMMIT');
            return result;
        });
    }
}
