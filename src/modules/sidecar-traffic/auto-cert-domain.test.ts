import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { reportedAutoCertDomain, resolveLinkSni } from './auto-cert-domain';

describe('auto certificate domain from the node status', () => {
    it('takes the reported concrete domain', () => {
        assert.equal(
            reportedAutoCertDomain({
                certificate: { source: 'auto', domain: 'Node1.Example.Test.' },
            }),
            'node1.example.test',
        );
    });

    it('ignores a missing certificate, wildcards and IP literals', () => {
        assert.equal(reportedAutoCertDomain(undefined), '');
        assert.equal(reportedAutoCertDomain({}), '');
        assert.equal(reportedAutoCertDomain({ certificate: { domain: '*.example.test' } }), '');
        assert.equal(reportedAutoCertDomain({ certificate: { domain: '203.0.113.7' } }), '');
    });
});

describe('link SNI for cert_source=auto', () => {
    const base = {
        instanceSni: '',
        defaultSni: '',
        certSource: 'auto',
        autoCertDomain: 'node1.example.test',
    };

    it('uses the domain the node reported when the SNI is empty', () => {
        assert.equal(resolveLinkSni(base), 'node1.example.test');
    });

    it('a manual SNI (listener or settings default) wins', () => {
        assert.equal(
            resolveLinkSni({ ...base, instanceSni: 'manual.example.test' }),
            'manual.example.test',
        );
        assert.equal(
            resolveLinkSni({ ...base, defaultSni: 'default.example.test' }),
            'default.example.test',
        );
    });

    it('does not use the node domain for other sources, and omits SNI when the node has not reported', () => {
        assert.equal(resolveLinkSni({ ...base, certSource: 'self-signed' }), '');
        assert.equal(resolveLinkSni({ ...base, autoCertDomain: '' }), '');
    });
});
