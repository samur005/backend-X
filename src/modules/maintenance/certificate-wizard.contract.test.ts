import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CERTIFICATE_WIZARD_RELEASE_VERIFIED, validateCertificateWizard, validateMaintenanceRequest } from './maintenance.transport';
const issue={kind:'issue',domain:'vpn.example.com',source:'standalone',wildcard:false};
const renewal={kind:'renew',name:'vpn.example.com-0001',force:false};
const savedWebroot={...issue,source:'vpn.example.com-0001'};
test('certificate plan supports exact issue or renew payload only',()=>{
    validateCertificateWizard('certificates.plan',issue);validateCertificateWizard('certificates.plan',renewal);
    validateCertificateWizard('certificates.plan',savedWebroot);
    assert.throws(()=>validateCertificateWizard('certificates.plan',{...savedWebroot,wildcard:true}));
    for(const override of [{method:'dns-cloudflare'},{authenticator:'dns-bunny'},{credentials:'/root/token'},{server:'https://ca.example.net/directory'},{http01Port:5002}])
        assert.throws(()=>validateCertificateWizard('certificates.plan',{...savedWebroot,...override}));
    for (const patch of [{domain:'https://example.com'},{domain:'127.0.0.1'},{domain:'bad.local'},{domain:'EXAMPLE.COM'},{source:'/root/token'},{wildcard:true},{shell:'cmd'}])assert.throws(()=>validateCertificateWizard('certificates.plan',{...issue,...patch}));
    for (const patch of [{name:'../secret'},{force:'true'},{hook:'cmd'}])assert.throws(()=>validateCertificateWizard('certificates.plan',{...renewal,...patch}));
});
test('certificate apply/recover only accept opaque single-use IDs',()=>{
    validateCertificateWizard('certificates.catalog',{});validateCertificateWizard('certificates.apply',{planId:'a'.repeat(32)});validateCertificateWizard('certificates.recover',{operationId:'b'.repeat(32)});
    assert.throws(()=>validateCertificateWizard('certificates.apply',{planId:'a'.repeat(32),domain:'other.com'}));assert.throws(()=>validateCertificateWizard('certificates.recover',{operationId:'../wrong'}));
    assert.equal(CERTIFICATE_WIZARD_RELEASE_VERIFIED,true);
    assert.deepEqual(validateMaintenanceRequest({action:'certificates.catalog'}),{action:'certificates.catalog',payload:{},confirm:false});
    for(const payload of [issue,savedWebroot,renewal])
        assert.deepEqual(validateMaintenanceRequest({action:'certificates.plan',payload}),{action:'certificates.plan',payload,confirm:false});
    for(const [action,payload] of [
        ['certificates.apply',{planId:'a'.repeat(32)}],
        ['certificates.recover',{operationId:'b'.repeat(32)}],
    ] as const) {
        assert.throws(()=>validateMaintenanceRequest({action,payload}),/Explicit confirmation required/);
        assert.deepEqual(validateMaintenanceRequest({action,payload,confirm:true}),{action,payload,confirm:true});
    }
    for(const payload of [{...savedWebroot,wildcard:true},{...issue,method:'dns-gcore'},{...issue,server:'https://ca.example.net/directory'}])
        assert.throws(()=>validateMaintenanceRequest({action:'certificates.plan',payload}));
    for(const action of ['certificates.issue','certificates.dns','certificates.exec'])
        assert.throws(()=>validateMaintenanceRequest({action,payload:{},confirm:true}));
});
