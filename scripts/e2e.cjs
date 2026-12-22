// Full backend acceptance against api/openapi.yaml. No legacy endpoints used.
const assert = require('node:assert/strict');
const { makeClient, runSmoke } = require('./smoke.cjs');

async function poll(label, fn, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${label}`);
}

(async () => {
  const base = process.env.E2E_BASE || process.env.SMOKE_BASE || 'http://localhost:8080';
  const { owner, app } = await runSmoke(base);
  const appId = app.id;
  const stamp = Date.now();
  console.log('1 register, CSRF, initial state, state machine OK');

  const bob = makeClient(base);
  await bob.request('POST', '/api/auth/register', {
    body: { email: `bob-e2e-${stamp}@example.com`, password: 'bob-password-1234', name: 'Bob' },
    csrf: false,
    expect: 201,
  });
  for (const suffix of ['', '/events', '/status-history']) {
    await bob.request('GET', `/api/applications/${appId}${suffix}`, { expect: 404 });
  }
  await bob.request('POST', `/api/applications/${appId}/transitions`, {
    body: { fromStatus: 'IN_PROGRESS', toStatus: 'REJECTED' }, expect: 404,
  });
  console.log('2 cross-user isolation (404) OK');

  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const eventSpecs = [
    { type: 'OA_RECEIVED', occurredAt: iso(now - 4 * 3600e3) },
    { type: 'OA_COMPLETED', occurredAt: iso(now - 3 * 3600e3) },
    { type: 'INTERVIEW_INVITED', occurredAt: iso(now - 2 * 3600e3) },
    { type: 'INTERVIEW_SCHEDULED', occurredAt: iso(now + 2 * 60e3), note: 'HR slot' },
    { type: 'INTERVIEW_COMPLETED', occurredAt: iso(now - 3600e3) },
  ];
  const createdEvents = [];
  for (const spec of eventSpecs) {
    const r = await owner.request('POST', `/api/applications/${appId}/events`, { body: spec, expect: 201 });
    assert.equal(r.data.type, spec.type);
    createdEvents.push(r.data);
  }
  // Multiple OA rounds are ordinary repeated events; backfilling does not change state.
  await owner.request('POST', `/api/applications/${appId}/events`, {
    body: { type: 'OA_RECEIVED', occurredAt: iso(now - 5 * 3600e3), note: 'round 2 received earlier' }, expect: 201,
  });
  await owner.request('POST', `/api/applications/${appId}/events`, {
    body: { type: 'INTERVIEW_COMPLETED', occurredAt: iso(now + 3600e3) }, expect: 400,
  });
  const stillInProgress = await owner.request('GET', `/api/applications/${appId}`, { expect: 200 });
  assert.equal(stillInProgress.data.status, 'IN_PROGRESS');
  console.log('3 five repeatable event types and future-time rules OK');

  // Calendar only sees INTERVIEW_SCHEDULED, never INTERVIEW_COMPLETED.
  const cal = await owner.request('GET', '/api/calendar', { expect: 200 });
  assert.equal(cal.data.items.length, 1);
  assert.equal(cal.data.items[0].kind, 'INTERVIEW_SCHEDULED');
  const scheduled = createdEvents[3];
  await owner.request('POST', '/api/reminders', {
    body: { eventId: createdEvents[0].id, leadSeconds: 60 }, expect: 400,
  });
  // 120s in future - 300s lead => due immediately.
  await owner.request('POST', '/api/reminders', {
    body: { eventId: scheduled.id, leadSeconds: 300 }, expect: 200,
  });
  await poll('worker-generated interview reminder notification', async () => {
    const r = await owner.request('GET', '/api/notifications?unread=true', { expect: 200 });
    return r.data.items.length > 0 ? r.data.items : null;
  });
  await owner.request('POST', '/api/notifications/read-all', { expect: 200 });
  await new Promise((r) => setTimeout(r, 3500));
  const unreadAfterWait = await owner.request('GET', '/api/notifications?unread=true', { expect: 200 });
  assert.equal(unreadAfterWait.data.items.length, 0, 'sent reminder must not be duplicated');

  // Editing scheduled time re-arms reminder; changing type away removes reminder and calendar item.
  await owner.request('PATCH', `/api/applications/${appId}/events/${scheduled.id}`, {
    body: { occurredAt: iso(now + 4 * 60e3) }, expect: 200,
  });
  await poll('updated reminder notification', async () => {
    const r = await owner.request('GET', '/api/notifications?unread=true', { expect: 200 });
    return r.data.items.length > 0;
  });
  await owner.request('PATCH', `/api/applications/${appId}/events/${scheduled.id}`, {
    body: { type: 'INTERVIEW_INVITED', occurredAt: iso(now - 30e3) }, expect: 200,
  });
  const rems = await owner.request('GET', '/api/reminders', { expect: 200 });
  assert.equal(rems.data.items.length, 0);
  const calAfter = await owner.request('GET', '/api/calendar', { expect: 200 });
  assert.equal(calAfter.data.items.length, 0);
  console.log('4 reminders, real worker dedupe/sync, calendar OK');

  // Attachments upload, ownership, download, delete.
  const form = new FormData();
  form.append('file', new Blob(['resume content e2e'], { type: 'text/plain' }), 'resume-e2e.txt');
  const fileRes = await owner.request('POST', `/api/applications/${appId}/files`, { form, expect: 201 });
  const fileId = fileRes.data.id;
  await bob.request('GET', `/api/files/${fileId}/download`, { expect: 404 });
  const download = await owner.request('GET', `/api/files/${fileId}/download`, { expect: 200 });
  assert.equal(download.text, 'resume content e2e');
  const inlinePreview = await owner.request('GET', `/api/files/${fileId}/preview`, { expect: 200 });
  assert(inlinePreview.headers.get('content-disposition').startsWith('inline'));
  assert.equal(inlinePreview.text, 'resume content e2e');
  await owner.request('DELETE', `/api/files/${fileId}`, { expect: 204 });
  await owner.request('GET', `/api/files/${fileId}`, { expect: 404 });
  console.log('5 files lifecycle and isolation OK');

  // Terminal, reopen, correction in terminal, immutable history.
  await owner.request('POST', `/api/applications/${appId}/transitions`, {
    body: { fromStatus: 'IN_PROGRESS', toStatus: 'OFFER' }, expect: 200,
  });
  await owner.request('POST', `/api/applications/${appId}/events`, {
    body: { type: 'OA_RECEIVED', occurredAt: iso(now - 1000) }, expect: 409,
  });
  const editTarget = createdEvents[0];
  await owner.request('PATCH', `/api/applications/${appId}/events/${editTarget.id}`, {
    body: { note: 'corrected in OFFER' }, expect: 200,
  });
  await owner.request('POST', `/api/applications/${appId}/reopen`, {
    body: { fromStatus: 'OFFER', toStatus: 'APPLIED' }, expect: 400,
  });
  await owner.request('POST', `/api/applications/${appId}/reopen`, {
    body: { fromStatus: 'OFFER', note: 'reopen explicitly' }, expect: 200,
  });
  await owner.request('POST', `/api/applications/${appId}/transitions`, {
    body: { fromStatus: 'IN_PROGRESS', toStatus: 'REJECTED' }, expect: 200,
  });
  const history = await owner.request('GET', `/api/applications/${appId}/status-history`, { expect: 200 });
  assert.equal(history.data.items.length, 5);
  assert.equal(history.data.items[0].fromStatus, null);
  console.log('6 OFFER -> reopen -> REJECTED and read-only history OK');

  // Cross-module reads use only the new statuses/events.
  const activities = await owner.request('GET', `/api/activities?applicationId=${appId}`, { expect: 200 });
  assert(activities.data.items.some((x) => x.kind === 'STATUS_CHANGE'));
  assert(activities.data.items.some((x) => x.kind === 'EVENT'));
  const home = await owner.request('GET', '/api/home', { expect: 200 });
  assert.equal(home.data.statusCounts.REJECTED, 1);
  const stats = await owner.request('GET', '/api/analytics?days=30', { expect: 200 });
  assert(stats.data.reachedCounts.OFFER >= 1 && stats.data.reachedCounts.REJECTED >= 1);
  assert.equal(stats.data.dailyActivity.length, 30);

  await owner.request('PATCH', '/api/preferences', {
    body: { timezone: 'Asia/Shanghai', defaultReminderLeadSeconds: 3600 }, expect: 200,
  });
  await owner.request('PATCH', '/api/preferences', { body: { timezone: 'Mars/Invalid' }, expect: 400 });

  const snippet = await owner.request('POST', '/api/snippets', {
    body: { title: 'Intro', content: 'Hello, I am...' }, expect: 201,
  });
  await bob.request('GET', `/api/snippets/${snippet.data.id}`, { expect: 404 });
  await owner.request('PATCH', `/api/snippets/${snippet.data.id}`, { body: { content: 'Updated intro' }, expect: 200 });
  await owner.request('DELETE', `/api/snippets/${snippet.data.id}`, { expect: 204 });

  const view = await owner.request('POST', '/api/views', {
    body: { name: 'Rejected with OA', statuses: ['REJECTED'], eventTypes: ['OA_RECEIVED'] }, expect: 201,
  });
  const filtered = await owner.request('GET', `/api/views/${view.data.id}/applications`, { expect: 200 });
  assert.equal(filtered.data.items.length, 1);
  assert.equal(filtered.data.items[0].id, appId);
  await owner.request('POST', '/api/views', {
    body: { name: 'Bad', statuses: ['LEGACY_STAGE'], eventTypes: [] }, expect: 400,
  });

  // JD parser never writes applications and rejects SSRF targets.
  const beforeApps = await owner.request('GET', '/api/applications', { expect: 200 });
  const parsed = await owner.request('POST', '/api/jd/parse', {
    body: { text: 'Company: Parsed Co\nPosition: Platform Engineer\nBuild Go services' }, expect: 200,
  });
  assert.equal(parsed.data.company, 'Parsed Co');
  await owner.request('POST', '/api/jd/parse', { body: { url: 'http://127.0.0.1/admin' }, expect: 400 });
  const afterApps = await owner.request('GET', '/api/applications', { expect: 200 });
  assert.equal(afterApps.data.items.length, beforeApps.data.items.length);

  // Search and CSV import/export.
  const csvText = `company,position,notes\nCSV Alpha ${stamp},Engineer,from csv\nCSV Beta ${stamp},Designer,from csv\n`;
  const importForm = new FormData();
  importForm.append('file', new Blob([csvText], { type: 'text/csv' }), 'import.csv');
  const imported = await owner.request('POST', '/api/transfers/import', { form: importForm, expect: 201 });
  assert.equal(imported.data.created, 2);
  const searchHit = await owner.request('GET', `/api/search?q=${encodeURIComponent('CSV Alpha ' + stamp)}`, { expect: 200 });
  assert.equal(searchHit.data.items.length, 1);
  assert.equal(searchHit.data.items[0].status, 'APPLIED');
  const badImportForm = new FormData();
  badImportForm.append('file', new Blob([`company,position,status\nForbiddenCSV,Role,OFFER\n`], { type: 'text/csv' }), 'bad.csv');
  await owner.request('POST', '/api/transfers/import', { form: badImportForm, expect: 400 });
  await owner.request('POST', '/api/applications', { body: { company: '=1+1', position: 'Formula Test' }, expect: 201 });
  const exported = await owner.request('GET', '/api/transfers/export', { expect: 200 });
  assert(exported.text.includes("'=1+1"));
  console.log('6b search and CSV import/export OK');

  // Explicit cascade delete on owned data, then logout invalidates session.
  const disposable = await owner.request('POST', '/api/applications', {
    body: { company: 'Delete Me', position: 'Temp' }, expect: 201,
  });
  await owner.request('DELETE', `/api/applications/${disposable.data.id}`, { expect: 204 });
  await owner.request('GET', `/api/applications/${disposable.data.id}`, { expect: 404 });
  await owner.request('POST', '/api/auth/logout', { expect: 204 });
  await owner.request('GET', '/api/me', { expect: 401 });
  console.log('E2E PASS: complete new OfferLog backend lifecycle and all peripheral modules');
})().catch((err) => { console.error(err); process.exit(1); });
