import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../http/server.ts';

let base: string;
let server: ReturnType<typeof createApp>;

before(async () => {
  server = createApp();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api/v1`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function login(username: string): Promise<string> {
  const res = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'dev-password' }),
  });
  assert.equal(res.status, 200);
  return (await res.json()).token;
}

function auth(token: string) {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

test('only a principal with audit.read may read the trail', async () => {
  const viewerToken = await login('usr_viewer_dev');
  const denied = await fetch(`${base}/audit`, { headers: auth(viewerToken) });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'permission_denied');

  const adminToken = await login('usr_admin_dev');
  const allowed = await fetch(`${base}/audit`, { headers: auth(adminToken) });
  assert.equal(allowed.status, 200);
  assert.ok(Array.isArray(await allowed.json()));
});

test('a privileged action writes an entry with metadata only', async () => {
  const adminToken = await login('usr_admin_dev');
  // A settings change is a privileged action that must leave a trace.
  const change = await fetch(`${base}/settings/display`, {
    method: 'PUT',
    headers: auth(adminToken),
    body: JSON.stringify({ values: { base_direction: 'rtl' } }),
  });
  assert.equal(change.status, 200);

  const entries = await (
    await fetch(`${base}/audit?action=settings.update`, { headers: auth(adminToken) })
  ).json();
  const entry = entries.find((e: { actor: string }) => e.actor === 'usr_admin_dev');
  assert.ok(entry, 'the settings change is recorded');
  assert.equal(entry.outcome, 'success');
  assert.ok(entry.target);
  assert.ok(entry.summary);
  // The trail never records prompt or output content.
  assert.equal(entry.prompt, undefined);
  assert.equal(entry.output, undefined);

  // Restore the default so later tests see the seeded configuration.
  await fetch(`${base}/settings/display`, {
    method: 'PUT',
    headers: auth(adminToken),
    body: JSON.stringify({ values: { base_direction: 'ltr' } }),
  });
});

test('an AI invocation is audited as usage metadata, never prompt content', async () => {
  const token = await login('usr_operator_dev');
  const secret = 'A secret operational task string that must not be logged.';
  const invoke = await fetch(`${base}/ai/gateway/invoke`, {
    method: 'POST',
    headers: auth(token),
    body: JSON.stringify({ role: 'FAST_MODEL', classification: 'INTERNAL', task: secret }),
  });
  // The gateway may answer (simulated) or refuse; either way no task text is stored.
  assert.ok([200, 403, 503].includes(invoke.status));

  const entries = await (
    await fetch(`${base}/audit?action=ai.invoke`, { headers: { Authorization: `Bearer ${token}` } })
  ).json();
  if (entries.length > 0) {
    for (const e of entries) {
      assert.doesNotMatch(JSON.stringify(e), /secret operational task/i);
      assert.equal(e.prompt, undefined);
    }
  }
});

test('a denied action is recorded with its stable reason code', async () => {
  const viewerToken = await login('usr_viewer_dev');
  const denied = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: auth(viewerToken),
    body: JSON.stringify({}),
  });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'permission_denied');

  const adminToken = await login('usr_admin_dev');
  const entries = await (
    await fetch(`${base}/audit?actor=usr_viewer_dev`, { headers: auth(adminToken) })
  ).json();
  const denial = entries.find((e: { outcome: string }) => e.outcome === 'denied');
  assert.ok(denial, 'the denial is recorded');
  assert.equal(denial.code, 'permission_denied');
});

test('the audit filter narrows by action prefix and the limit is validated', async () => {
  const token = await login('usr_admin_dev');

  const filtered = await fetch(`${base}/audit?action=access.`, { headers: auth(token) });
  assert.equal(filtered.status, 200);
  const rows = await filtered.json();
  for (const r of rows) assert.match(r.action, /^access\./);

  const badLimit = await fetch(`${base}/audit?limit=1000`, { headers: auth(token) });
  assert.equal(badLimit.status, 422);
  assert.equal((await badLimit.json()).code, 'validation_error');

  const limitOne = await fetch(`${base}/audit?limit=1`, { headers: auth(token) });
  const one = await limitOne.json();
  assert.ok(one.length <= 1);
});

test('entries are returned newest first', async () => {
  const token = await login('usr_admin_dev');
  const rows = await (await fetch(`${base}/audit?limit=50`, { headers: auth(token) })).json();
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i - 1].at >= rows[i].at, 'entries are ordered newest first');
  }
});