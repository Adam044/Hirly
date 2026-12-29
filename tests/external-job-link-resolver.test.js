'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { findApplyCandidates, resolveJoobleJobUrl } = require('../utils/externalJobLinkResolver');

test('extracts and prioritizes an outbound Apply destination', () => {
    const candidates = findApplyCandidates(`
        <a href="/login">Sign in</a>
        <a class="apply-button" href="https://company.example/jobs/42?utm_source=jooble">Apply now</a>
    `, 'https://jooble.org/jdp/42');

    assert.equal(candidates[0].url, 'https://company.example/jobs/42');
});

test('returns a final non-Jooble HTTP redirect destination', async () => {
    const httpClient = {
        get: async () => ({
            data: '',
            request: { res: { responseUrl: 'https://company.example/apply/42' } }
        })
    };

    assert.equal(
        await resolveJoobleJobUrl('https://jooble.org/jdp/42', { httpClient }),
        'https://company.example/apply/42'
    );
});

test('keeps Jooble as fallback when no verified destination is available', async () => {
    const httpClient = {
        get: async () => ({
            data: '<html><a href="/login">Sign in</a></html>',
            request: { res: { responseUrl: 'https://jooble.org/jdp/42' } }
        })
    };

    assert.equal(
        await resolveJoobleJobUrl('https://jooble.org/jdp/42', { httpClient }),
        'https://jooble.org/jdp/42'
    );
});

test('follows a Jooble Apply link that redirects to the employer', async () => {
    let requestCount = 0;
    const httpClient = {
        get: async url => {
            requestCount += 1;
            if (requestCount === 1) {
                return {
                    data: '<a class="apply-button" href="/redirect/42">Apply now</a>',
                    request: { res: { responseUrl: url } }
                };
            }
            return {
                data: '',
                request: { res: { responseUrl: 'https://company.example/careers/42' } }
            };
        }
    };

    assert.equal(
        await resolveJoobleJobUrl('https://jooble.org/jdp/42', { httpClient }),
        'https://company.example/careers/42'
    );
    assert.equal(requestCount, 2);
});
