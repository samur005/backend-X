/**
 * cert_source=auto: the concrete host name node-X picked for an inbound, from
 * its sing-box status. '' when the inbound has no auto certificate, or when the
 * reported name is a wildcard / IP (unusable as an SNI).
 * Combined Remnawave X work is AGPL-3.0-only.
 */
export function reportedAutoCertDomain(
    inbound: { certificate?: { source?: string; domain?: string } } | undefined,
): string {
    const domain = (inbound?.certificate?.domain ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (!domain || domain.includes('*') || domain.includes(':') || /^[\d.]+$/.test(domain)) {
        return '';
    }
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
        return '';
    }
    return domain;
}

/**
 * SNI for a subscription link of an AnyTLS / naive listener. A manual SNI wins
 * (listener, then the settings default). Only cert_source=auto with no manual
 * SNI falls back to the certificate domain node-X reported for this node.
 */
export function resolveLinkSni(options: {
    instanceSni: string;
    defaultSni: string;
    certSource: string;
    autoCertDomain: string;
}): string {
    const manual = options.instanceSni.trim() || options.defaultSni.trim();
    if (manual) {
        return manual;
    }
    return options.certSource === 'auto' ? options.autoCertDomain.trim() : '';
}
