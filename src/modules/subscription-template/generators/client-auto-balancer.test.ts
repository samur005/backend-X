import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClientAutoBalancer, isAutoBalancerMember, withoutClientAutoBalancer } from './client-auto-balancer';
import type { ResolvedProxyConfig } from '../resolve-proxy/interfaces';
import type { XrayJsonConfig } from './interfaces/xray-json-config.interface';

function host(id: string, label = id, options = {}): ResolvedProxyConfig {
    return {
        finalRemark: label,
        metadata: { uuid: id, remark: label, inboundTag: 'tcp', configProfileInboundUuid: 'inbound', tags: [], isDisabled: false,
            isHidden: false, excludeFromSubscriptionTypes: [], ...options },
        clientOverrides: { xrayJsonTemplate: null },
    } as unknown as ResolvedProxyConfig;
}
const template = {
    remarks: '', remnawave: { autoBalancer: true },
    outbounds: [{ tag: 'direct', protocol: 'freedom', settings: {} }],
    routing: { rules: [{ type: 'field', protocol: ['bittorrent'], outboundTag: 'direct' }] },
} as XrayJsonConfig & { routing: { rules: Array<Record<string, unknown>> } };
const outbound = (h: ResolvedProxyConfig, tag: string) => ({
    protocol: 'vless', settings: {}, tag: 'mapper-overwritten-' + tag, id: h.metadata.uuid,
});

test('visible eligible hosts are included and generated profile is additive and non-mutating', () => {
    const hosts = [host('one'), host('two'), host('mobile', '🇷🇺 4G МТС'), host('hidden', 'hidden', { isHidden: true }),
        host('disabled', 'disabled', { isDisabled: true }), host('clone', 'clone', { tags: ['CB:CLONE'] }),
        host('excluded', 'excluded', { excludeFromSubscriptionTypes: ['XRAY_JSON'] })];
    const before = JSON.stringify({ template, hosts });
    const auto = buildClientAutoBalancer(template, hosts, outbound)!;
    assert.equal(auto.remarks, '🎲 Автовыбор сервера');
    assert.deepEqual(auto.outbounds.map((x) => x.tag), ['proxy', 'proxy-rw-client-auto-2', 'direct']);
    assert.equal(JSON.stringify({ template, hosts }), before);
    assert.equal('remnawave' in auto, false);
    assert.equal((auto as any).routing.balancers[0].fallbackTag, 'proxy');
    assert.equal((auto as any).routing.rules[0].outboundTag, 'direct');
    assert.deepEqual((auto as any).burstObservatory.subjectSelector, ['proxy', 'proxy-rw-client-auto-2']);
});
test('new and deleted hosts appear on next render without saved membership', () => {
    const initial = [host('old'), host('keep')];
    const changed = [host('keep'), host('new'), host('new2')];
    assert.deepEqual(buildClientAutoBalancer(template, initial, outbound)!.outbounds.slice(0, -1).map((x: any) => x.id), ['old', 'keep']);
    assert.deepEqual(buildClientAutoBalancer(template, changed, outbound)!.outbounds.slice(0, -1).map((x: any) => x.id), ['keep', 'new', 'new2']);
    assert.equal(buildClientAutoBalancer(template, [host('keep')], outbound), null);
});
test('4G detection includes metadata tags and inbound names', () => {
    assert.equal(isAutoBalancerMember(host('1', 'plain', { tags: ['MTS_4G'] })), false);
    assert.equal(isAutoBalancerMember(host('2', 'plain', { inboundTag: '4G-MEGAFON' })), false);
    assert.equal(isAutoBalancerMember(host('3', '4GB')), true);
});
test('disabled setting and existing wrapper are not duplicated; injector settings stay intact', () => {
    const hosts = [host('one'), host('two')];
    assert.equal(buildClientAutoBalancer({ ...template, remnawave: { autoBalancer: false } }, hosts, outbound), null);
    assert.equal(buildClientAutoBalancer(template, [...hosts, host('legacy', '🎲 Автовыбор сервера')], outbound), null);
    const advanced = { ...template, remnawave: { autoBalancer: true, addVirtualHostAsOutbound: true }};
    assert.equal(buildClientAutoBalancer(advanced, hosts, outbound), null);
    assert.deepEqual(withoutClientAutoBalancer(advanced).remnawave, { addVirtualHostAsOutbound: true });
    assert.equal('remnawave' in withoutClientAutoBalancer(template), false);
});
test('deduplicates user host IDs, avoids reserved outbound collisions', () => {
    const hosts = [host('one'), host('one'), host('two')];
    assert.equal(buildClientAutoBalancer(template, hosts, outbound)!.outbounds.length, 3);
    const collision = { ...template, outbounds: [{ tag: 'proxy-old', protocol: 'freedom', settings: {} }] };
    assert.equal(buildClientAutoBalancer(collision, hosts, outbound), null);
});

test('fallback / expired / HWID notice entries are never picked', () => {
    const placeholders = [host('one', 'expired', { configProfileInboundUuid: null }), host('two', 'renew', { configProfileInboundUuid: null })];
    assert.equal(buildClientAutoBalancer(template, placeholders, outbound), null);
});

test('preserves network-only block rules; refuses conflicting unconditional direct routing', () => {
    const hosts = [host('a'), host('b')];
    const blockUdp = { ...template, routing: { rules: [{ type: 'field', network: 'udp', outboundTag: 'block' }] } } as XrayJsonConfig;
    const auto=buildClientAutoBalancer(blockUdp, hosts, outbound)! as any;
    assert.equal(auto.routing.rules[0].outboundTag,'block');
    const alwaysDirect={...template,routing:{rules:[{type:'field',network:'tcp,udp',outboundTag:'direct'}]}} as XrayJsonConfig;
    assert.equal(buildClientAutoBalancer(alwaysDirect,hosts,outbound),null);
});

test('configurable name, strategies and explicit pool are honored; exclusions win', () => {
    const hosts = [
        host('a'), host('b'), host('c'), host('not-selected'), host('mobile', '4G MegaFon'),
        host('hidden', 'hidden', { isHidden: true }),
        host('disabled', 'disabled', { isDisabled: true }),
    ];
    for (const strategy of ['leastLoad', 'leastPing', 'roundRobin', 'random'] as const) {
        const configured = {
            ...template,
            remnawave: { autoBalancer: true, autoBalancerSettings: {
                name: 'Мой автоподбор', strategy,
                includeHostUuids: ['a','b','c','mobile','hidden','disabled'],
                excludeHostUuids: ['b'],
            } },
        };
        const before = JSON.stringify(configured);
        const auto = buildClientAutoBalancer(configured, hosts, outbound)! as any;
        assert.equal(auto.remarks, 'Мой автоподбор');
        assert.equal(auto.routing.balancers[0].strategy.type, strategy);
        assert.equal('settings' in auto.routing.balancers[0].strategy, strategy === 'leastLoad');
        assert.deepEqual(auto.burstObservatory.subjectSelector, ['proxy', 'proxy-rw-client-auto-2']);
        assert.deepEqual(auto.outbounds.slice(0, -1).map((o: any) => o.id), ['a','c']);
        assert.equal('remnawave' in auto, false);
        assert.equal(JSON.stringify(configured), before);
    }
});
test('allowlist cannot grant access beyond user subscription, dynamic exclusions include new hosts', () => {
    const selected = {
        ...template,
        remnawave: { autoBalancer: true, autoBalancerSettings: { includeHostUuids: ['a','absent'] } },
    };
    assert.equal(buildClientAutoBalancer(selected,[host('a'),host('another')],outbound),null);
    const excluded = {
        ...template,
        remnawave: { autoBalancer: true, autoBalancerSettings: { excludeHostUuids: ['a'] } },
    };
    assert.deepEqual(buildClientAutoBalancer(excluded,[host('a'),host('b'),host('new')],outbound)!.outbounds.slice(0,-1).map((o: any) => o.id),['b','new']);
});
test('disabled settings are stripped from regular entries and title collision prevents duplicate', () => {
    const custom = {
        ...template,
        remnawave: { autoBalancer: false, autoBalancerSettings: { name: 'Auto Custom' }, injectHosts: [] },
    };
    assert.deepEqual(withoutClientAutoBalancer(custom).remnawave, { injectHosts: [] });
    assert.equal(buildClientAutoBalancer(custom,[host('a'),host('b')],outbound),null);
    const active = { ...template, remnawave: { autoBalancer: true, autoBalancerSettings: { name: 'Auto Custom' } } };
    assert.equal(buildClientAutoBalancer(active,[host('a'),host('b'),host('c','Auto Custom')],outbound),null);
    assert.equal(buildClientAutoBalancer({...active,observatory:{}},[host('a'),host('b')],outbound),null);
});

test('the template contract accepts valid settings and rejects malformed strategy/UUIDs', async () => {
    const { RemnawaveInjectorSchema } = await import('../../../../libs/contract/models/xray-json-advanced/remnawave-injector.schema');
    const valid = { autoBalancer: true, autoBalancerSettings: {
        name: 'Пул', strategy: 'leastPing',
        includeHostUuids: ['10000000-0000-4000-8000-000000000001'],
        excludeHostUuids: ['10000000-0000-4000-8000-000000000002'],
    } };
    assert.deepEqual(RemnawaveInjectorSchema.parse(valid),valid);
    assert.equal(RemnawaveInjectorSchema.safeParse({ autoBalancer: true }).success,true);
    for (const bad of [{ strategy: 'fake' }, { name: '   ' }, { name: 'A\nB' },
        { includeHostUuids: [] }, { excludeHostUuids: ['not-a-uuid'] }, { unknown: true }]) {
        assert.equal(RemnawaveInjectorSchema.safeParse({ autoBalancer: true, autoBalancerSettings: bad }).success,false);
    }
});

test('host overrides with only virtual-entry preferences remain eligible; real injectors are not', () => {
    const plain = host('a');
    plain.clientOverrides.xrayJsonTemplate = { remnawave: { autoBalancer: true, autoBalancerSettings: { name: 'other' } } };
    const injected = host('b');
    injected.clientOverrides.xrayJsonTemplate = { remnawave: { autoBalancer: true, injectHosts: [] } };
    assert.equal(isAutoBalancerMember(plain),true);
    assert.equal(isAutoBalancerMember(injected),false);
});

test('templates with a routing script must not receive incompatible generated rules', () => {
    const scripted = { ...template, routing: { rules: [], script: 'return true' } } as unknown as XrayJsonConfig;
    assert.equal(buildClientAutoBalancer(scripted, [host('one'), host('two')], outbound), null);
});

test('auto JSON intercepts local DNS without touching the parent template or pool selection', () => {
    const local = {
        ...template,
        dns: { servers: ['127.0.0.1:5353'] },
        inbounds: [
            { tag: 'socks', protocol: 'socks' },
            { tag: 'http', protocol: 'http' },
            { tag: 'foreign-inbound', protocol: 'vless' },
        ],
    } as XrayJsonConfig;
    const before = JSON.stringify(local);
    const auto = buildClientAutoBalancer(local, [host('a'), host('b')], outbound)! as any;
    assert.equal(JSON.stringify(local), before);
    assert.deepEqual(auto.outbounds.map((x: any) => x.tag), ['proxy', 'proxy-rw-client-auto-2', 'direct', 'dns-out']);
    assert.deepEqual(auto.routing.rules[0], { type: 'field', inboundTag: ['socks', 'http', 'dns-in'], port: '53', outboundTag: 'dns-out' });
    assert.deepEqual(auto.routing.rules[1], template.routing.rules[0]);
    assert.deepEqual(auto.routing.balancers[0].selector, ['proxy', 'proxy-rw-client-auto-2']);
});
test('auto DNS respects existing resolver routes, including port ranges, and avoids tag conflicts', () => {
    const existing = {
        ...template, dns: { servers: ['1.1.1.1'] },
        inbounds: [{ tag: 'socks', protocol: 'socks' }],
        outbounds: [...template.outbounds, { tag: 'dns-out', protocol: 'dns', settings: {} }],
        routing: { rules: [{ type: 'field', port: '50-60', outboundTag: 'dns-out' }, ...template.routing.rules] },
    } as XrayJsonConfig & { routing: { rules: Array<Record<string, unknown>> } };
    const auto = buildClientAutoBalancer(existing, [host('a'), host('b')], outbound)! as any;
    assert.equal(auto.outbounds.filter((x: any) => x.tag === 'dns-out').length, 1);
    assert.deepEqual(auto.routing.rules[0], existing.routing.rules[0]);
    const conflict = { ...existing, outbounds: [...template.outbounds, { tag: 'dns-out', protocol: 'freedom', settings: {} }], routing: template.routing };
    const conflictAuto = buildClientAutoBalancer(conflict, [host('a'), host('b')], outbound)! as any;
    assert.equal(conflictAuto.outbounds.filter((x: any) => x.tag === 'dns-out').length, 1);
    assert.equal(conflictAuto.routing.rules[0].outboundTag, 'direct');
});
