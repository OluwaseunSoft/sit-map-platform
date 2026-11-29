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
  return (await res.json()).token;
}

async function invoke(token: string, body: Record<string, unknown>) {
  return fetch(`${base}/ai/gateway/invoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

test('a permitted call returns a draft marked simulated, with audit metadata', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('X-Audit-Id'));
  const body = await res.json();

  assert.equal(body.draft, true, 'AI output is always a draft');
  assert.equal(body.simulated, true, 'no live model is wired, so the result is marked simulated');
  assert.equal(body.adapter, 'stub');
  assert.equal(body.role, 'FAST_MODEL');
  assert.equal(body.destination_kind, 'local');
  assert.ok(body.destination_id && body.provider && body.model);
  assert.equal(typeof body.latency_ms, 'number');
});

test('the caller names a logical role, and a provider never leaks into the request', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, { role: 'REASONING_MODEL', classification: 'INTERNAL' });
  const body = await res.json();
  // The response reports the provider/model the policy chose; the caller did not name them.
  assert.equal(body.role, 'REASONING_MODEL');
  assert.equal(body.model, 'reasoning-local');
});

test('policy is fail-closed: no matching policy denies the call', async () => {
  const token = await login('usr_operator_dev');
  // There is no policy row for RESTRICTED, so this must be denied, not defaulted.
  const res = await invoke(token, { role: 'FAST_MODEL', classification: 'RESTRICTED' });
  assert.equal(res.status, 403);
  const problem = await res.json();
  assert.equal(problem.code, 'policy_denied');
  assert.match(problem.detail, /fail-closed/i);
});

test('the router does not widen permission by substituting a destination', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, {
    role: 'FAST_MODEL',
    classification: 'INTERNAL',
    destination_id: 'some-cloud-endpoint',
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'policy_denied');
});

test('VISION_MODEL requires a vision-capable destination', async () => {
  const token = await login('usr_operator_dev');
  // The vision policy row exists and is vision-capable, so this succeeds.
  const ok = await invoke(token, { role: 'VISION_MODEL', classification: 'INTERNAL' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).role, 'VISION_MODEL');
});

test('a caller without ai.invoke is denied (viewer)', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await invoke(viewer, { role: 'FAST_MODEL', classification: 'INTERNAL' });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('an unknown role is a validation error, not a policy denial', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, { role: 'SUPER_MODEL', classification: 'INTERNAL' });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('the policy matrix lists explicit rows for the caller org only', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/ai/policies`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const rows = await res.json();
  assert.ok(Array.isArray(rows));
  assert.ok(rows.length >= 3);
  for (const row of rows) {
    assert.equal(row.org_id, 'org_training');
    assert.ok(['FAST_MODEL', 'REASONING_MODEL', 'VISION_MODEL'].includes(row.role));
  }
  const vision = rows.find((r: { role: string }) => r.role === 'VISION_MODEL');
  assert.equal(vision.vision, true, 'the vision row is explicitly vision-capable');
});

test('the gateway response never carries prompt or secret content', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, {
    role: 'FAST_MODEL',
    classification: 'INTERNAL',
    prompt_digest: 'sha256:deadbeef',
  });
  const body = await res.json();
  const raw = JSON.stringify(body);
  // The digest may be echoed in audit context, but a raw prompt must never appear.
  assert.equal(body.prompt, undefined);
  assert.equal(body.secret, undefined);
  assert.match(raw, /simulated draft/);
});

// ---- Adapter seam: stub by default, real HTTP when configured ---------------

test('with no destination configured, the adapter is the stub and output is simulated', async () => {
  const token = await login('usr_operator_dev');
  const body = await (
    await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' })
  ).json();
  assert.equal(body.adapter, 'stub');
  assert.equal(body.simulated, true);
  assert.equal(body.draft, true);
});

test('a configured but unreachable destination fails closed, never falling back to the stub', async () => {
  const token = await login('usr_operator_dev');
  const previous = process.env.SITMAP_AI_BASE_URL;
  // A port nothing is listening on: the adapter must deny, not pretend.
  process.env.SITMAP_AI_BASE_URL = 'http://127.0.0.1:9';
  try {
    const res = await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' });
    assert.equal(res.status, 503);
    const problem = await res.json();
    assert.equal(problem.code, 'not_configured');
  } finally {
    if (previous === undefined) delete process.env.SITMAP_AI_BASE_URL;
    else process.env.SITMAP_AI_BASE_URL = previous;
  }
});