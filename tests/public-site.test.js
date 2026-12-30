const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { chromium } = require('playwright');
const { PGlite } = require('@electric-sql/pglite');
const { publicStats } = require('../services/publicSite');

async function serve(t,app) {
  const server = app.listen(0,'127.0.0.1');
  await require('events').once(server,'listening');
  t.after(()=>server.close());
  return 'http://127.0.0.1:'+server.address().port;
}

test('readiness requires startup and database access, liveness does not',async t=>{
  const app = express();
  let online = true;
  const setReady = require('../middleware/readiness')(app,{query:async ()=>{if (!online) throw Error();}});
  const base = await serve(t,app);
  const status = async path=>(await fetch(base+path)).status;
  assert.equal(await status('/health'),200);
  assert.equal(await status('/ready'),503);
  setReady(true);
  assert.equal(await status('/ready'),200);
  online = false;
  assert.equal(await status('/ready'),503);
  assert.equal(await status('/health'),200);
});

test('public counts are cached and exclude expired, closed and private jobs',async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec(`CREATE TABLE users(user_type text,city text);
    CREATE TABLE employers(employer_type text);
    CREATE TABLE professionals(profession text);
    CREATE TABLE jobs(status text,deadline date,is_external boolean);
    CREATE TABLE pilot_batches(id integer);
    INSERT INTO pilot_batches VALUES(1);
    INSERT INTO jobs VALUES('open',null,false),('open',current_date,true),('closed',null,false),('open',current_date-1,true);
    INSERT INTO employers VALUES ('individual'),('company');`);
  let calls=0;
  const render = publicStats({query:({text})=>{calls++;return db.query(text);}},console);
  const markup = 'data-public-stat="jobs">— data-public-stat="companies">—';
  const data = await Promise.all([render(markup),render(markup)]);
  assert.equal(data[0],'data-public-stat="jobs">2 data-public-stat="companies">1');
  assert.equal(await render(markup),data[0]);
  assert.equal(calls,1);
});

test('public journeys in Arabic and English on mobile and desktop',async t=>{
  const app = express();
  const pass = (req,res,next)=>next();
  app.use(express.static('public'));
  app.use('/components',express.static('views/components'));
  app.use('/api',(req,res)=>res.json({success:false, user:null, jobs:[], professionals:[]}));
  const pool = {query: async()=>({rows:[{users:1001,companies:8,employers:10,professions:6,cities:2,direct:4,external:3}]})};
  require('../middleware/publicStyles')(app);
  require('../routes/pilot')(app,pool,pass);
  require('../routes/pages')(app,{pool,isAuthenticated:pass,isEmployer:pass,isProfessional:pass,isEmployerOrDirectAccess:pass,isEmployerVerified:pass,isAdmin:pass});
  const base = await serve(t,app);
  assert.equal((await fetch(base+'/pilot')).headers.has('x-robots-tag'),false);
  assert.equal((await fetch(base+'/pilot/invalid')).headers.get('x-robots-tag'),'noindex');
  const core=await fetch(base+'/styling/public-core.css');
  assert.equal(core.status,200);
  const css=await core.text();
  assert.match(css,/#headerPlaceholder/);
  assert.doesNotMatch(css,/^@import|page-job-dashboard\.css/m);
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  for (const [width,lang] of [[390,'ar'],[1440,'en'],[1080,'ar'],[375,'en']]) {
    const page = await browser.newPage({viewport:{width,height:844},deviceScaleFactor:.55});
    page.setDefaultTimeout(5000);
    await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort());
    await page.addInitScript(language=>{localStorage.setItem('hirlyLang',language);window.tailwind={};},lang);
    const expectedLabel=lang==='en'?'Find professionals':'ابحث عن مهنيين';
    const checkHeader=async()=>{
      await page.waitForSelector('.site-links a[href="/talent"]',{state:'attached'});
      assert.equal(await page.locator('.site-links a[href="/talent"]').innerText(), expectedLabel);
    };
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base+'/jobs');
    assert.equal(await page.locator('#quickFiltersGridMobile').count(),0);
    await page.locator('#quickFiltersGridDesktop').evaluate(grid=>{
      grid.innerHTML='<button class="quick-filter-card">Sample</button>'.repeat(28);
    });
    assert.ok(await page.locator('#jobList').evaluate(grid=>grid.getBoundingClientRect().top < 1050));
    await page.goto(base+'/pilot');
    await checkHeader();
    await page.waitForSelector('.site-actions:not([hidden])',{state:'attached'});
    assert.equal(await page.locator('html').getAttribute('lang'),lang);
    assert.equal(await page.locator('.site-links').isVisible(),width>=1080);
    assert.equal(await page.locator('#hamburgerMenu').isVisible(),width<1080);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if (width<1080) {
      await page.click('#hamburgerMenu');
      await page.waitForSelector('#mobileMainLinks a[href="/pilot"]');
      assert.equal((await page.innerText('#mobileMainLinks a[href="/talent"]')).trim(),expectedLabel);
      await page.click('#mobileMenuClose');
    }
    if (width===390) {
      await page.waitForSelector('#cookie-consent-banner.show');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.click('#essential-cookies');
    }
    await page.locator('.pp-list button').nth(1).click();
    assert.ok(await page.locator('#sample-1').isVisible());
    assert.ok(!await page.locator('#sample-0').isVisible());
    assert.equal(await page.locator('.pp-steps li').count(),4);
    assert.doesNotMatch(await page.innerText('main'), /bulk review|already collected|private batch|سير ذاتية جمعتها/i);
    await page.click('#sample-1 summary');
    assert.ok(await page.locator('[data-lang-key="pilot_r1"]').isVisible());
    await page.click('[aria-controls="sample-2"]');
    assert.equal(await page.locator('#sample-1 details').getAttribute('open'),null);
    await page.click('#sample-2 summary');
    assert.ok(await page.locator('[data-lang-key="pilot_r2"]').isVisible());
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if(process.env.HIRLY_PREVIEW) {
      await page.screenshot({path:'tmp/public-'+width+'.png'});
      await page.locator('.pp-info').screenshot({path:'tmp/process-'+width+'.png',animations:'disabled'});
    }
    await page.locator('.pp-copy .pp-links a').first().click();
    await page.waitForURL('**/contact?topic=pilot');
    assert.match(await page.inputValue('#subject'),/Pilot|بايلوت/);
    await checkHeader();
    assert.match(await page.innerText('main h1'),/Pilot|بايلوت/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if (process.env.HIRLY_PREVIEW) {
      await page.waitForSelector('.site-actions:not([hidden])',{state:'attached'});
      await page.screenshot({path:'tmp/contact-'+width+'.png', animations:'disabled'});
    }
    await page.goto(base+'/privacy');
    assert.match(await page.innerText('.last-updated'),/2026/);
    assert.match(await page.innerText('main'),/DeepSeek/);
    for (const [audience, figures] of [
      ['individuals', ['+10,000','+200','+100']],
      ['professionals', ['+10,000']],
      ['companies', ['+100','+500']]
    ]) {
      await page.goto(base+'/for-'+audience);
      await checkHeader();
      assert.equal(await page.locator('[data-public-stat]').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,audience);
      assert.deepEqual(await page.locator('.seg-stat strong[dir="ltr"]').allTextContents(),figures);
      const colors = await page.locator('.seg-hero-h1 > span').evaluateAll(lines =>
        lines.map(line => getComputedStyle(line).webkitTextFillColor));
      assert.deepEqual(colors,['rgb(255, 255, 255)','rgb(96, 165, 250)']);
      if (process.env.HIRLY_PREVIEW) await page.screenshot({path:'tmp/for-'+audience+'-'+width+'.png'});
    }
    assert.equal(await page.locator('.seg-feat').count(),6);
    if (process.env.HIRLY_PREVIEW) await page.locator('.company-overview .seg-alt-bg').screenshot({path:'tmp/case-'+width+'.png'});
    await page.click('[data-lang-key="companies_ai_btn"]');
    await page.waitForURL('**/pilot?sample=omar#example');
    assert.ok(await page.locator('#sample-1').isVisible());
    assert.equal(await page.locator('[data-lang-key="pilot_companies"]').getAttribute('href'),'/for-companies');
    await page.click('[data-lang-key="pilot_companies"]');
    await page.waitForURL('**/for-companies');
    await page.locator('.seg-hero a[href*="signup"]').first().click();
    await page.waitForFunction(()=>document.querySelector('#initialUserTypeEmployer')?.checked);
    await page.goto(base+'/signup.html?type=client');
    await page.waitForFunction(()=>document.querySelector('#initialUserTypeEmployer')?.checked);
    const listingRequests = [];
    page.on('request', request => {
      if (['/api/jobs/recent','/api/talents/featured'].includes(new URL(request.url()).pathname)) listingRequests.push(request.url());
    });
    await page.goto(base+'/');
    assert.deepEqual(await page.locator('.stats-bar .stat-number[dir="ltr"]').allTextContents(),['+10,000','+100','+500','+200']);
    assert.equal(await page.locator('[data-public-stat], #freshOpportunities, #discoverTalent').count(),0);
    await page.waitForSelector('#homepageCategories a',{state:'attached'});
    assert.deepEqual(listingRequests,[]);
    assert.equal(await page.locator('.site-pilot-band').count(),0);
    assert.equal(await page.locator('.segments-track .segment-card').count(),3);
    assert.ok(await page.evaluate(()=>{
      const edge=document.documentElement.dir==='rtl'?'right':'left';
      const position=selector=>document.querySelector('.segments-section '+selector).getBoundingClientRect()[edge];
      return Math.abs(position('.section-title')-position('.section-desc'))<1 &&
        Math.abs(position('.segment-card')-position('.section-title'))<1 &&
        document.querySelector('.segments-track').scrollWidth<=document.querySelector('.segments-track').clientWidth+1;
    }));
    assert.doesNotMatch(await page.innerText('body'),/\btalents?\b|already have the CVs|private shortlist/i);
    assert.equal(await page.innerText('#toggleHire'),lang==='en'?'Find professionals':'ابحث عن مهنيين');
    assert.equal(await page.locator('[data-lang-key="site_talent"]').first().textContent(),lang==='en'?'Find professionals':'ابحث عن مهنيين');
    assert.equal(await page.locator('script[src*="googletagmanager"]').count(),0);
    await page.evaluate(accept=>document.getElementById(accept?'accept-cookies':'essential-cookies').click(),width>=1080);
    assert.equal(await page.locator('script[src*="googletagmanager"]').count(),width>=1080?1:0);
    await page.waitForSelector('.site-actions:not([hidden])',{state:'attached'});
    if(process.env.HIRLY_PREVIEW) {
      await page.screenshot({path:'tmp/home-'+width+'.png'});
      await page.locator('.segments-section').screenshot({
        path:'tmp/segments-'+width+'.png',
        style:'#headerPlaceholder { visibility: hidden !important; }'
      });
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    await page.click('#toggleHire');
    assert.equal(await page.getAttribute('#toggleHire','aria-pressed'),'true');
    assert.doesNotMatch(await page.innerText('body'),/\btalents?\b/i);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  const home=await (await fetch(base+'/')).text();
  const sharedScripts=html=>html.match(/src="\/(?:language\/language|components)\.js\?v=[a-f0-9]{12}"/g)?.sort();
  assert.equal(sharedScripts(home)?.length,2);
  for (const path of ['jobs','talent','for-individuals','for-companies','for-professionals','about','contact','employers','login','signup','terms','privacy']) {
    const response=await fetch(base+'/'+path+'.html');
    assert.equal(response.status,200,path);
    const html=await response.text();
    if (html.includes('id="headerPlaceholder"')) assert.deepEqual(sharedScripts(html),sharedScripts(home),path);
    assert.ok(html.includes('rel="canonical" href="https://www.hirly.net/'+path+'"'),path);
  }
});
