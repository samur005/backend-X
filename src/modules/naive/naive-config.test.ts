import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    NAIVE_DEFAULT_LISTEN_PORT,
    formatAlpn,
    parseAlpn,
    naiveAutoDomains,
    resolveCertSource,
    resolveNaiveNetwork,
    naiveLinkSelectConflicts,
    resolveInstanceLegacyLinkValue,
    resolveNaiveIncludeLegacyLink,
    resolveNaiveLinkSelect,
    validateLinkSelect,
    validateLegacyLink,
    resolveQuicCongestion,
    validateCredentials,
    validateListenPort,
    validateNaiveInstance,
    validateNaiveSettings,
} from './naive-config';

describe('naive defaults', () => {
    it('uses the reserved sidecar port', () => {
        assert.equal(NAIVE_DEFAULT_LISTEN_PORT, 56012);
    });
});

describe('validateListenPort', () => {
    it('refuses 443 (Xray) and out-of-range ports', () => {
        assert.match(validateListenPort(443) ?? '', /reserved for Xray/);
        assert.ok(validateListenPort(0));
        assert.ok(validateListenPort(70000));
        assert.ok(validateListenPort(1.5));
    });

    it('accepts the default port', () => {
        assert.equal(validateListenPort(56012), null);
    });
});

describe('network and congestion control', () => {
    it('resolves instance, then settings, then both', () => {
        assert.equal(resolveNaiveNetwork('tcp', 'udp'), 'tcp');
        assert.equal(resolveNaiveNetwork('', 'udp'), 'udp');
        assert.equal(resolveNaiveNetwork('', ''), 'both');
        assert.equal(resolveNaiveNetwork('weird', 'weird'), 'both');
    });

    it('leaves congestion control unset unless it is a known value', () => {
        assert.equal(resolveQuicCongestion('', ''), undefined);
        assert.equal(resolveQuicCongestion('', 'cubic'), 'cubic');
        assert.equal(resolveQuicCongestion('reno', 'cubic'), 'reno');
        assert.equal(resolveQuicCongestion('bbr2', ''), undefined);
    });

    it('validates them in settings and instances', () => {
        assert.ok(validateNaiveSettings({ defaultNetwork: '' }));
        assert.ok(validateNaiveSettings({ defaultNetwork: 'quic' }));
        assert.equal(validateNaiveSettings({ defaultNetwork: 'both' }), null);
        assert.ok(validateNaiveSettings({ defaultQuicCongestionControl: 'vegas' }));
        assert.equal(validateNaiveSettings({ defaultQuicCongestionControl: '' }), null);
        assert.equal(validateNaiveInstance({ network: '' }), null);
        assert.ok(validateNaiveInstance({ network: 'sctp' }));
        assert.ok(validateNaiveInstance({ quicCongestionControl: 'x' }));
        assert.ok(validateNaiveInstance({ listenPort: 443 }));
    });
});

describe('alpn', () => {
    it('is empty by default (naive negotiates h2 / h3 itself)', () => {
        assert.deepEqual(parseAlpn(''), []);
        assert.deepEqual(parseAlpn(undefined), []);
    });

    it('splits, trims and joins', () => {
        assert.deepEqual(parseAlpn(' h2 , http/1.1,'), ['h2', 'http/1.1']);
        assert.equal(formatAlpn(['h2', ' http/1.1 ']), 'h2,http/1.1');
    });
});

describe('validateCredentials', () => {
    it('needs a name and a password', () => {
        assert.ok(validateCredentials('', 'x'));
        assert.ok(validateCredentials('u', ''));
        assert.equal(validateCredentials('alice', 'p@ss w0rd'), null);
    });

    it("refuses ':' in the name and control characters", () => {
        assert.match(validateCredentials('a:b', 'x') ?? '', /Basic/);
        assert.ok(validateCredentials('a\nb', 'x'));
        assert.ok(validateCredentials('a', 'x\u0000y'));
    });

    it('accepts non-ASCII names', () => {
        assert.equal(validateCredentials('дима', 'пароль 1'), null);
    });
});

describe('resolveCertSource', () => {
    it('defaults to auto (node-side search) and detects pem and files', () => {
        assert.equal(resolveCertSource({}), 'auto');
        assert.equal(resolveCertSource({ certSource: 'self-signed' }), 'self-signed');
        assert.equal(
            resolveCertSource({ certSource: 'auto', certificatePem: 'c', keyPem: 'k' }),
            'auto',
        );
        assert.equal(resolveCertSource({ certificatePem: 'c', keyPem: 'k' }), 'pem');
        assert.equal(resolveCertSource({ certificatePath: '/c', keyPath: '/k' }), 'files');
        assert.equal(resolveCertSource({ certSource: 'files' }), 'files');
    });

    it('requires both halves for an explicit pem or files source', () => {
        assert.ok(validateNaiveInstance({ certSource: 'pem', certificatePem: 'c' }));
        assert.ok(validateNaiveInstance({ certSource: 'files', certificatePath: '/c' }));
        assert.equal(
            validateNaiveInstance({ certSource: 'files', certificatePath: '/c', keyPath: '/k' }),
            null,
        );
    });
});

describe('cert_source auto', () => {
    it('is a valid source with no panel-side requirements', () => {
        assert.equal(validateNaiveInstance({ certSource: 'auto' }), null);
        assert.ok(validateNaiveInstance({ certSource: 'magic' }));
    });

    it('auto domains keep host names only, in order, de-duplicated', () => {
        assert.deepEqual(
            naiveAutoDomains([
                'Node.Example.com.',
                '203.0.113.7',
                '2001:db8::1',
                '',
                null,
                'node.example.com',
                'localhost',
                'bad/host',
                'edge.example.org',
            ]),
            ['node.example.com', 'edge.example.org'],
        );
    });
});

describe('subscription link selection', () => {
    it('instance override wins, empty inherits the settings default, unknown falls back to all', () => {
        assert.equal(resolveNaiveLinkSelect('h2', 'h3'), 'h2');
        assert.equal(resolveNaiveLinkSelect('', 'h3'), 'h3');
        assert.equal(resolveNaiveLinkSelect('', ''), 'all');
        assert.equal(resolveNaiveLinkSelect(undefined, undefined), 'all');
        assert.equal(resolveNaiveLinkSelect('bogus', 'h2'), 'h2');
    });

    it('legacy link override: on / off / inherit', () => {
        assert.equal(resolveNaiveIncludeLegacyLink('on', false), true);
        assert.equal(resolveNaiveIncludeLegacyLink('off', true), false);
        assert.equal(resolveNaiveIncludeLegacyLink('', true), true);
        assert.equal(resolveNaiveIncludeLegacyLink('', false), false);
        assert.equal(resolveInstanceLegacyLinkValue('x'), '');
        assert.equal(resolveInstanceLegacyLinkValue('off'), 'off');
    });

    it('validates the values', () => {
        assert.equal(validateLinkSelect('all', false), null);
        assert.ok(validateLinkSelect('', false));
        assert.equal(validateLinkSelect('', true), null);
        assert.ok(validateLinkSelect('h4', true));
        assert.equal(validateLegacyLink(''), null);
        assert.equal(validateLegacyLink('on'), null);
        assert.ok(validateLegacyLink('yes'));
        assert.ok(validateNaiveInstance({ linkSelect: 'h4' }));
        assert.equal(validateNaiveInstance({ linkSelect: '', includeLegacyLink: 'off' }), null);
        assert.ok(validateNaiveSettings({ defaultLinkSelect: '' }));
    });

    it('detects a link choice the network does not serve', () => {
        assert.equal(naiveLinkSelectConflicts('h3', 'tcp'), true);
        assert.equal(naiveLinkSelectConflicts('h2', 'udp'), true);
        assert.equal(naiveLinkSelectConflicts('h3', 'udp'), false);
        assert.equal(naiveLinkSelectConflicts('h2', 'tcp'), false);
        assert.equal(naiveLinkSelectConflicts('all', 'tcp'), false);
        assert.equal(naiveLinkSelectConflicts('h3', 'both'), false);
    });
});
