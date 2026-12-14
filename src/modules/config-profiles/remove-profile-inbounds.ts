type TRemovalError = 'invalid-config' | 'stale-selection' | 'last-inbound' | 'routing-references';

type TRemovalResult =
    | { config: Record<string, unknown> }
    | { error: TRemovalError; tags?: string[] };

function record(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}

export function prepareInboundRemoval(
    config: unknown,
    selectedTags: readonly string[],
): TRemovalResult {
    const profile = record(config);
    if (!profile || !Array.isArray(profile.inbounds)) return { error: 'invalid-config' };

    const selected = new Set(selectedTags);
    const matching = new Set<string>();
    const remaining = profile.inbounds.filter((item: unknown) => {
        const tag = record(item)?.tag;
        if (typeof tag !== 'string' || !selected.has(tag)) return true;
        matching.add(tag);
        return false;
    });

    if (
        selected.size === 0 ||
        matching.size !== selected.size ||
        profile.inbounds.length - remaining.length !== selected.size
    ) {
        return { error: 'stale-selection' };
    }

    if (remaining.length === 0) return { error: 'last-inbound' };

    const rules = record(profile.routing)?.rules;
    const referenced = new Set<string>();
    if (Array.isArray(rules)) {
        for (const rule of rules) {
            const tags = record(rule)?.inboundTag;
            for (const tag of Array.isArray(tags) ? tags : [tags]) {
                if (typeof tag === 'string' && selected.has(tag)) referenced.add(tag);
            }
        }
    }

    if (referenced.size > 0) return { error: 'routing-references', tags: [...referenced] };

    return { config: { ...profile, inbounds: remaining } };
}
