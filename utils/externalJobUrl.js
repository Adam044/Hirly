'use strict';

const TRACKING_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    'gclid', 'fbclid', 'msclkid', 'mc_cid', 'mc_eid', 'ref_src'
]);

const REDIRECT_PARAMS = ['url', 'target', 'destination', 'redirect', 'redirect_url'];

function isUnsafeHostname(hostname) {
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
    if (/^(0|127)\./.test(host) || /^10\./.test(host) || /^169\.254\./.test(host) || /^192\.168\./.test(host)) return true;
    const private172 = host.match(/^172\.(\d{1,3})\./);
    if (private172 && Number(private172[1]) >= 16 && Number(private172[1]) <= 31) return true;
    if (host === '::1' || (host.includes(':') && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')))) return true;
    return false;
}

function parseCandidate(value, baseUrl) {
    if (typeof value !== 'string') return null;
    let candidate = value.trim().replace(/&amp;/gi, '&');
    if (!candidate || candidate.length > 4096) return null;
    if (/^www\./i.test(candidate)) candidate = `https://${candidate}`;

    try {
        const url = baseUrl ? new URL(candidate, baseUrl) : new URL(candidate);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        if (!url.hostname || url.username || url.password || isUnsafeHostname(url.hostname)) return null;
        return url;
    } catch (_) {
        return null;
    }
}

function normalizeExternalJobUrl(value, options = {}) {
    let url = parseCandidate(value, options.baseUrl);
    if (!url) return null;

    // Prefer the real destination when a conventional redirect parameter contains one.
    for (const name of REDIRECT_PARAMS) {
        const nested = url.searchParams.get(name);
        const destination = nested ? parseCandidate(nested) : null;
        if (destination) {
            url = destination;
            break;
        }
    }

    for (const name of [...url.searchParams.keys()]) {
        if (TRACKING_PARAMS.has(name.toLowerCase())) url.searchParams.delete(name);
    }

    const normalized = url.toString();
    return normalized.length <= 2048 ? normalized : null;
}

function pickExternalJobUrl(candidates, options = {}) {
    for (const candidate of candidates || []) {
        const normalized = normalizeExternalJobUrl(candidate, options);
        if (normalized) return normalized;
    }
    return null;
}

module.exports = { normalizeExternalJobUrl, pickExternalJobUrl };
