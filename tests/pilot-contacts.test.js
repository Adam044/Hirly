const test = require('node:test');
const assert = require('node:assert/strict');
const { extractContacts } = require('../services/pilotContacts');

test('Arabic contact headings and digits use a searchable city and phone', () => {
  assert.deepEqual(extractContacts('سارة طه\nمهندسة برمجيات\nمكان السكن: رام الله، فلسطين\nجوال: ٠٥٩٩ ١٢٣ ٤٥٦\nالبريد: sara@example.org'),
    { city:'Ramallah', profession:'مهندسة برمجيات', phone:'0599 123 456', email:'sara@example.org' });
});

test('workplaces and reference details do not become applicant contacts', () => {
  assert.deepEqual(extractContacts('Example Person\nExperience\nNablus, Palestine\n2018 - 2024\nReferences: other@example.org | +970 59 123 4567'), {});
  assert.deepEqual(extractContacts('Example Person\nReferences\nOther Person\nother@example.org'), {});
});

test('explicit labels support international cities, spaced email and job titles', () => {
  assert.deepEqual(extractContacts('Casey Doe\nJob title: Cloud Security Lead\nCity:London\nc.doe+cv @ example.org • Mobile: +44 7700 900123'),
    { profession:'Cloud Security Lead',city:'London',email:'c.doe+cv@example.org',phone:'+44 7700 900123' });
});

test('IDs, date ranges and markup are ignored', () => {
  assert.deepEqual(extractContacts('Student ID: 1234567890\n2017-2021\nJob title: <b>Developer</b>\nCity: <script>alert(1)</script>'), {});
});
