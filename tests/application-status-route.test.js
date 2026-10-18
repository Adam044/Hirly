const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { validationResult } = require('express-validator');
const registerApplicationsRoutes = require('../routes/applications');

const startApplication = async (t, { sendInterviewEmail = async () => ({ success: true }) } = {}) => {
  const updates = [];
  const client = {
    async query(sql, params) {
      if (sql.includes('SELECT j.id AS job_id')) {
        return { rows: [{ job_id: 88, employer_id: 12 }] };
      }
      if (sql.includes('SELECT a.status as current_status')) {
        return { rows: [{
          current_status: 'pending',
          job_id: 88,
          employer_id: 12,
          title: 'Test role',
          email: 'applicant@example.com',
          first_name: 'Test'
        }] };
      }
      if (sql.includes('UPDATE applications')) {
        updates.push(params);
        return { rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    release() {}
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = { userType: 'employer', jobAccess: { '88': { unlockedAt: Date.now() } } };
    next();
  });
  registerApplicationsRoutes(app, { connect: async () => client }, {
    isAuthenticated: (req, res, next) => next(),
    isEmployer: (req, res, next) => next(),
    isEmployerOrDirectAccess: (req, res, next) => next(),
    isEmployerVerified: (req, res, next) => next(),
    isProfessional: (req, res, next) => next(),
    isEmailVerified: (req, res, next) => next(),
    upload: { none: () => (req, res, next) => next() },
    sendApplicationAcceptedEmail: async () => ({ success: true }),
    sendApplicationRejectedEmail: async () => ({ success: true }),
    sendApplicationInterviewScheduledEmail: sendInterviewEmail,
    handleValidationErrors: (req, res, next) => {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
      next();
    }
  });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  return { url: `http://127.0.0.1:${server.address().port}`, updates };
};

test('interview status stores the scheduled date, time zone, and message and sends an email', async t => {
  let emailed;
  const { url, updates } = await startApplication(t, {
    sendInterviewEmail: async (...args) => {
      emailed = args;
      return { success: true };
    }
  });
  const interviewAt = '2030-06-10T16:30:00.000Z';
  const response = await fetch(`${url}/api/applications/462/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: 'interviewing',
      interviewAt,
      interviewTimezone: 'Asia/Hebron',
      interviewMessage: 'Please bring your portfolio.'
    })
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.success, true);
  assert.equal(result.emailSent, true);
  assert.deepEqual(updates[0].slice(0, 5), [
    'interviewing',
    null,
    interviewAt,
    'Asia/Hebron',
    'Please bring your portfolio.'
  ]);
  assert.deepEqual(emailed, [
    'applicant@example.com',
    'Test',
    'Test role',
    interviewAt,
    'Asia/Hebron',
    'Please bring your portfolio.'
  ]);
});

test('interview status requires a future appointment and a time zone', async t => {
  const { url, updates } = await startApplication(t);
  const response = await fetch(`${url}/api/applications/462/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'interviewing' })
  });
  const result = await response.json();

  assert.equal(response.status, 400);
  assert.match(result.error, /date, time, and time zone/i);
  assert.equal(updates.length, 0);
});

test('email failure is reported without undoing the interview appointment', async t => {
  const { url, updates } = await startApplication(t, {
    sendInterviewEmail: async () => ({ success: false, error: 'SMTP unavailable' })
  });
  const response = await fetch(`${url}/api/applications/462/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: 'interviewing',
      interviewAt: '2030-06-10T16:30:00.000Z',
      interviewTimezone: 'UTC'
    })
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.success, true);
  assert.equal(result.emailSent, false);
  assert.equal(updates.length, 1);
});
