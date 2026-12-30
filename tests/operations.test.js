const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { chromium } = require('playwright');
const ops = require('../services/operations');

test('Operations aggregates token usage, respects UTC and survives a metrics outage', async t => {
  const db = new PGlite();
  t.after(async()=>{ops.install(null); await db.close();});
  const ddl = fs.readFileSync('supabase/migrations/operations.sql','utf8');
  await db.exec(ddl);
  await db.exec(ddl);
  await db.exec("INSERT INTO hirly_operations(day,category,calls) VALUES ((now() AT TIME ZONE 'UTC')::date-1,'job',20)");
  const pool = {totalCount:3,waitingCount:0,options:{max:10},query:({text,values})=>db.query(text,values)};
  ops.install(pool);
  const transport = {post:async (url,body)=>{
    assert.equal(body.model,'deepseek-flash');
    assert.equal(body.thinking.type,'disabled');
    return {data:{usage:{prompt_tokens:1000, prompt_cache_hit_tokens:500, completion_tokens:100},choices:[{}]}};
  }};
  await ops.completion('candidate',{messages:['sensitive fixture']},{},transport);
  await ops.completion('candidate',{}, {},transport);
  await assert.rejects(ops.completion('job',{}, {},{post:async()=>{throw Error('provider unavailable');}}));
  await ops.record('pilot',true);
  await ops.record('http',true);
  const state = await ops.overview(pool);
  assert.deepEqual([state.ai.calls,state.ai.failures,state.ai.input,state.ai.output,state.ai.cached,state.ai.unknown],[3,1,2000,200,1000,1]);
  assert.equal(state.ai.perReport,0.000273);
  assert.equal(state.errors.pilot,1);
  assert.equal(state.errors.http,1);
  assert.equal(state.connections.max,10);
  const stored = await db.query('select * from hirly_operations');
  assert.doesNotMatch(JSON.stringify(stored.rows),/sensitive fixture|provider unavailable/);
  ops.install({query:async()=>{throw Error('offline');}});
  assert.ok((await ops.completion('job',{}, {},transport)).data);
  assert.equal((await ops.overview(pool)).metricsDelayed,true);
});

test('admin metrics panel displays totals, alerts and unavailable state', async t=>{
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  const html=fs.readFileSync('views/admin/admin_dashboard.html','utf8');
  const panel=html.match(/<section [^>]*id="operationsPanel"[\s\S]*?<\/section>/)[0];
  const mod=fs.readFileSync('public/js/admin/sections/Operations.js','utf8');
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:panel}));
  await page.goto('http://hirly.test');
  await page.addScriptTag({type:'module',content:mod+'\nwindow.refreshOps=refreshOperations;'});
  await page.waitForFunction(()=>window.refreshOps);
  await page.evaluate(async()=>{
    window.fetch=async()=>({ok:true,json:async()=>({ai:{input:100,cached:50,output:5,peak:0.01,calls:2},errors:{pilot:1},connections:{open:3,waiting:1,max:30}})});
    await window.refreshOps();
  });
  assert.equal(await page.textContent('[data-metric=tokens]'),'105');
  assert.match(await page.textContent('[role=status]'),/failed CV/);
  await page.evaluate(async()=>{window.fetch=async()=>({ok:false});await window.refreshOps();});
  assert.match(await page.textContent('[role=status]'),/unavailable/);
  assert.equal(await page.locator('dl').isVisible(),false);
});
