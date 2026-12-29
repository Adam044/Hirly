const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const fs = require('fs');
const { run } = require('../services/pilotFiles');
const { processNext, issueReadyPassword, backfillContacts, purgeScheduled } = require('../services/pilotQueue');
const { refreshGrants } = require('../middleware/directAccess');

async function documentBytes(index = 0) {
  const doc = new JSZip();
  doc.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Example Candidate</w:t></w:r></w:p><w:p><w:r><w:t>Product Security Engineer</w:t></w:r></w:p><w:p><w:r><w:t>Ramallah, Palestine | contact@example.org | +970 59 123 4567</w:t></w:r></w:p><w:p><w:r><w:t>Developer with five years of experience building Node applications ' + index + '</w:t></w:r></w:p></w:body></w:document>');
  return doc.generateAsync({ type:'nodebuffer' });
}
test('ZIP handles nested DOCX, duplicate content, invalid files and unsupported formats',async () => {
  const doc = await documentBytes();
  const zip = new JSZip();
  zip.file('folder/a.docx',doc).file('b.docx',doc).file('bad.pdf','junk').file('ignored.txt','text');
  const result = await run({ files:[{ originalname:'batch.zip',buffer:await zip.generateAsync({ type:'nodebuffer' }) }] });
  assert.equal(result.skipped.length,3);
  assert.equal(result.accepted.length,1);
  assert.match(await run({content:result.accepted[0].content}),/Example Candidate/);
});
test('posted job sessions are invalid after rotation, disablement or timeout',async () => {
  const req = { session:{ jobAccess:{} } };
  for (let i=1;i<=4;i++) req.session.jobAccess[i]={version:1,unlockedAt:i===4 ? 1 : Date.now()};
  const db = {query:async()=>({rows:[{id:1,access_version:1},{id:2,access_version:2},{id:4,access_version:1}]})};
  await refreshGrants(db)(req,{},err=>assert.ifError(err));
  assert.deepEqual(Object.keys(req.session.jobAccess),['1']);
});

let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch {}
test('private review through browser and Postgres with synthetic CVs', {skip: !PGlite}, async t => {
  process.env.DIRECT_ACCESS_SECRET = 'a'.repeat(40);
  process.env.DEEPSEEK_API_KEY = 'mock-only';
  const db = new PGlite();
  t.after(()=>db.close());
  const migration = fs.readFileSync('supabase/migrations/pilot_batches.sql','utf8');
  await db.exec('CREATE TABLE jobs(id serial PRIMARY KEY);' + migration.split('ALTER TABLE pilot_batches ADD COLUMN')[0]);
  await db.exec(`INSERT INTO pilot_batches(company,title,description,created_by,access_key_hash,access_key_encrypted)
    VALUES ('Existing','Role','Test',1,'test','test');
    INSERT INTO pilot_cvs(batch_id,filename,digest,content)
    SELECT id,'original.pdf','first','original' FROM pilot_batches;`);
  await db.exec(migration);
  await db.exec(migration);
  const legacy = (await db.query('SELECT application_no,filename,stage FROM pilot_cvs')).rows[0];
  assert.ok(legacy.application_no > 0);
  assert.equal(legacy.filename,'original.pdf');
  assert.equal(legacy.stage,'pending');


  const pool = {
    query: async (...args) => {
      const r = await db.query(...args);
      return {rows:r.rows,rowCount:r.rows.length || r.affectedRows};
    },
    connect:async()=>pool,release(){}
  };
  await db.query("UPDATE pilot_cvs SET content=$1,status='done',stage='shortlisted',report=$2", [await documentBytes(),{score:91}]);
  assert.equal(await backfillContacts(pool),true);
  assert.equal(await backfillContacts(pool),false);
  const restored = (await db.query('SELECT contact_details,stage,report FROM pilot_cvs')).rows[0];
  assert.equal(restored.contact_details.email,'contact@example.org');
  assert.equal(restored.stage,'shortlisted');
  assert.equal(restored.report.score,91);
  await db.exec('DELETE FROM pilot_batches');
  const express = require('express');
  const app = express();
  app.use(express.json(),express.static('public'),require('express-session')({ secret:'test-only',resave:false,saveUninitialized:false }));
  app.use((req,res,next)=>{
    if (req.headers.admin) Object.assign(req.session,{userId:1,userType:'admin'});
    next();
  });
  require('../routes/pilot')(app,pool,(req,res,next)=>req.session.userId ? next() : res.sendStatus(403));
  require('../routes/ai')(app,pool,{ isEmployerOrDirectAccess:(req,res,next) =>
    req.pilotBatch?.id === req.params.jobId ? next() : res.sendStatus(403) });
  for (const page of ['applicants','ai']) app.get('/'+page+'.html',(req,res)=>
    res.sendFile(require('path').resolve('views/employer/'+page+'.html')));
  const server = app.listen(0,'127.0.0.1');
  await require('events').once(server,'listening');
  t.after(()=>server.close());
  const base = 'http://127.0.0.1:'+server.address().port;
  const browser = await require('playwright').chromium.launch();
  t.after(()=>browser.close());
  const admin = await browser.newPage({extraHTTPHeaders:{admin:'true'}});
  admin.setDefaultTimeout(6000);
  await admin.goto(base+'/admin/pilot');
  await admin.fill('[name=company]','Acme');
  await admin.fill('[name=title]','Developer');
  await admin.fill('textarea','Build Node applications');
  const sample = await browser.newPage();
  await sample.setContent('<h1>Example Candidate</h1><p>Product Security Engineer</p><p>Ramallah, Palestine | contact@example.org | +970 59 123 4567</p>');
  const pdf = await sample.pdf();
  await sample.close();
  const archive = new JSZip();
  archive.file('test.pdf',pdf);
  for (let i=1;i<30;i++) archive.file('candidate-'+i+'.docx',await documentBytes(i));
  await admin.setInputFiles('[type=file]', {
    name:'candidates.zip',mimeType:'application/zip',buffer:await archive.generateAsync({type:'nodebuffer'})
  });
  await admin.click('#create button');
  await admin.waitForSelector('#history article');
  assert.equal(await admin.locator('#history a').count(),0);
  assert.equal(await admin.getByRole('button',{ name:'Share',exact:true }).count(),0);
  assert.equal(await issueReadyPassword(pool),false);
  const analyze = async input => {
    assert.equal(input.source,'cv_only');
    return { score:80,verdict:'Interview',headline:'Test candidate',pros:[],cons:[],interview_guide:[],
      skills_analysis:{matched:[],missing:[]},scoring:{breakdown:[]} };
  };
  for (let i=0;i<30;i++) assert.ok(await processNext(pool,run,analyze));
  assert.equal(await processNext(pool,run,analyze),false);
  const [batch] = (await db.query('SELECT id FROM pilot_batches')).rows;
  const url = base+'/pilot/'+batch.id;
  const manage = base+'/admin/pilot/batch/'+batch.id+'/';
  const post = async action => (await admin.request.post(manage+action,{data:{}})).json();
  assert.equal((await admin.request.post(manage+'reveal',{data:{}})).status(),404);
  assert.equal(await issueReadyPassword(pool),true);
  assert.equal(await issueReadyPassword(pool),false);
  await admin.reload();
  await admin.getByRole('button',{name:'Share',exact:true}).click();
  await admin.locator('#share[open] #credentials p').nth(1).waitFor({state:'visible'});
  const [sharedLink,password] = await admin.locator('#credentials p').allTextContents();
  assert.equal(sharedLink,base+'/applicants.html?job_id='+batch.id+'&mode=direct');
  assert.ok(password.length >= 22);
  assert.equal((await post('reveal')).password,password);
  await admin.locator('#share button').first().click();
  const check = base+'/api/jobs/'+batch.id+'/check-access';
  assert.equal((await (await admin.request.get(check)).json()).authorized,false);
  assert.equal((await admin.request.get(base+'/api/applications/job/'+batch.id)).status(),403);
  assert.equal((await admin.request.get(base+'/api/ai/overview/'+batch.id)).status(),403);
  await admin.context().route('**/*',route=>route.request().url().startsWith(base) ? route.continue() : route.abort());
  const popup = admin.waitForEvent('popup');
  await admin.click('#history a');
  const preview = await popup;
  await preview.waitForSelector('#secureAccessGate[open] #directAccessKey',{timeout:6000});
  assert.equal(preview.url(),sharedLink);
  assert.equal(await preview.locator('a[href^="/pilot/"]').count(),0);
  await preview.setViewportSize({width:360,height:640});
  assert.equal(await preview.locator('#secureAccessGate').evaluate(el=>el.scrollWidth <= el.clientWidth),true);
  await preview.fill('#directAccessKey','incorrect');
  await preview.click('#accessVisibility');
  assert.equal(await preview.getAttribute('#directAccessKey','type'),'text');
  await preview.click('#accessVisibility');
  assert.equal(await preview.getAttribute('#directAccessKey','type'),'password');
  await preview.press('#directAccessKey','Enter');
  await preview.waitForSelector('#accessErrorMessage:not(:empty)');
  await preview.press('#directAccessKey','Escape');
  assert.equal(await preview.locator('#secureAccessGate').isVisible(),true);
  await preview.close();
  const company = await browser.newPage();
  company.setDefaultTimeout(6000);
  assert.equal((await company.request.get(base+'/api/applications/job/'+batch.id)).status(),403);
  assert.equal((await company.request.post(manage+'reveal')).status(),403);
  await company.route('**/*',route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  const errors = [];
  company.on('pageerror',err=>errors.push(err.message));
  await company.addInitScript(() => {
    // The test browser blocks third-party CDN requests.
    window.tailwind = {};
    window.Chart = class { destroy() {} };
  });
  await company.goto(url);
  assert.equal(company.url(),base+'/applicants.html?job_id='+batch.id+'&mode=direct');
  assert.equal((await company.request.get(base+'/api/ai/overview/'+batch.id)).status(),403);
  await company.fill('#directAccessKey',password);
  await company.click('#verifyAccessBtn');
  await company.waitForSelector('a[href^="/pilot/"]',{state:'attached'});
  const applicantText = await company.locator('body').innerText();
  assert.match(applicantText,/Ramallah|رام الله/);
  for (const field of ['Product Security Engineer','contact@example.org','+970 59 123 4567'])
    assert.ok(applicantText.includes(field),field);
  await company.waitForFunction(() => Array.from(document.querySelectorAll('img[src="/assets/imported-candidate.svg"]')).filter(img=>img.naturalWidth>0).length >= 2);
  await company.click('#aiAssistantBtn');
  await company.click('[onclick="window.toggleAiPinView(true)"]');
  const pin = fs.readFileSync('views/employer/applicants.html','utf8').match(/input\.value === '(\d+)'/)[1];
  await company.fill('#pilotPinInput',pin);
  await company.click('[onclick="window.verifyPilotPin()"]');
  await company.waitForURL(base+'/ai.html?job_id='+batch.id+'&mode=direct');
  await company.waitForSelector('#candidateList > div',{state:'attached'});
  assert.equal(await company.locator('#candidateList > div').count(),30);
  assert.equal(await company.inputValue('#pilotSource'),'cv_only');
  await company.waitForSelector('#downloadCvBtn[href^="/pilot/"]',{state:'attached'});
  assert.equal(await company.getAttribute('#reviewApplicantBtn','href').then(v=>v.includes(batch.id)),true);
  assert.match(await company.getAttribute('#downloadCvBtn','href'),/^\/pilot\//);
  const overview = (await (await company.request.get(base+'/api/ai/overview/'+batch.id)).json()).candidates;
  assert.equal(overview.length,30);
  assert.ok(overview.every(c => c.location === 'Ramallah' && c.profession === 'Product Security Engineer'));
  assert.equal(await company.getAttribute('#detailAvatar','src'),'/assets/imported-candidate.svg');
  assert.equal(overview[0].match_score,80);
  const number = overview[0].id;
  const stage = base+'/api/jobs/'+batch.id+'/imports/'+number+'/status';
  assert.equal((await company.request.patch(stage,{data:{status:'shortlisted'}})).status(),200);
  assert.equal((await company.request.post(base+'/api/ai/job-dossier/'+batch.id,
    {data:{dontGenerate:true}}).then(r=>r.json())).code,'NO_DOSSIER');
  const runRequest = await company.request.post(base+'/api/ai/analyze-job/'+batch.id,
    {data:{applicationIds:[number],strictness:7,additionalInstructions:'Check scope'}});
  const {runId} = await runRequest.json();
  assert.ok(runId);
  assert.ok(await processNext(pool,run,input=>{
    assert.equal(input.strictness,7);
    assert.equal(input.instructions,'Check scope');
    return analyze(input);
  }));
  const progress = await company.request.get(base+'/api/ai/progress/'+batch.id+'?runId='+runId);
  assert.equal((await progress.json()).processed,1);
  assert.deepEqual(errors,[]);
  const results = (await (await company.request.get(base+'/api/applications/job/'+batch.id)).json()).applications;
  assert.deepEqual(results.map(c=>c.analysis_status),Array(30).fill('done'));
  const file = base+results[0].cv_path;
  assert.equal((await admin.request.get(file)).status(),401);
  assert.equal((await company.request.get(file)).status(),200);
  assert.equal((await admin.request.post(base+'/api/jobs/'+batch.id+'/verify-access',{data:{accessKey:password}})).status(),200);
  assert.equal((await admin.request.get(file)).status(),200);
  const other = await db.query('INSERT INTO pilot_batches(company,title,description,created_by,access_key_hash,access_key_encrypted) SELECT company,title,description,created_by,access_key_hash,access_key_encrypted FROM pilot_batches RETURNING id');
  assert.equal((await company.request.get(file.replace(batch.id,other.rows[0].id))).status(),401);
  const next = await post('rotate');
  assert.equal((await admin.request.get(file)).status(),401);
  assert.equal((await company.request.get(file)).status(),401);
  const unlock = async password => (await company.request.post(base+'/api/jobs/'+batch.id+'/verify-access',{data:{accessKey:password}})).status();
  assert.equal((await company.request.get(base+'/api/ai/overview/'+batch.id)).status(),403);
  assert.equal((await company.request.patch(stage,{data:{status:'accepted'}})).status(),403);
  assert.equal(await unlock(password),401);
  assert.equal(await unlock(next.password),200);
  await post('disable');
  assert.equal((await company.request.get(file)).status(),401);
  await db.exec("UPDATE pilot_batches SET is_direct_access_enabled=true,access_expires_at=now()-interval '1 day'");
  assert.equal(await unlock(next.password),401);
  for (let i=0;i<8;i++) await unlock('wrong');
  assert.equal(await unlock('wrong'),429);
  const schedule = data => admin.request.post(manage+'retention',{data});
  assert.equal((await schedule({days:1})).status(),400);
  assert.equal((await schedule({days:1,confirmBatch:batch.id})).status(),200);
  assert.equal((await purgeScheduled(pool)).rowCount,0);
  assert.equal((await (await schedule({days:null})).json()).delete_after,null);
  await db.query("UPDATE pilot_batches SET delete_after=now()-interval '1 minute' WHERE id!=$1",[batch.id]);
  assert.equal((await purgeScheduled(pool)).rowCount,1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM pilot_cvs')).rows[0].n,30);
  await post('delete');
  assert.equal((await db.query('SELECT * FROM pilot_cvs')).rows.length,0);
});
