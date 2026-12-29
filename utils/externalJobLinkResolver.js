'use strict';

const axios = require('axios');
const { htmlElements, textContent } = require('./importMarkup');
const { normalizeExternalJobUrl } = require('./externalJobUrl');

const APPLY_TERMS = /\b(apply|application|submit|continue)\b|تقدم|تقديم|قدّم|postuler|bewerben/i;
const EXCLUDED_TERMS = /\b(login|log in|sign in|register|saved?|share)\b/i;

function isJoobleUrl(value) {
    try {
        const host = new URL(value).hostname.toLowerCase();
        return host === 'jooble.org' || host.endsWith('.jooble.org');
    } catch (_) {
        return false;
    }
}

function responseUrl(response, fallback) {
    return response?.request?.res?.responseUrl || response?.request?._redirectable?._currentUrl || fallback;
}

async function requestPage(url, httpClient) {
    return httpClient.get(url, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; HirlyJobLinkResolver/1.0)',
            'Accept': 'text/html,application/xhtml+xml'
        },
        timeout: 12000,
        maxRedirects: 5,
        maxContentLength: 2 * 1024 * 1024,
        responseType: 'text',
        validateStatus: status => status >= 200 && status < 400
    });
}

function findApplyCandidates(html, pageUrl) {
    if (typeof html !== 'string' || !html) return [];
    const candidates = [];

    htmlElements(html, node => node.name === 'a' && node.attribs.href).forEach(element => {
        const href = element.attribs['href'];
        const signal = [
            textContent(element),
            element.attribs['class'],
            element.attribs['id'],
            element.attribs['aria-label'],
            element.attribs['data-testid']
        ].filter(Boolean).join(' ');

        if (!APPLY_TERMS.test(signal) || EXCLUDED_TERMS.test(signal)) return;
        const normalized = normalizeExternalJobUrl(href, { baseUrl: pageUrl });
        if (!normalized) return;

        let score = APPLY_TERMS.test(textContent(element)) ? 4 : 2;
        if (!isJoobleUrl(normalized)) score += 4;
        if (/apply/i.test(href)) score += 1;
        candidates.push({ url: normalized, score });
    });

    return candidates.sort((a, b) => b.score - a.score);
}

async function resolveJoobleJobUrl(sourceUrl, options = {}) {
    const normalizedSource = normalizeExternalJobUrl(sourceUrl);
    if (!normalizedSource || !isJoobleUrl(normalizedSource)) return normalizedSource;

    const httpClient = options.httpClient || axios;
    try {
        const pageResponse = await requestPage(normalizedSource, httpClient);
        const finalPageUrl = normalizeExternalJobUrl(responseUrl(pageResponse, normalizedSource));
        if (finalPageUrl && !isJoobleUrl(finalPageUrl)) return finalPageUrl;

        const pageUrl = finalPageUrl || normalizedSource;
        const candidates = findApplyCandidates(pageResponse.data, pageUrl).slice(0, 3);
        for (const candidate of candidates) {
            if (!isJoobleUrl(candidate.url)) return candidate.url;
            try {
                const applyResponse = await requestPage(candidate.url, httpClient);
                const resolved = normalizeExternalJobUrl(responseUrl(applyResponse, candidate.url));
                if (resolved && !isJoobleUrl(resolved)) return resolved;
            } catch (_) {
                // Try the next deterministic Apply candidate.
            }
        }
    } catch (_) {
        // Jooble remains a reliable fallback when resolution is blocked or times out.
    }

    return normalizedSource;
}

module.exports = { isJoobleUrl, findApplyCandidates, resolveJoobleJobUrl };
