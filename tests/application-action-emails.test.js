const test = require('node:test');
const assert = require('node:assert/strict');
const rejectedTemplate = require('../utils/emailTemplates/applicationRejected');
const acceptedTemplate = require('../utils/emailTemplates/applicationAccepted');
const interviewTemplate = require('../utils/emailTemplates/applicationInterviewScheduled');
const aiInterviewTemplate = require('../utils/emailTemplates/interviewInvite');
const interviewCompletedTemplate = require('../utils/emailTemplates/interviewCompleted');
const jobApplicationNotificationTemplate = require('../utils/emailTemplates/jobApplicationNotification');
const { generateEmailHtmlWrapperRTL, generateEmailHtmlWrapperLTR } = require('../utils/emailTemplates/layout');

test('shared email layouts set direction and provide the common branded header and footer', () => {
  const rtl = generateEmailHtmlWrapperRTL('عنوان', '<p>مرحبًا.</p>', 'https://hirly.net');
  const ltr = generateEmailHtmlWrapperLTR('Subject', '<p>Hello.</p>', 'https://hirly.net');

  for (const html of [rtl, ltr]) {
    assert.match(html, /class="logo-img"/);
    assert.match(html, /class="footer-brand"/);
    assert.match(html, /Privacy Policy|سياسة الخصوصية/);
  }
  assert.match(rtl, /<html lang="ar" dir="rtl">/);
  assert.match(rtl, /class="content" dir="rtl"/);
  assert.match(ltr, /<html lang="en" dir="ltr">/);
  assert.match(ltr, /class="content" dir="ltr"/);
});

test('AI interview invitation includes Arabic copy and the branded RTL layout', () => {
  const { html, text } = aiInterviewTemplate(
    'مدير مشروع',
    'https://hirly.net/interview?token=sample',
    { expiresAt: '2030-06-10T16:30:00.000Z', durationMinutes: 20, instructions: 'أخبرنا عن خبرتك.' },
    'https://hirly.net'
  );

  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /الوظيفة:/);
  assert.match(text, /ابدأ المقابلة:/);
  assert.match(html, /footer-brand/);
});

test('interview completion and job application notification use the shared RTL layout', () => {
  const completed = interviewCompletedTemplate('مدير', 'أحمد', 'https://hirly.net');
  const applications = jobApplicationNotificationTemplate('الشركة', 'مدير', 2, '18/10/2026');

  for (const { html } of [completed, applications]) {
    assert.match(html, /<html lang="ar" dir="rtl">/);
    assert.match(html, /class="logo-img"/);
    assert.match(html, /class="footer-brand"/);
  }
  assert.match(completed.text, /اكتملت المقابلة/);
  assert.match(applications.text, /عدد 2 من الطلبات الجديدة/);
});

test('accepted email includes a useful plain-text alternative', () => {
  const { text } = acceptedTemplate('Adam', 'Product Manager', 'https://hirly.net');

  assert.match(text, /Product Manager/);
  assert.match(text, /https:\/\/hirly\.net\/dashboard\.html/);
});

test('rejection email includes employer message in HTML and plain text', () => {
  const { html, text } = rejectedTemplate('Adam', 'Product Manager', 'Thanks for applying.', 'https://hirly.net');

  assert.match(html, /Thanks for applying\./);
  assert.match(text, /Thanks for applying\./);
  assert.match(html, /https:\/\/hirly\.net\/jobs\.html/);
  assert.doesNotMatch(html, /<p[^>]*>https:\/\/hirly\.net<\/p>/);
});

test('rejection messages are escaped in HTML but preserved in plain text', () => {
  const message = '<script>alert("no")</script>';
  const { html, text } = rejectedTemplate('Adam', 'Product Manager', message, 'https://hirly.net');

  assert.match(html, /&lt;script&gt;alert\(&quot;no&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.ok(text.includes(message));
});

test('scheduled interview email includes time zone and employer message', () => {
  const { html, text } = interviewTemplate(
    'Adam',
    'Product Manager',
    '2026-11-18T15:30:00.000Z',
    'America/New_York',
    'Please bring your portfolio.',
    'https://hirly.net'
  );

  assert.match(text, /موعد المقابلة:/);
  assert.match(html, /America\/New_York/);
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(text, /Please bring your portfolio\./);
  assert.match(html, /https:\/\/hirly\.net\/dashboard\.html/);
});

test('scheduled interview message is escaped in HTML', () => {
  const message = '<img src=x onerror=alert(1)>';
  const { html, text } = interviewTemplate(
    'Adam',
    'Product Manager',
    '2026-11-18T15:30:00.000Z',
    'UTC',
    message,
    'https://hirly.net'
  );

  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x onerror/);
  assert.ok(text.includes(message));
});
