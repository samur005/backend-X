import z from 'zod';

const HostSelectorSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('uuids'),
        values: z.array(z.uuid()).min(1),
    }),
    z.object({
        type: z.literal('remarkRegex'),
        pattern: z.string().min(1),
    }),
    z.object({
        type: z.literal('tagRegex'),
        pattern: z.string().min(1),
    }),
    z.object({
        type: z.literal('sameTagAsRecipient'),
    }),
]);

const InjectHostsEntrySchema = z.object({
    selector: HostSelectorSchema,
    selectFrom: z.enum(['ALL', 'HIDDEN', 'NOT_HIDDEN']).optional(),
    tagPrefix: z.string().min(1).optional(),
    useHostRemarkAsTag: z.boolean().optional(),
    useHostTagAsTag: z.boolean().optional(),
});

export const ClientAutoBalancerSettingsSchema = z.strictObject({
    name: z.string().trim().min(1).max(64).regex(/^[^\u0000-\u001f\u007f]+$/u).optional(),
    strategy: z.enum(['leastLoad', 'leastPing', 'roundRobin', 'random']).optional(),
    // An absent allowlist follows all eligible hosts, including future additions.
    includeHostUuids: z.array(z.uuid()).min(1).max(1000).optional(),
    excludeHostUuids: z.array(z.uuid()).max(1000).optional(),
});
export type TClientAutoBalancerSettings = z.infer<typeof ClientAutoBalancerSettingsSchema>;

export const RemnawaveInjectorSchema = z.object({
    autoBalancer: z.boolean().optional(),
    autoBalancerSettings: ClientAutoBalancerSettingsSchema.optional(),
    injectHosts: z.array(InjectHostsEntrySchema).optional(),
    addVirtualHostAsOutbound: z.boolean().optional(),
});

export type TRemnawaveInjector = z.infer<typeof RemnawaveInjectorSchema>;
export type TRemnawaveInjectorSelector = z.infer<typeof HostSelectorSchema>;
export type TRemnawaveInjectorSelectFrom = z.infer<typeof InjectHostsEntrySchema>['selectFrom'];
