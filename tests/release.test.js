const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const postgres = require('../config/postgres');
const { feedItems, htmlElements, textContent } = require('../utils/importMarkup');

test('Supabase pools verify certificates even with conflicting URL settings', () => {
  const client = new Client(postgres('postgres://db.pooler.supabase.com/db?sslmode=disable&options=example'));
  assert.equal(client.ssl.rejectUnauthorized, true);
  assert.match(client.ssl.ca.at(-1), /BEGIN CERTIFICATE/);
  assert.equal(client.connectionParameters.options, 'example');
});

test('HTML and RSS preserve links, nested text, namespaces and CDATA', () => {
  const [a] = htmlElements('<a href="/jobs"><span>Work</span> &amp; careers</a>', n => n.name === 'a');
  assert.equal(a.attribs.href, '/jobs');
  assert.equal(textContent(a), 'Work & careers');
  const xml = '<rss><channel><item><title>A &amp; B</title><link>https://example.org</link><content:encoded><![CDATA[<p>Test</p>]]></content:encoded><pubDate>Today</pubDate></item></channel></rss>';
  assert.deepEqual(feedItems(xml), [{title:'A & B',link:'https://example.org',desc:'<p>Test</p>',pubDate:'Today'}]);
});

test('admin HTML routes require the admin guard and review HTML excludes analytics', async t => {
  const app = require('express')();
  const pass = (req,res,next) => next();
  require('../routes/pages')(app, {isAdmin:(req,res)=>res.sendStatus(403), isAuthenticated:pass,
    isProfessional:pass,isEmployer:pass,isEmployerOrDirectAccess:(req,res)=>res.sendStatus(401),isEmployerVerified:pass,pool:{}});
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await require('events').once(server,'listening');
  const res = await fetch('http://127.0.0.1:'+server.address().port+'/admin/admin_dashboard.html');
  assert.equal(res.status,403);
  for (const path of ['/employer/ai.html','/employer/applicants.html']) {
    const page = await fetch(new URL(path,res.url));
    assert.equal(page.status,401);
    assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  }
  for(const file of ['applicants','ai']) assert.doesNotMatch(require('fs').readFileSync('views/employer/'+file+'.html','utf8'), /googletagmanager|gtag\(/);
});
