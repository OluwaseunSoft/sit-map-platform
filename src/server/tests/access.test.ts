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

test('an administrator lists principals and roles with no credential material', async () => {
  const token = await login('usr_admin_dev');

  const principals = await fetch(`${base}/access/principals`, { headers: auth(token) });
  assert.equal(principals.status, 200);
  const list = await principals.json();
  assert.ok(list.length >= 4);
  for (const p of list) {
    assert.equal(p.password, undefined);
    assert.equal(p.access, undefined);
    assert.ok(Array.isArray(p.permissions));
  }

  const roles = await fetch(`${base}/access/roles`, { headers: auth(token) });
  assert.equal(roles.status, 200);
  const roleList = await roles.json();
  assert.ok(roleList.some((r: { name: string }) => r.name === 'administrator'));
  const operatorRole = roleList.find((r: { name: string; permissions: string[] }) => r.name === 'operator');
  assert.ok(operatorRole?.permissions.includes('rfi.create'));
  assert.ok(operatorRole?.permissions.includes('rfi.read'));
});

test('an operator without access.read is denied the access surface', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/access/principals`, { headers: auth(token) });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('a viewer cannot read the access surface either', async () => {
  const token = await login('usr_viewer_dev');
  const res = await fetch(`${base}/access/roles`, { headers: auth(token) });
  assert.equal(res.status, 403);
});

test('an administrator creates a principal, which is then addressable by id', async () => {
  const token = await login('usr_admin_dev');
  const res = await fetch(`${base}/access/principals`, {
    method: 'POST',
    headers: auth(token),
    body: JSON.stringify({
      id: 'usr_triage_test',
      display_name: 'Triage (Test)',
      roles: ['analyst'],
      clearance: 'INTERNAL',
      allowed_layers: ['training-libya'],
      permissions: ['report.read', 'collation.run'],
    }),
  });
  assert.equal(res.status, 201);
  assert.ok(res.headers.get('x-audit-id'));
  const created = await res.json();
  assert.equal(created.id, 'usr_triage_test');
  assert.equal(created.password, undefined);

  const read = await fetch(`${base}/access/principals/usr_triage_test`, { headers: auth(token) });
  assert.equal(read.status, 200);
  const view = await read.json();
  assert.deepEqual(view.permissions, ['report.read', 'collation.run']);
  assert.equal(view.clearance, 'INTERNAL');
});

test('creating a principal with an unknown permission is refused, naming it', async () => {
  const token = await login('usr_admin_dev');
  const res = await fetch(`${base}/access/principals`, {
    method: 'POST',
    headers: auth(token),
    body: JSON.stringify({
      id: 'usr_bad_perm',
      display_name: 'Bad Permission',
      roles: ['analyst'],
      clearance: 'INTERNAL',
      allowed_layers: ['training-libya'],
      permissions: ['report.read', 'teleport.anywhere'],
    }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'permissions'));
});

test('creating a principal with an unknown role is refused, naming it', async () => {
  const token = await login('usr_admin_dev');
  const res = await fetch(`${base}/access/principals`, {
    method: 'POST',
    headers: auth(token),
    body: JSON.stringify({
      id: 'usr_bad_role',
      display_name: 'Bad Role',
      roles: ['wizard'],
      clearance: 'INTERNAL',
      allowed_layers: ['training-libya'],
      permissions: ['report.read'],
    }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'roles'));
});

test('a duplicate principal id is a typed conflict, not a silent overwrite', async () => {
  const token = await login('usr_admin_dev');
  const body = JSON.stringify({
    id: 'usr_dupe_test',
    display_name: 'Dupe (Test)',
    roles: ['viewer'],
    clearance: 'PUBLIC',
    allowed_layers: ['training-libya'],
    permissions: ['report.read'],
  });
  const first = await fetch(`${base}/access/principals`, { method: 'POST', headers: auth(token), body });
  assert.equal(first.status, 201);
  const second = await fetch(`${base}/access/principals`, { method: 'POST', headers: auth(token), body });
  assert.equal(second.status, 409);
  assert.equal((await second.json()).code, 'conflict');
});

test('a permission change takes effect on the principal\u2019s next call', async () => {
  const adminToken = await login('usr_admin_dev');
  const viewerToken = await login('usr_viewer_dev');

  // Baseline: a viewer cannot read the audit trail.
  const before1 = await fetch(`${base}/audit`, { headers: auth(viewerToken) });
  assert.equal(before1.status, 403);

  // The administrator grants audit.read to the viewer.
  const patch = await fetch(`${base}/access/principals/usr_viewer_dev`, {
    method: 'PUT',
    headers: auth(adminToken),
    body: JSON.stringify({ permissions: ['report.read', 'rfi.read', 'overlay.read', 'knowledge.read', 'audit.read'] }),
  });
  assert.equal(patch.status, 200);

  // The same session token now carries the new permission, because the server
  // re-reads the authorisation store rather than trusting the token's claims.
  const after = await fetch(`${base}/audit`, { headers: auth(viewerToken) });
  assert.equal(after.status, 200);

  // Restore the viewer so later tests see the seeded configuration.
  await fetch(`${base}/access/principals/usr_viewer_dev`, {
    method: 'PUT',
    headers: auth(adminToken),
    body: JSON.stringify({ permissions: ['report.read', 'rfi.read', 'overlay.read', 'knowledge.read'] }),
  });
});

test('deactivating a principal makes its token indistinguishable from an invalid one', async () => {
  const adminToken = await login('usr_admin_dev');
  await fetch(`${base}/access/principals`, {
    method: 'POST',
    headers: auth(adminToken),
    body: JSON.stringify({
      id: 'usr_deactivate_test',
      display_name: 'Deactivate (Test)',
      roles: ['viewer'],
      clearance: 'PUBLIC',
      allowed_layers: ['training-libya'],
      permissions: ['report.read'],
    }),
  });
  const victimToken = await login('usr_deactivate_test');
  assert.equal((await fetch(`${base}/reports`, { headers: auth(victimToken) })).status, 200);

  await fetch(`${base}/access/principals/usr_deactivate_test`, {
    method: 'PUT',
    headers: auth(adminToken),
    body: JSON.stringify({ active: false }),
  });

  const res = await fetch(`${base}/reports`, { headers: auth(victimToken) });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, 'unauthenticated');
});

test('an administrator cannot deactivate its own principal', async () => {
  const adminToken = await login('usr_admin_dev');
  const res = await fetch(`${base}/access/principals/usr_admin_dev`, {
    method: 'PUT',
    headers: auth(adminToken),
    body: JSON.stringify({ active: false }),
  });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'conflict');
});

test('a role can be created or replaced, and its permissions validated', async () => {
  const token = await login('usr_admin_dev');
  const ok = await fetch(`${base}/access/roles/triage_test`, {
    method: 'PUT',
    headers: auth(token),
    body: JSON.stringify({ description: 'Triage role.', permissions: ['report.read', 'collation.run'] }),
  });
  assert.equal(ok.status, 200);
  const role = await ok.json();
  assert.equal(role.name, 'triage_test');
  assert.deepEqual(role.permissions, ['report.read', 'collation.run']);

  const bad = await fetch(`${base}/access/roles/broken_test`, {
    method: 'PUT',
    headers: auth(token),
    body: JSON.stringify({ description: 'Broken.', permissions: ['not.a.permission'] }),
  });
  assert.equal(bad.status, 422);
});

test('an operator cannot administer access', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/access/roles/whatever`, {
    method: 'PUT',
    headers: auth(token),
    body: JSON.stringify({ description: 'Attempt.', permissions: ['report.read'] }),
  });
  assert.equal(res.status, 403);
});

test('reading an unknown principal is a typed 404', async () => {
  const token = await login('usr_admin_dev');
  const res = await fetch(`${base}/access/principals/usr_nope`, { headers: auth(token) });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'not_found');
});