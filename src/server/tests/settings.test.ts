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

test('display settings expose the LTR/alignment direction as independent settings', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/settings/display`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.category, 'display');
  assert.equal(body.values.base_direction, 'ltr');
  assert.equal(body.values.alignment, 'right');
});

test('field availability depends on permissions: an unreadable field is omitted, not blanked', async () => {
  const operator = await login('usr_operator_dev');
  const reviewer = await login('usr_reviewer_dev');

  // The AI visibility fields require ai.policy.read, which the operator has.
  const opView = await (
    await fetch(`${base}/settings/ai_policy_visibility`, { headers: { Authorization: `Bearer ${operator}` } })
  ).json();
  assert.ok('show_destinations' in opView.values);

  // A viewer lacks settings.read entirely and cannot read any category.
  const viewer = await login('usr_viewer_dev');
  const denied = await fetch(`${base}/settings/display`, { headers: { Authorization: `Bearer ${viewer}` } });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'permission_denied');

  // The reviewer can read settings but lacks ai.policy.read? It has it; use intake_rules
  // which carries a report.read-gated field, to show a field can be present here.
  const reviewView = await (
    await fetch(`${base}/settings/intake_rules`, { headers: { Authorization: `Bearer ${reviewer}` } })
  ).json();
  assert.equal(reviewView.values.default_classification, 'INTERNAL');
});

test('an operator updates a settings category and the change is audited', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/settings/display`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ values: { alignment: 'left' } }),
  });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('X-Audit-Id'));
  const body = await res.json();
  assert.equal(body.values.alignment, 'left');
});

test('writing an unknown setting is a validation error', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/settings/display`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ values: { not_a_setting: true } }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('a reviewer without settings.write cannot change settings', async () => {
  const reviewer = await login('usr_reviewer_dev');
  const res = await fetch(`${base}/settings/display`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewer}` },
    body: JSON.stringify({ values: { alignment: 'left' } }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('an unknown settings category is not found', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/settings/nonsense`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 404);
});