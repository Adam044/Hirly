/**
 * Palestine Collector Warmup Script
 *
 * Opens a genuine, non-automated Microsoft Edge window so you can solve the
 * Cloudflare Turnstile challenge for jobs.ps. The solved cf_clearance cookie is
 * written into the shared .browser-data/edge profile, which the aggregator then
 * reuses — so the automated collector never has to fight the challenge itself.
 *
 * Usage: node scripts/warmup-palestine.js
 */

const { launchPlainEdge, findEdgeExecutable } = require('../services/palestineCollector');

async function warmup() {
    console.log('---------------------------------------------------------');
    console.log('🚀 PALESTINE COLLECTOR WARMUP');
    console.log('---------------------------------------------------------');

    const exe = findEdgeExecutable();
    if (!exe) {
        console.error('❌ Could not find Microsoft Edge (msedge.exe). Is Edge installed?');
        process.exit(1);
    }
    console.log(`Using browser: ${exe}`);
    console.log('Launching a normal Microsoft Edge window (no automation)...\n');
    console.log('ACTION REQUIRED:');
    console.log('1. If you see a Cloudflare "Verify you are not a bot" box, CLICK IT.');
    console.log('2. Wait until the jobs.ps homepage fully loads.');
    console.log('3. CLOSE the Edge window. The session is saved automatically.');
    console.log('---------------------------------------------------------\n');

    try {
        await launchPlainEdge('https://www.jobs.ps/', console.log);
        console.log('\n✅ Edge closed. Cloudflare clearance saved to .browser-data/edge.');
        console.log('   You can now run the aggregator.');
    } catch (error) {
        console.error('Fatal error:', error.message);
        process.exit(1);
    }
}

warmup();
