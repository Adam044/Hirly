'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeExternalJobUrl, pickExternalJobUrl } = require('../utils/externalJobUrl');

test('normalizes safe application links and removes marketing parameters', () => {
    assert.equal(
        normalizeExternalJobUrl(' https://company.example/jobs/42?utm_source=feed&department=eng '),
        'https://company.example/jobs/42?department=eng'
    );
});

test('unwraps conventional redirect links to their real destination', () => {
    assert.equal(
        normalizeExternalJobUrl('https://board.example/redirect?url=https%3A%2F%2Fcompany.example%2Fapply%2F42'),
        'https://company.example/apply/42'
    );
});

test('supports relative links when the collector supplies a base URL', () => {
    assert.equal(
        normalizeExternalJobUrl('/jobs/42', { baseUrl: 'https://jobs.example/list' }),
        'https://jobs.example/jobs/42'
    );
});

test('rejects unsafe, invalid, and internal-network destinations', () => {
    assert.equal(normalizeExternalJobUrl('javascript:alert(1)'), null);
    assert.equal(normalizeExternalJobUrl('http://localhost:3000/jobs/1'), null);
    assert.equal(normalizeExternalJobUrl('https://192.168.1.4/apply'), null);
    assert.equal(normalizeExternalJobUrl('http://169.254.169.254/latest/meta-data'), null);
    assert.equal(normalizeExternalJobUrl('https://fcc.com/jobs'), 'https://fcc.com/jobs');
});

test('chooses the first valid candidate', () => {
    assert.equal(
        pickExternalJobUrl(['', 'mailto:jobs@example.com', 'https://company.example/apply']),
        'https://company.example/apply'
    );
});
