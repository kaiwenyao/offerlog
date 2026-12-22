// Smoke check for the new OfferLog /api contract (no legacy /api/v1 calls).
const assert = require('node:assert/strict');

function makeClient(base) {
  const origin = base.replace(/\/$/, '');
  const cookies = new Map();
  const client = {
    base: origin,
    csrf: '',
    cookieHeader() {
      return [...cookies.values()].join('; ');
    },
    async request(method, path, options = {}) {
      const headers = { ...(options.headers || {}) };
      const cookieHeader = client.cookieHeader();
      if (cookieHeader) headers.Cookie = cookieHeader;
      if (options.csrf !== false && !['GET', 'HEAD', 'OPTIONS'].includes(method) && client.csrf) {
        headers['X-CSRF-Token'] = client.csrf;
      }
      let body = options.form;
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(options.body);
      }
      const res = await fetch(origin + path, { method, headers, body, redirect: 'manual' });
      for (const line of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
        const pair = line.split(';', 1)[0];
        const idx = pair.indexOf('=');
        const name = pair.slice(0, idx);
        const value = pair.slice(idx + 1);
        if (/max-age=0/i.test(line) || value === '') cookies.delete(name);
        else cookies.set(name, `${name}=${value}`);
      }
      const text = await res.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch { data = text; }
      }
      if (data && typeof data === 'object' && data.csrfToken) client.csrf = data.csrfToken;
      if (options.expect !== undefined) {
        assert.equal(res.status, options.expect, `${method} ${path} expected ${options.expect}, got ${res.status}: ${text}`);
      }
      return { status: res.status, data, text, headers: res.headers };
    },
  };
  return client;
}

async function runSmoke(base) {
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const anon = makeClient(base);
  await anon.request('GET', '/health/live', { expect: 200 });
  await anon.request('GET', '/health/ready', { expect: 200 });
  await anon.request('GET', '/api/applications', { expect: 401 });
  // Legacy API paths are intentionally gone.
  await anon.request('GET', '/api/v1/applications', { expect: 404 });

  const owner = makeClient(base);
  await owner.request('POST', '/api/auth/register', {
    body: { email: `smoke-${stamp}@example.com`, password: 'smoke-password-123', name: 'Smoke Owner' },
    csrf: false,
    expect: 201,
  });
  await owner.request('GET', '/api/me', { expect: 200 });

  // CSRF header required for cookie-authenticated writes; cross-site Origin rejected.
  // Reuse cookies but omit CSRF token.
  const savedCsrf = owner.csrf;
  owner.csrf = '';
  await owner.request('POST', '/api/applications', { body: { company: 'CSRF', position: 'Blocked' }, csrf: false, expect: 403 });
  owner.csrf = savedCsrf;
  await owner.request('POST', '/api/applications', {
    body: { company: 'Evil', position: 'Blocked' },
    headers: { Origin: 'https://evil.invalid' },
    expect: 403,
  });

  await owner.request('POST', '/api/applications', {
    body: { company: 'Invalid', position: 'Blocked', status: 'OFFER' },
    expect: 400,
  });
  const created = await owner.request('POST', '/api/applications', {
    body: { company: 'Smoke Corp', position: 'Backend Engineer', notes: 'created by smoke' },
    expect: 201,
  });
  const app = created.data;
  assert.equal(app.status, 'APPLIED');
  await owner.request('POST', `/api/applications/${app.id}/transitions`, {
    body: { fromStatus: 'APPLIED', toStatus: 'OFFER' },
    expect: 409,
  });
  await owner.request('POST', `/api/applications/${app.id}/transitions`, {
    body: { fromStatus: 'APPLIED', toStatus: 'IN_PROGRESS' },
    expect: 200,
  });
  return { owner, app };
}

if (require.main === module) {
  runSmoke(process.env.SMOKE_BASE || process.env.E2E_BASE || 'http://localhost:8080')
    .then(() => console.log('smoke OK: new /api lifecycle, CSRF, status rules verified'))
    .catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { makeClient, runSmoke };
