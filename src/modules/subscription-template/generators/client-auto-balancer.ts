import type { TClientAutoBalancerSettings } from '@libs/contracts/models';

import type { ResolvedProxyConfig } from '../resolve-proxy/interfaces';
import type { Outbound, XrayJsonConfig } from './interfaces/xray-json-config.interface';

export const CLIENT_AUTO_BALANCER_REMARK = '🎲 Автовыбор сервера';

const AUTO_TAG = 'rw-client-auto';
const FOUR_G = /(?:^|[^a-z0-9])4g(?:$|[^a-z0-9])/i;
type RoutingRule = Record<string, unknown>;
type AutoTemplate = XrayJsonConfig & {
    dns?: { servers?: unknown[] };
    inbounds?: Array<{ tag?: string; protocol?: string }>;
    routing?: { rules?: RoutingRule[]; balancers?: Record<string, unknown>[] };
    burstObservatory?: Record<string, unknown>;
    observatory?: Record<string, unknown>;
};

// Input hosts have already been resolved for this particular subscription.
// Never look up other hosts, add inbounds to squads, or mutate host visibility.
export function isAutoBalancerMember(
    host: ResolvedProxyConfig,
    settings: TClientAutoBalancerSettings = {},
): boolean {
    const { metadata } = host;
    if (settings.includeHostUuids && !settings.includeHostUuids.includes(metadata.uuid)) return false;
    if (settings.excludeHostUuids?.includes(metadata.uuid)) return false;
    if (metadata.isHidden || metadata.isDisabled || !metadata.configProfileInboundUuid) return false;
    if (metadata.excludeFromSubscriptionTypes.includes('XRAY_JSON')) return false;
    if (metadata.tags.some((tag) => tag === 'CB:CLONE')) return false;
    const hostTemplate = host.clientOverrides.xrayJsonTemplate as XrayJsonConfig | null;
    if (hostTemplate && withoutClientAutoBalancer(hostTemplate).remnawave) return false;
    if ([host.finalRemark, metadata.remark].some((remark) =>
        remark === CLIENT_AUTO_BALANCER_REMARK || remark === settings.name?.trim())) return false;
    return ![host.finalRemark, metadata.remark, metadata.inboundTag, ...metadata.tags].some(
        (label) => FOUR_G.test(label),
    );
}

// autoBalancer is a panel-only option. Preserve any pre-existing injector.
export function withoutClientAutoBalancer(template: XrayJsonConfig): XrayJsonConfig {
    if (!template.remnawave || !('autoBalancer' in template.remnawave || 'autoBalancerSettings' in template.remnawave)) return template;
    const { remnawave: { autoBalancer: _, autoBalancerSettings: __, ...injector }, ...base } = template;
    return Object.keys(injector).length ? { ...base, remnawave: injector } : base;
}

// The Android VPN exposes the underlying network DNS to Xray. A full
// JSON auto profile must intercept DNS from the local application inbounds,
// not send private router DNS addresses through the remote proxy. Do not
// affect the ordinary template or recurse on Xray's own DNS requests.
function addAutoDnsRoute(base: AutoTemplate, legacy: Outbound[], rules: RoutingRule[]) {
    const localTags = (base.inbounds ?? [])
        .filter((inbound) => ['socks', 'http', 'mixed', 'tun'].includes(inbound.protocol ?? ''))
        .map((inbound) => inbound.tag)
        .filter((tag): tag is string => typeof tag === 'string' && tag.length > 0);
    if (!Array.isArray(base.dns?.servers) || !base.dns.servers.length || !localTags.length) {
        return { legacy, rules };
    }
    const dnsOutbounds = legacy.filter((outbound) => outbound.protocol === 'dns');
    // Preserve explicit DNS routing, including port ranges containing 53,
    // instead of silently overriding a custom template's policy.
    const includes53 = (port: unknown) => String(port ?? '').split(',').some((part) => {
        const match = part.trim().match(/^(\d+)(?:-(\d+))?$/);
        return !!match && Number(match[1]) <= 53 && Number(match[2] ?? match[1]) >= 53;
    });
    if (rules.some((rule) => includes53(rule.port) ||
        dnsOutbounds.some((outbound) => outbound.tag === rule.outboundTag))) return { legacy, rules };
    const named = legacy.find((outbound) => outbound.tag === 'dns-out');
    if (named && named.protocol !== 'dns') return { legacy, rules };
    const tag = named?.tag ?? 'dns-out';
    const withDns = named ? legacy : [...legacy, { tag, protocol: 'dns', settings: {} }];
    const interception = {
        type: 'field', inboundTag: [...new Set([...localTags, 'dns-in'])],
        port: '53', outboundTag: tag,
    };
    return { legacy: withDns, rules: [interception, ...rules] };
}

export function buildClientAutoBalancer(
    template: AutoTemplate,
    hosts: ResolvedProxyConfig[],
    buildOutbound: (host: ResolvedProxyConfig, tag: string) => Outbound,
): XrayJsonConfig | null {
    if (template.remnawave?.autoBalancer !== true) return null;
    const settings = template.remnawave.autoBalancerSettings ?? {};
    const name = settings.name?.trim() || CLIENT_AUTO_BALANCER_REMARK;
    const strategy = settings.strategy ?? 'leastLoad';
    if (!['leastLoad', 'leastPing', 'roundRobin', 'random'].includes(strategy)) return null;
    // Do not compose incompatible advanced templates or add a second auto entry.
    if (template.remnawave.injectHosts || template.remnawave.addVirtualHostAsOutbound) return null;
    if (hosts.some((h) => !h.metadata.isHidden && !h.metadata.isDisabled &&
        !h.metadata.excludeFromSubscriptionTypes.includes('XRAY_JSON') &&
        [h.finalRemark, h.metadata.remark].some((remark) => remark === CLIENT_AUTO_BALANCER_REMARK || remark === name))) return null;

    const unique = new Map<string, ResolvedProxyConfig>();
    for (const host of hosts.filter((host) => isAutoBalancerMember(host, settings))) unique.set(host.metadata.uuid, host);
    const members = [...unique.values()];
    if (members.length < 2) return null;

    const base = withoutClientAutoBalancer(template) as AutoTemplate;
    // Preserve user-defined outbounds and match rules; bail out if the reserved
    // tags collide. Use the first proxy as fallback, never direct on failure.
    if ((base.outbounds ?? []).some((o) => o.tag?.startsWith('proxy') || o.tag?.startsWith(AUTO_TAG))) return null;
    if (base.routing?.balancers?.some((b) => b.tag === AUTO_TAG)) return null;
    if (base.routing && 'script' in base.routing && base.routing.script) return null;
    // Xray consumes only one observation component. Do not silently override an
    // existing regular observatory or configure two incompatible components.
    if (base.observatory) return null;
    const pool = members.map((host, i) => {
        const tag = i === 0 ? 'proxy' : `proxy-${AUTO_TAG}-${i + 1}`;
        // Host mappers can customize the outbound, but cannot overwrite its
        // locally assigned balancing tag.
        return { ...buildOutbound(host, tag), tag };
    });
    const tags = pool.map((o) => o.tag);
    const legacy = base.outbounds ?? [];
    if (legacy.some((o) => tags.includes(o.tag))) return null;
    const routing = base.routing ?? {};
    const rules = routing.rules ?? [];
    // Preserve block/direct rules, including a network-only UDP block.
    // If a non-proxy rule already catches all traffic, the auto profile
    // would not actually use the pool. Do not silently override that rule.
    const emptyMatcher = (rule: RoutingRule) =>
        !Object.keys(rule).some((key) => !['type', 'network', 'outboundTag', 'balancerTag'].includes(key));
    const allNetworks = (rule: RoutingRule) => {
        if (rule.network == null) return true;
        const values = String(rule.network).split(',').map((x) => x.trim());
        return values.includes('tcp') && values.includes('udp');
    };
    if (rules.some((rule) => emptyMatcher(rule) && allNetworks(rule) && rule.outboundTag !== 'proxy')) return null;
    // Inherited rules routing to the regular "proxy" should use the pool here.
    const rebalancedRules = rules.map((rule) => {
        if (rule.outboundTag !== 'proxy') return rule;
        const { outboundTag: _, ...rest } = rule;
        return { ...rest, balancerTag: AUTO_TAG };
    });
    const supportedDns = addAutoDnsRoute(base, legacy, rebalancedRules);
    return {
        ...base,
        remarks: name,
        outbounds: [...pool, ...supportedDns.legacy],
        burstObservatory: {
            ...(base.burstObservatory ?? {}),
            subjectSelector: tags,
            pingConfig: {
                timeout: '3s', interval: '30s', sampling: 1,
                destination: 'http://www.gstatic.com/generate_204', connectivity: '',
            },
        },
        routing: {
            ...routing,
            balancers: [
                ...(routing.balancers ?? []),
                {
                    tag: AUTO_TAG, selector: tags,
                    strategy: strategy === 'leastLoad'
                        ? { type: strategy, settings: { maxRTT: '1s', expected: 2, baselines: ['1s'], tolerance: 0.01 } }
                        : { type: strategy },
                    fallbackTag: 'proxy',
                },
            ],
            rules: [...supportedDns.rules, { type: 'field', network: 'tcp,udp', balancerTag: AUTO_TAG }],
        },
    } as AutoTemplate;
}
