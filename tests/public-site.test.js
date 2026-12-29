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
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base+'/jobs');
    assert.equal(await page.locator('#quickFiltersGridMobile').count(),0);
    await page.locator('#quickFiltersGridDesktop').evaluate(grid=>{
      grid.innerHTML='<button class="quick-filter-card">Sample</button>'.repeat(28);
    });
    assert.ok(await page.locator('#jobList').evaluate(grid=>grid.getBoundingClientRect().top < 1050));
    await page.goto(base+'/pilot');
    await page.waitForSelector('.site-actions:not([hidden])',{state:'attached'});
    assert.equal(await page.locator('html').getAttribute('lang'),lang);
    assert.equal(await page.locator('.site-links').isVisible(),width>=1080);
    assert.equal(await page.locator('#hamburgerMenu').isVisible(),width<1080);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if (width<1080) {
      await page.click('#hamburgerMenu');
      await page.waitForSelector('#mobileMainLinks a[href="/pilot"]');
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
    assert.deepEqual(errors,[]);
    if(process.env.HIRLY_PREVIEW) await page.screenshot({path:'tmp/public-'+width+'.png'});
    await page.locator('.pp-copy .pp-links a').first().click();
    await page.waitForURL('**/contact?topic=pilot');
    assert.match(await page.inputValue('#subject'),/Pilot|بايلوت/);
    await page.goto(base+'/privacy');
    assert.match(await page.innerText('.last-updated'),/2026/);
    assert.match(await page.innerText('main'),/DeepSeek/);
    await page.goto(base+'/for-companies');
    assert.equal(await page.innerText('[data-public-stat="companies"]'),'8');
    await page.locator('.seg-hero a[href*="signup"]').first().click();
    await page.waitForFunction(()=>document.querySelector('#initialUserTypeEmployer')?.checked);
    await page.goto(base+'/signup.html?type=client');
    await page.waitForFunction(()=>document.querySelector('#initialUserTypeEmployer')?.checked);
    await page.goto(base+'/');
    assert.equal(await page.innerText('[data-public-stat="jobs"]'),'7');
    assert.equal(await page.locator('script[src*="googletagmanager"]').count(),0);
    await page.evaluate(accept=>document.getElementById(accept?'accept-cookies':'essential-cookies').click(),width>=1080);
    assert.equal(await page.locator('script[src*="googletagmanager"]').count(),width>=1080?1:0);
    await page.waitForSelector('.site-actions:not([hidden])',{state:'attached'});
    if(process.env.HIRLY_PREVIEW) await page.screenshot({path:'tmp/home-'+width+'.png'});
    await page.close();
  }
  for (const path of ['jobs','talent','for-individuals','for-companies','for-professionals','about','contact','employers','login','signup','terms','privacy']) {
    const response=await fetch(base+'/'+path+'.html');
    assert.equal(response.status,200,path);
    const html=await response.text();
    assert.ok(html.includes('rel="canonical" href="https://www.hirly.net/'+path+'"'),path);
  }
});
