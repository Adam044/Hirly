const { chromium } = require('playwright-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

// Persistent Edge profile shared with scripts/warmup-palestine.js so a manual
// Cloudflare solve is remembered across runs.
const USER_DATA_DIR = path.resolve('.browser-data', 'edge');

// Cloudflare Turnstile blocks browsers driven by automation. Apply the stealth
// evasions (webdriver flag, chrome runtime/csi/loadTimes, plugins, mimeTypes,
// WebGL vendor, permissions, iframe.contentWindow, codecs, ...).
// `user-agent-override` is dropped on purpose: it rewrites client hints to
// Google-Chrome brands, which would clash with Edge's authentic UA + sec-ch-ua.
const stealth = StealthPlugin();
stealth.enabledEvasions.delete('user-agent-override');
chromium.use(stealth);

// Launch options shared by every Playwright open of the persistent profile.
const CONTEXT_OPTIONS = {
    channel: 'msedge',
    headless: false,
    timeout: 60000,
    viewport: null,
    // Drop Playwright's default automation flag; the stealth plugin also masks
    // navigator.webdriver and the other CDP fingerprints.
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-infobars',
        '--start-maximized'
    ]
};

// Resolve the real Microsoft Edge binary. We need it to run a browser that is
// NOT driven by Playwright/CDP, so Cloudflare trusts it enough to pass.
function findEdgeExecutable() {
    const roots = [process.env['ProgramFiles(x86)'], process.env['ProgramFiles'], process.env['LOCALAPPDATA']];
    for (const root of roots) {
        if (!root) continue;
        const candidate = path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
        try { if (fs.existsSync(candidate)) return candidate; } catch { /* ignore */ }
    }
    return null;
}

// Open a genuine, non-automated Edge window on the shared profile and resolve
// once the user closes it. Cloudflare trusts this browser, so the solved
// cf_clearance cookie is written into the profile the collector later reuses.
function launchPlainEdge(url, onLog = () => {}) {
    const exe = findEdgeExecutable();
    if (!exe) return Promise.reject(new Error('Microsoft Edge executable not found.'));
    onLog('[Jobs.ps] Opening a real Microsoft Edge window — solve the Cloudflare box, then CLOSE the window to continue.', 'warn');
    return new Promise((resolve, reject) => {
        const child = spawn(exe, [
            `--user-data-dir=${USER_DATA_DIR}`,
            '--start-maximized',
            '--no-first-run',
            '--no-default-browser-check',
            url
        ], { stdio: 'ignore' });
        const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } resolve(); }, 5 * 60 * 1000);
        child.once('error', (err) => { clearTimeout(timer); reject(err); });
        child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
}

class PalestineCollector {
    constructor(addLog, dbPool) {
        this.addLog = addLog;
        this.dbPool = dbPool;
        this.context = null;
    }

    async detectChallenge(page, response) {
        if (response && await response.headerValue('cf-mitigated').catch(() => null) === 'challenge') return true;
        const selectorHit = await page
            .locator('#challenge-form, #cf-challenge-running, #challenge-stage, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]')
            .first()
            .isVisible()
            .catch(() => false);
        if (selectorHit) return true;
        return /^just a moment/i.test(await page.title().catch(() => ''));
    }

    async handleChallenge(page, response, options) {
        if (!await this.detectChallenge(page, response)) {
            if (response && !response.ok()) throw new Error(`Jobs.ps returned HTTP ${response.status()}.`);
            return;
        }
        throw new Error(options.isAuto
            ? 'Jobs.ps requires Cloudflare verification. Run the aggregation once manually to solve it.'
            : 'Jobs.ps Cloudflare verification is still required.');
    }

    async launchContext() {
        this.addLog('[Jobs.ps] Opening Microsoft Edge.');
        return chromium.launchPersistentContext(USER_DATA_DIR, CONTEXT_OPTIONS);
    }

    // Cloudflare Turnstile never validates inside a Playwright-driven window, so
    // when a challenge is detected we hand it to a genuinely non-automated Edge,
    // let the user solve it there, then relaunch Playwright on the now-cleared
    // profile (the cf_clearance cookie lives in the shared user data dir).
    async ensureClearance(source, options) {
        const probe = await this.context.newPage();
        let challenged;
        try {
            const response = await probe.goto(source.base_url, { waitUntil: 'domcontentloaded', timeout: 30000 });
            challenged = await this.detectChallenge(probe, response);
        } catch (error) {
            this.addLog(`[Jobs.ps] Preflight navigation warning: ${error.message}`, 'warn');
            challenged = true;
        } finally {
            await probe.close().catch(() => {});
        }
        if (options.signal?.aborted) throw new Error('Jobs.ps collector aborted.');
        if (!challenged) return;

        if (options.isAuto) throw new Error('Jobs.ps requires Cloudflare verification. Run a manual aggregation to solve it.');

        this.onVerificationChange?.(true);
        try {
            options.signal?.throwIfAborted();
            this.addLog('[Jobs.ps] Cloudflare verification required. Switching to a real Edge window...', 'warn');
            await this.closeBrowser();
            await launchPlainEdge(source.base_url, this.addLog);
            await delay(1500);
            this.context = await this.launchContext();

            const check = await this.context.newPage();
            try {
                const response = await check.goto(source.base_url, { waitUntil: 'domcontentloaded', timeout: 30000 });
                if (await this.detectChallenge(check, response)) {
                    throw new Error('Jobs.ps Cloudflare verification was not completed.');
                }
            } finally {
                await check.close().catch(() => {});
            }
            this.addLog('[Jobs.ps] Cloudflare clearance confirmed.');
        } finally {
            this.onVerificationChange?.(false);
        }
    }

    async closeBrowser() {
        if (this.context) {
            const context = this.context;
            this.context = null;
            this.browserClosing = context.close().catch(error => {
                this.addLog(`[Jobs.ps] Edge cleanup failed: ${error.message}`, 'warn');
            });
        }
        await this.browserClosing;
    }

    async collect(source, options = {}) {
        this.addLog(`[Jobs.ps Playwright] Starting scan for: ${source.name}${options.isAuto ? ' (Automation Mode)' : ''}`);
        this.shouldStop = false; 
        
        const rawJobs = [];
        let pagesToScan = options.maxPages || options.scanDepthLimit || source.config?.pages || 1;

        if (options.isAuto) {
            pagesToScan = 1;
        }

        const closeOnAbort = () => { void this.closeBrowser(); };
        options.signal?.addEventListener('abort', closeOnAbort, { once: true });
        try {
            options.signal?.throwIfAborted();
            this.context = await this.launchContext();
            options.signal?.throwIfAborted();
            await this.ensureClearance(source, options);
            options.signal?.throwIfAborted();
            for (let page = 1; page <= pagesToScan; page++) {
                if (this.shouldStop || options.signal?.aborted) break;

                const url = page === 1 ? source.base_url : `${source.base_url}${source.base_url.includes('?') ? '&' : '?'}page=${page}`;
                this.addLog(`[Jobs.ps Playwright] Fetching page ${page}: ${url}`);
                
                const pageJobs = await this.fetchWithBrowser(source, url, options);
                if (options.signal?.aborted) break;
                if (pageJobs.length === 0) {
                    this.addLog(`[Jobs.ps Playwright] No jobs found on page ${page}. Ending scan.`);
                    break; 
                }
                
                // Check if we should stop based on date (only if source is sorted)
                if (options.lookbackDate && options.isSorted) {
                    const hasStaleJobs = pageJobs.some(job => new Date(job.created_at) < options.lookbackDate);
                    if (hasStaleJobs) {
                        this.addLog(`[Jobs.ps Playwright] Smart Guard: Found jobs older than lookback date on a sorted source. Stopping scan.`);
                        rawJobs.push(...pageJobs.filter(job => new Date(job.created_at) >= options.lookbackDate));
                        break;
                    }
                }
                
                // Immediate yield/stage (Optimization #3)
                if (this.onJobsFound) {
                    await this.onJobsFound(pageJobs, source.id);
                }
                
                rawJobs.push(...pageJobs);
                
                // Human-like delay between pages
                if (page < pagesToScan) {
                    const pageDelay = Math.floor(Math.random() * (5000 - 2000 + 1) + 2000);
                    this.addLog(`[Jobs.ps Playwright] Waiting ${pageDelay}ms before next page...`);
                    await delay(pageDelay, undefined, { signal: options.signal });
                }
            }
            
            this.addLog(`[Jobs.ps Playwright] Completed scan. Total found: ${rawJobs.length}`);
            return rawJobs;
        } catch (error) {
            if (!options.signal?.aborted) throw error;
            return rawJobs;
        } finally {
            options.signal?.removeEventListener('abort', closeOnAbort);
            await this.closeBrowser();
        }
    }

    async fetchWithBrowser(source, url, options = {}) {
        const { selectors } = source.config;
        const pageJobs = [];
        const page = await this.context.newPage();

        try {
            const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
            await this.handleChallenge(page, response, options);

            // Wait for the job listings to appear with smart detection
            this.addLog(`[Jobs.ps Playwright] Waiting for job listings...`);
            try {
                // Wait for either the job row OR the "no results" message
                await Promise.race([
                    page.waitForSelector(selectors.job_item, { timeout: 30000 }),
                    page.waitForSelector('.no-results, .alert-warning, .empty-state, .list-3', { timeout: 30000 }).catch(() => null)
                ]);
            } catch (waitError) {
                const finalContent = await page.content();
                this.addLog(`[Jobs.ps Playwright] Timeout waiting for selectors. Current Title: "${await page.title()}". Content Length: ${finalContent.length}`, 'error');
                
                // Log first 200 chars of body to see what's there
                const bodyPreview = await page.evaluate(() => document.body.innerText.substring(0, 200));
                this.addLog(`[Jobs.ps Playwright] Body Preview: ${bodyPreview.replace(/\n/g, ' ')}`);
                // Check if the page actually has NO jobs (e.g. end of pagination)
                const hasJobs = await page.evaluate((sel) => {
                    return document.querySelectorAll(sel.job_item).length > 0;
                }, selectors);
                
                if (!hasJobs) {
                    this.addLog(`[Jobs.ps Playwright] No jobs found on this page (likely end of pagination)`);
                    return [];
                }
                throw waitError; // Rethrow if it's a real timeout error
            }
            
            // Extract data using page.evaluate for better performance
            const extractedJobs = await page.evaluate((sel) => {
                const jobs = [];
                const items = document.querySelectorAll(sel.job_item);
                
                items.forEach(item => {
                    const titleEl = item.querySelector(sel.title);
                    const companyEl = item.querySelector(sel.company);
                    const locationEl = item.querySelector(sel.location);
                    
                    const title = titleEl ? titleEl.textContent.trim() : '';
                    const company = companyEl ? companyEl.textContent.trim() : ''; // Removed 'Jobs.ps Source' fallback
                    const location = locationEl ? locationEl.textContent.trim() : 'Palestine';
                    const link = item.href || item.getAttribute('href') || '';
                    
                    // Email discovery in item (mailto or text)
                    let foundEmail = null;
                    const mailtoEl = item.querySelector('a[href^="mailto:"]');
                    if (mailtoEl) {
                        foundEmail = mailtoEl.getAttribute('href').replace('mailto:', '').split('?')[0].trim();
                    } else {
                        const emailRegex = /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/gi;
                        const textMatch = item.textContent.match(emailRegex);
                        if (textMatch) foundEmail = textMatch[0];
                    }
                    
                    if (title && link) {
                        const finalLink = link.startsWith('http') ? link : `https://www.jobs.ps${link}`;
                        jobs.push({
                            title,
                            company,
                            location,
                            link: finalLink,
                            email: foundEmail,
                            raw_payload: {
                                company_name: company,
                                location: location,
                                page_logo: item.querySelector('img') ? item.querySelector('img').src : null
                            }
                        });
                    }
                });
                
                return jobs;
            }, selectors);
            
            this.addLog(`[Jobs.ps Playwright] Extracted ${extractedJobs.length} jobs from page. Starting parallel deep extraction (Batch size: 2)...`);
            
            // Deep extraction: Visit job pages in parallel batches
            const BATCH_SIZE = 2; // Reduced from 5 to avoid triggering anti-bot
            let consecutiveDuplicates = 0;
            let consecutiveStale = 0;
            const DUPLICATE_THRESHOLD = options.isAuto ? 5 : 10; // Stricter stop in automation mode
            const STALE_THRESHOLD = 5; // Stop if we hit 5 consecutive jobs older than lookback

            if (options.isAuto) {
                this.addLog(`[Jobs.ps Playwright] Daily Mode: Fast Stop enabled (Threshold: ${DUPLICATE_THRESHOLD} duplicates)`);
            }

            for (let i = 0; i < extractedJobs.length; i += BATCH_SIZE) {
                if (this.shouldStop || options.signal?.aborted) break;
                
                const batch = extractedJobs.slice(i, i + BATCH_SIZE);
                const batchResults = await Promise.all(batch.map(async (job) => {
                    if (this.shouldStop) return null;

                    // 1. Deep Date Check (Before deep scan if possible, otherwise after)
                    // Note: Jobs.ps usually doesn't show dates on listing pages, only deep pages.
                    
                    // 2. High-Confidence Duplicate Check (Before Deep Scan)
                    try {
                        const linkId = job.link.split('/').pop() || 'unknown';
                        const shortHash = Buffer.from(job.link).toString('base64').slice(-15);
                        const externalId = `jobsps_${linkId}_${shortHash}`;

                        // Check 1: External ID in raw_jobs
                        const rawCheck = await this.dbPool.query(
                            "SELECT id FROM raw_jobs WHERE external_id = $1",
                            [externalId]
                        );

                        if (rawCheck.rows.length > 0) {
                            return { status: 'duplicate', title: job.title, reason: 'raw_id_match' };
                        }

                        // Check 2: External ID or Semantic match in main jobs table
                        // We use the same normalization as the service for accuracy
                        const semanticCheck = await this.dbPool.query(
                            `SELECT id FROM jobs 
                             WHERE external_id = $1 
                             OR (LOWER(title) = LOWER($2) AND LOWER(external_company_name) = LOWER($3) AND LOWER(city) = LOWER($4))
                             LIMIT 1`,
                            [externalId, job.title, job.company, job.location]
                        );

                        if (semanticCheck.rows.length > 0) {
                            return { status: 'duplicate', title: job.title, reason: 'semantic_match' };
                        }
                    } catch (e) { 
                        this.addLog(`[Jobs.ps Playwright] Pre-check error for ${job.title}: ${e.message}`, 'debug');
                    }

                    // 2. Deep Scan if not duplicate
                    let jobPage;
                    try {
                        options.signal?.throwIfAborted();
                        jobPage = await this.context.newPage();
                        const response = await jobPage.goto(job.link, { waitUntil: 'domcontentloaded', timeout: 30000 });
                        await this.handleChallenge(jobPage, response, { ...options, isAuto: true });

                        const fullData = await jobPage.evaluate(() => {
                            // Target specific high-value containers first
                            const highValueSelectors = [
                                '.job-details', 
                                '.job-info-table', 
                                '.job-description', 
                                '.vacancy-details',
                                '.post-content',
                                '.description-content',
                                '.list-3',
                                '.view-content',
                                'article'
                            ];
                            
                            let contentParts = [];
                            let dateText = null;
                            let deadlineText = null;
                            
                            // 1. Try to get specific high-value sections
                            highValueSelectors.forEach(sel => {
                                const elements = document.querySelectorAll(sel);
                                elements.forEach(el => {
                                    if (el && el.innerText && el.innerText.trim().length > 50) {
                                        const text = el.innerText.trim();
                                        contentParts.push(text);
                                        
                                        // Try to find Posted Date
                                        if (!dateText) {
                                            const postedMatch = text.match(/(?:Posted on|Published|تاريخ النشر|نشر في):?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
                                            if (postedMatch) dateText = postedMatch[1];
                                        }

                                        // Try to find Deadline
                                        if (!deadlineText) {
                                            const deadlineMatch = text.match(/(?:Deadline|Expiry|Closing|آخر موعد|تاريخ الانتهاء):?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
                                            if (deadlineMatch) deadlineText = deadlineMatch[1];
                                        }
                                    }
                                });
                            });

                            // 2. Specific check for Jobs.ps date containers (usually in a sidebar or info box)
                            if (!dateText || !deadlineText) {
                                const infoItems = document.querySelectorAll('.job-info-table li, .job-details li, .meta-item');
                                infoItems.forEach(item => {
                                    const text = item.innerText.trim();
                                    if (text.includes('النشر') || text.includes('Posted')) {
                                        const match = text.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/);
                                        if (match) dateText = match[0];
                                    }
                                    if (text.includes('الانتهاء') || text.includes('Deadline') || text.includes('Expiry')) {
                                        const match = text.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/);
                                        if (match) deadlineText = match[0];
                                    }
                                });
                            }

                            // 3. Broad Regex fallback
                            if (!dateText || !deadlineText) {
                                const bodyText = document.body.innerText;
                                if (!dateText) {
                                    const match = bodyText.match(/(?:Posted on|Published|نشر في):?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
                                    if (match) dateText = match[1];
                                }
                                if (!deadlineText) {
                                    const match = bodyText.match(/(?:Deadline|Expiry|Closing|آخر موعد):?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i);
                                    if (match) deadlineText = match[1];
                                }
                            }
                            
                            const logo = document.querySelector('.employer-logo img, .company-logo img, img.logo, .employer-brand img')?.src;
                            const company = document.querySelector('.employer-name, .company-name, .job-company, h1.company, h2.company, .post-content h2, .job-details h2')?.innerText;
                            
                            return { 
                                full_text: [...new Set(contentParts)].join('\n\n') || document.querySelector('.main-content, #content, .content')?.innerText || '', 
                                page_logo: logo, 
                                page_company: company,
                                page_date: dateText,
                                page_deadline: deadlineText,
                                page_email: (() => {
                                    // 1. Try mailto links
                                    const mailto = document.querySelector('a[href^="mailto:"]');
                                    if (mailto) return mailto.href.replace('mailto:', '').split('?')[0].trim();
                                    
                                    // 2. Try to find in high-value selectors
                                    const emailRegex = /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/gi;
                                    for (const sel of highValueSelectors) {
                                        const el = document.querySelector(sel);
                                        if (el && el.innerText) {
                                            const match = el.innerText.match(emailRegex);
                                            if (match) return match[0];
                                        }
                                    }
                                    
                                    // 3. Last resort: Body search
                                    const bodyMatch = document.body.innerText.match(emailRegex);
                                    return bodyMatch ? bodyMatch[0] : null;
                                })()
                            };
                        });

                        const linkId = job.link.split('/').pop() || 'unknown';
                        const shortHash = Buffer.from(job.link).toString('base64').slice(-15);
                        
                        // --- COMPANY VALIDATION & CLEANUP ---
                        let finalCompany = (fullData.page_company || job.company || '').trim();
                        
                        // Blacklist check: Never allow "Jobs.ps Source" or generic site names
                        const blacklistedNames = ['jobs.ps source', 'jobs.ps', 'job.ps', 'jobs ps', 'aggregator'];
                        if (blacklistedNames.includes(finalCompany.toLowerCase())) {
                            finalCompany = '';
                        }
                        
                        // If still empty after deep scan, skip this job (Guard against bad data)
                        if (!finalCompany || finalCompany.length < 2) {
                            this.addLog(`[Jobs.ps Playwright] Skipping job "${job.title}" - Invalid company name detected.`, 'warn');
                            return null;
                        }

                        // Parse date if found
                        let createdAt = new Date().toISOString();
                        let deadline = null;

                        // 1. Try to parse Posted Date
                        if (fullData.page_date) {
                            try {
                                const parsedDate = new Date(fullData.page_date);
                                if (!isNaN(parsedDate.getTime())) {
                                    createdAt = parsedDate.toISOString();
                                }
                            } catch (e) {}
                        }

                        // 2. Try to parse Deadline
                        if (fullData.page_deadline) {
                            try {
                                const parsedDeadline = new Date(fullData.page_deadline);
                                if (!isNaN(parsedDeadline.getTime())) {
                                    deadline = parsedDeadline.toISOString();
                                    
                                    // Fallback: If no posted date, use deadline - 14 days as a rough estimate
                                    if (!fullData.page_date) {
                                        const estimatedPosted = new Date(parsedDeadline);
                                        estimatedPosted.setDate(estimatedPosted.getDate() - 14);
                                        createdAt = estimatedPosted.toISOString();
                                    }
                                }
                            } catch (e) {}
                        }

                        // 3. Last Resort: If the deadline itself is way in the past, force the createdAt to be old
                        // This ensures the Stale check catches it even if parsing is slightly off
                        if (deadline && new Date(deadline) < new Date()) {
                            const deadlineDate = new Date(deadline);
                            if (new Date(createdAt) > deadlineDate) {
                                createdAt = deadlineDate.toISOString();
                            }
                        }

                        const result = {
                            status: 'new',
                            data: {
                                external_id: `jobsps_${linkId}_${shortHash}`,
                                title: job.title,
                                company_name: finalCompany,
                                external_url: job.link,
                                external_source: 'Jobs.ps',
                                location: job.location,
                                email: fullData.page_email || job.email, // Use deep scan email, fallback to listing email
                                job_text: fullData.full_text,
                                created_at: createdAt,
                                deadline: deadline,
                                raw_payload: {
                                    ...job.raw_payload,
                                    source_name: source.name,
                                    fetch_date: new Date().toISOString(),
                                    extracted_company: finalCompany,
                                    extracted_location: job.location,
                                    page_logo: fullData.page_logo,
                                    extracted_date: fullData.page_date,
                                    extracted_deadline: fullData.page_deadline,
                                    external_source: 'Jobs.ps'
                                }
                            }
                        };
                        
                        return result;
                    } catch (deepErr) {
                        return { status: 'failed', title: job.title, error: deepErr.message };
                    } finally {
                        await jobPage?.close().catch(() => {});
                    }
                }));

                // Process results and handle smart stop
                for (const res of batchResults) {
                    if (!res) continue;

                    // Handle Stale Logic (Smart Guard Buffer)
                    if (res.status === 'new' && options.lookbackDate) {
                        const jobDate = new Date(res.data.created_at);
                        if (jobDate < options.lookbackDate) {
                            consecutiveStale++;
                            this.addLog(`[Jobs.ps Playwright] Stale job found: "${res.title}" (${jobDate.toLocaleDateString()}). Buffer: ${consecutiveStale}/${STALE_THRESHOLD}`, 'debug');
                        } else {
                            consecutiveStale = 0; // Reset on fresh job
                        }
                    }

                    if (res.status === 'duplicate') {
                        consecutiveDuplicates++;
                        this.addLog(`[Jobs.ps Playwright] Skipping duplicate: "${res.title}" (${res.reason})`, 'debug');
                    } else if (res.status === 'new') {
                        consecutiveDuplicates = 0; // Reset counter
                        
                        // Only save if it's not stale (or we haven't hit threshold yet)
                        const isStale = options.lookbackDate && new Date(res.data.created_at) < options.lookbackDate;
                        if (!isStale) {
                            pageJobs.push(res.data);
                        }
                    } else if (res.status === 'failed') {
                        this.addLog(`[Jobs.ps Playwright] Deep scan failed for ${res.title}: ${res.error}`, 'warn');
                    }
                }

                if (consecutiveStale >= STALE_THRESHOLD) {
                    this.addLog(`[Jobs.ps Playwright] Smart Guard: Hit consecutive stale threshold (${STALE_THRESHOLD}). Archive reached. Stopping scan.`);
                    this.shouldStop = true;
                    break;
                }

                if (consecutiveDuplicates >= DUPLICATE_THRESHOLD) {
                    this.addLog(`[Jobs.ps Playwright] Smart Stop: Found ${consecutiveDuplicates} consecutive duplicates. Ending scan for this source.`);
                    break;
                }

                // Add a more human-like delay between batches
                const batchDelay = Math.floor(Math.random() * (3000 - 1000 + 1) + 1000);
                await page.waitForTimeout(batchDelay);
            }
            
            return pageJobs;
        } finally {
            await page.close().catch(() => {});
        }
    }
}

module.exports = PalestineCollector;
module.exports.launchPlainEdge = launchPlainEdge;
module.exports.findEdgeExecutable = findEdgeExecutable;
