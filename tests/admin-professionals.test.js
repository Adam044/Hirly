const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

test('professional deletion requires confirmation and refreshes the list', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = [];
  const users = [{ id: 41, professional_id: 93, first_name: 'Test', last_name: 'Account' }];
  await page.route('**/*', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `
      <table><tbody id="freelancersTableBody"></tbody></table>
      <script type="module">
        import { initProfessionals, loadProfessionalsData } from '/js/admin/sections/Professionals.js';
        initProfessionals();
        loadProfessionalsData();
      </script>` });
    if (path.startsWith('/js/admin/')) return route.fulfill({ path: 'public' + path });
    if (path === '/admin/professionals') return route.fulfill({
      json: { success: true, professionals: users, pagination: { hasMore: false } }
    });
    if (path === '/admin/delete-user') {
      requests.push([request.method(), request.postDataJSON()]);
      users.length = 0;
      return route.fulfill({ json: { success: true } });
    }
    return route.abort();
  });
  await page.goto('http://hirly.test/');
  await page.click('.delete-btn');
  await page.click('#modalCancelBtn');
  await page.waitForSelector('#confirmModal', { state: 'detached' });
  assert.deepEqual(requests, []);
  await page.click('.delete-btn');
  await page.click('#modalConfirmBtn');
  await page.waitForSelector('#confirmModal', { state: 'detached' });
  await page.waitForSelector('.delete-btn', { state: 'detached' });
  assert.deepEqual(requests, [['POST', { userId: '41' }]]);
  assert.deepEqual(errors, []);
});

test('admin deletion removes only the selected account data and rolls back on restricted records', async t => {
  const express = require('express');
  const { PGlite } = require('@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE users (id int PRIMARY KEY);
    CREATE TABLE professionals (id int PRIMARY KEY, user_id int REFERENCES users);
    CREATE TABLE employers (id int PRIMARY KEY, user_id int REFERENCES users);
    CREATE TABLE education (user_id int REFERENCES users);
    CREATE TABLE services (professional_id int REFERENCES professionals);
    CREATE TABLE profile_views (professional_id int REFERENCES professionals, viewer_id int REFERENCES employers);
    CREATE TABLE email_preferences (user_id int REFERENCES users);
    CREATE TABLE email_notifications (user_id int REFERENCES users);
    CREATE TABLE applications (professional_id int REFERENCES users);
    CREATE TABLE jobs (employer_id int REFERENCES users, status text);
    CREATE TABLE email_verification_tokens (user_id int REFERENCES users);
    CREATE TABLE password_reset_tokens (user_id int REFERENCES users);
    CREATE TABLE contracts (professional_id int REFERENCES users);
    INSERT INTO users VALUES (41),(42),(43);
    INSERT INTO professionals VALUES (42,41),(41,42);
    INSERT INTO employers VALUES (1,43);
    INSERT INTO education VALUES (41),(41),(42);
    INSERT INTO services VALUES (41),(42);
    INSERT INTO profile_views VALUES (41,1),(42,1);
    INSERT INTO email_preferences VALUES (41),(42);
    INSERT INTO email_notifications VALUES (41),(42);
    INSERT INTO applications VALUES (41),(42);
    INSERT INTO contracts VALUES (42);
  `);
  const client = {
    async query(sql, params) {
      const result = await db.query(sql, params);
      return { ...result, rowCount: result.affectedRows };
    },
    release() {}
  };
  const app = express();
  app.use(express.json());
  const pass = (req, res, next) => next();
  require('../routes/admin')(app, { connect: async () => client }, {
    isAuthenticated: pass, isAdmin: pass, uploadAdminLogo: pass
  });
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => server.close());
  const remove = userId => fetch('http://127.0.0.1:' + server.address().port + '/admin/delete-user', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId })
  });
  assert.equal((await remove('41')).status, 200);
  assert.equal((await remove('41')).status, 404);
  assert.equal((await remove('42')).status, 409);
  const rows = async sql => (await db.query(sql)).rows;
  assert.deepEqual(await rows('SELECT id FROM users ORDER BY id'), [{ id: 42 }, { id: 43 }]);
  for (const table of ['professionals', 'education', 'email_preferences', 'email_notifications']) {
    assert.deepEqual(await rows('SELECT user_id FROM ' + table), [{ user_id: 42 }], table);
  }
  for (const table of ['services', 'profile_views']) {
    assert.deepEqual(await rows('SELECT professional_id FROM ' + table), [{ professional_id: 41 }], table);
  }
  assert.deepEqual(await rows('SELECT professional_id FROM applications'), [{ professional_id: 42 }]);
});
