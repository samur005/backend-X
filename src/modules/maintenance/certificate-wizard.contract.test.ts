import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CERTIFICATE_WIZARD_RELEASE_VERIFIED, validateCertificateWizard, validateMaintenanceRequest } from './maintenance.transport';
const issue={kind:'issue',domain:'vpn.example.com',source:'standalone',wildcard:false};
const renewal={kind:'renew',name:'vpn.example.com-0001',force:false};
test('certificate plan supports exact issue or renew payload only',()=>{
    validateCertificateWizard('certificates.plan',issue);validateCertificateWizard('certificates.plan',renewal);
    for (const patch of [{domain:'https://example.com'},{domain:'127.0.0.1'},{domain:'bad.local'},{domain:'EXAMPLE.COM'},{source:'/root/token'},{wildcard:true},{shell:'cmd'}])assert.throws(()=>validateCertificateWizard('certificates.plan',{...issue,...patch}));
    for (const patch of [{name:'../secret'},{force:'true'},{hook:'cmd'}])assert.throws(()=>validateCertificateWizard('certificates.plan',{...renewal,...patch}));
});
test('certificate apply/recover only accept opaque single-use IDs',()=>{
    validateCertificateWizard('certificates.catalog',{});validateCertificateWizard('certificates.apply',{planId:'a'.repeat(32)});validateCertificateWizard('certificates.recover',{operationId:'b'.repeat(32)});
    assert.throws(()=>validateCertificateWizard('certificates.apply',{planId:'a'.repeat(32),domain:'other.com'}));assert.throws(()=>validateCertificateWizard('certificates.recover',{operationId:'../wrong'}));
    if(!CERTIFICATE_WIZARD_RELEASE_VERIFIED)assert.throws(()=>validateMaintenanceRequest({action:'certificates.apply',payload:{planId:'a'.repeat(32)},confirm:true}));
});
