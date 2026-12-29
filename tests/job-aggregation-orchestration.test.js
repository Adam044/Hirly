'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const JobAggregationService = require('../services/jobAggregationService');

test('startAggregation accepts one run atomically and rejects an overlapping run', async () => {
    const service = Object.create(JobAggregationService.prototype);
    service.isWorking = false;
    service.status = { isWorking: false };
    service.createRunRecord = async () => 91;
    service.finishRunRecord = async () => {};
    service.addLog = () => {};

    let finish;
    service.runAggregation = () => new Promise(resolve => { finish = resolve; });

    const first = await service.startAggregation({ trigger: 'manual' });
    const second = await service.startAggregation({ trigger: 'manual' });
    assert.deepEqual(first, { accepted: true, runId: 91 });
    assert.equal(second.accepted, false);
    assert.equal(service.isWorking, true);

    finish({ status: 'completed', jobsFound: 2, jobsSaved: 1 });
    await service.currentRunPromise;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(service.isWorking, false);
});

test('unsupported custom sources fail explicitly instead of reporting a fake scan', async () => {
    const service = Object.create(JobAggregationService.prototype);
    await assert.rejects(
        service.collectCustomSource({ active: true, type: 'api', name: 'Unknown API', base_url: 'https://example.com' }),
        /No api adapter is configured/
    );
});

test('Stop interrupts a Jobs.ps navigation, closes only the collector context and records a stopped run', async t => {
    const { chromium } = require('playwright-extra');
    const service = new JobAggregationService({});
    const results = [];
    let closeCount = 0;
    let rejectNavigation;
    let navigationStarted;
    const navigating = new Promise(resolve => { navigationStarted = resolve; });

    t.mock.method(chromium, 'launchPersistentContext', async (profile, options) => {
        assert.match(profile, /[\\/]edge$/);
        assert.equal(options.channel, 'msedge');
        return {
            addInitScript: async () => {},
            newPage: async () => ({
                goto: () => new Promise((resolve, reject) => {
                    rejectNavigation = reject;
                    navigationStarted();
                }),
                close: async () => {}
            }),
            close: async () => {
                closeCount++;
                rejectNavigation(new Error('Context closed'));
            }
        };
    });
    service.createRunRecord = async () => 92;
    service.finishRunRecord = async (id, result) => { results.push({ id, status: result.status }); };
    service.runAggregation = async () => {
        await service.collectCustomSource({
            type: 'scraper',
            name: 'Jobs.ps',
            base_url: 'https://www.jobs.ps/',
            config: { selectors: {} }
        });
        return { status: service.shouldStop ? 'stopped' : 'completed' };
    };

    await service.startAggregation();
    await navigating;
    const run = service.currentRunPromise;
    assert.equal(service.stopAggregation(), true);
    assert.equal(service.getStatus().stopRequested, true);
    await run;

    assert.equal(closeCount, 1);
    assert.equal(service.getStatus().isWorking, false);
    assert.equal(service.getStatus().stopRequested, false);
    assert.deepEqual(results, [{ id: 92, status: 'stopped' }]);
});

test('handleChallenge raises a clear error when Cloudflare verification is required', async () => {
    const PalestineCollector = require('../services/palestineCollector');
    const collector = new PalestineCollector(() => {});

    const page = {};
    const response = { headerValue: async () => 'challenge' };
    await assert.rejects(collector.handleChallenge(page, response, {}), /Cloudflare verification/);
    await assert.rejects(collector.handleChallenge(page, response, { isAuto: true }), /Cloudflare verification/);
});
