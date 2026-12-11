import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../http/server.ts';
import { accessStore } from '../store/accessStore.ts';
import { validateIdentityConfiguration } from '../contexts/auth.ts';

let base: string;
let server: ReturnType<typeof createApp>;

before(async () => {
  const previous = process.env.SITMAP_TRUSTED_PROXY_IP;
  process.env.SITMAP_TRUSTED_PROXY_IP = '127.0.0.1';
  server = createApp();
  if (previous === undefined) delete process.env.SITMAP_TRUSTED_PROXY_IP;
  else process.env.SITMAP_TRUSTED_PROXY_IP = previous;
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api/v1`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test('dedicated sign-in and registration pages are served', async () => {
  const login = await fetch(`${base.replace('/api/v1', '')}/login`);
  const registration = await fetch(`${base.replace('/api/v1', '')}/register`);
  assert.equal(login.status, 200);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  assert.match(login.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.match(await login.text(), /id="login-form"/);
  assert.equal(registration.status, 200);
  assert.match(await registration.text(), /id="register-form"/);
});

test('OIDC configuration is disclosed honestly in development mode', async () => {
  const response = await fetch(`${base}/auth/oidc/config`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.mode, 'development');
  assert.equal(body.enabled, false);
  assert.equal(body.issuer, null);
});

test('OIDC session exchange requires the production identity configuration', async () => {
  const response = await fetch(`${base}/auth/oidc/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: 'eyJhbGciOiJSUzI1NiJ9.test.signature' }),
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'unauthenticated');
});

test('production defaults to OIDC and cannot authenticate development principals', async () => {
  const keys = [
    'NODE_ENV',
    'SITMAP_IDENTITY_MODE',
    'SITMAP_OIDC_ISSUER',
    'SITMAP_OIDC_JWKS_URL',
    'SITMAP_OIDC_AUDIENCE',
    'SITMAP_OIDC_CLIENT_ID',
    'SITMAP_OIDC_AUTHORIZATION_ENDPOINT',
    'SITMAP_OIDC_TOKEN_ENDPOINT',
    'SITMAP_REQUIRE_HTTPS',
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  process.env.NODE_ENV = 'production';
  for (const key of keys.slice(1)) delete process.env[key];

  try {
    assert.throws(validateIdentityConfiguration, /valid OIDC issuer, audience, and client configuration/);
    process.env.SITMAP_OIDC_ISSUER = 'http://127.0.0.1/realms/sitmap';
    process.env.SITMAP_OIDC_AUDIENCE = 'sitmap-api';
    process.env.SITMAP_OIDC_CLIENT_ID = 'sitmap-dashboard';
    assert.throws(validateIdentityConfiguration, /valid OIDC issuer, audience, and client configuration/);

    const config = await fetch(`${base}/auth/oidc/config`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    const body = await config.json();
    assert.equal(body.mode, 'oidc');
    assert.equal(body.enabled, false);

    const login = await fetch(`${base}/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-proto': 'https' },
      body: JSON.stringify({ username: 'usr_admin_dev', password: 'dev-password' }),
    });
    assert.equal(login.status, 401);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('HTTPS enforcement rejects untrusted or missing forwarded-proto headers', async () => {
  const previous = process.env.SITMAP_REQUIRE_HTTPS;
  process.env.SITMAP_REQUIRE_HTTPS = 'true';
  try {
    const rejected = await fetch(`${base}/auth/oidc/config`);
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).title, 'HTTPS required');

    const accepted = await fetch(`${base}/auth/oidc/config`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(accepted.status, 200);

    const untrustedPeer = await fetch(`${base.replace('127.0.0.1', '[::1]')}/auth/oidc/config`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(untrustedPeer.status, 400);

    const chainedHeader = await fetch(`${base}/auth/oidc/config`, {
      headers: { 'x-forwarded-proto': 'https,http' },
    });
    assert.equal(chainedHeader.status, 400);
  } finally {
    if (previous === undefined) delete process.env.SITMAP_REQUIRE_HTTPS;
    else process.env.SITMAP_REQUIRE_HTTPS = previous;
  }
});

test('oversized authentication JSON is rejected for fixed-length and streamed bodies', async () => {
  const body = JSON.stringify({ padding: 'a'.repeat(64 * 1024) });
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
  for (const requestBody of [body, stream]) {
    const response = await fetch(`${base}/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
      duplex: 'half',
    } as RequestInit);
    assert.equal(response.status, 413);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).code, 'payload_too_large');
  }
});

test('authentication writes share a per-client limit and send Retry-After', async () => {
  const proxyHeaders = (address: string) => ({
    'X-Forwarded-For': address,
    'Content-Type': 'application/json',
  });
  const headers = proxyHeaders('192.0.2.10');
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`${base}/auth/session`, { method: 'POST', headers, body: '{}' });
    assert.equal(response.status, 422);
    await response.arrayBuffer();
  }
  const limited = await fetch(`${base}/auth/register`, { method: 'POST', headers, body: '{}' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await limited.json()).code, 'rate_limited');

  const differentClient = await fetch(`${base}/auth/session`, {
    method: 'POST', headers: proxyHeaders('192.0.2.11'), body: '{}',
  });
  assert.equal(differentClient.status, 422);
});

test('registration creates a hashed-password viewer account that can sign in', async () => {
  const password = 'SitMap-test-pass-2026';
  const registered = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'New_Viewer_2026',
      display_name: 'New Viewer',
      password,
    }),
  });
  assert.equal(registered.status, 201);
  assert.ok(registered.headers.get('x-audit-id'));
  assert.ok(registered.headers.get('location')?.endsWith('/usr_new_viewer_2026'));
  const account = await registered.json();
  assert.equal(account.id, 'usr_new_viewer_2026');
  assert.deepEqual(account.roles, ['viewer']);
  assert.equal(account.clearance, 'PUBLIC');
  assert.equal(account.password, undefined);
  assert.equal(account.password_hash, undefined);
  const stored = accessStore.get(account.id);
  assert.ok(stored?.password_hash);
  assert.notEqual(stored?.password_hash, password);

  const login = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'new_viewer_2026', password }),
  });
  assert.equal(login.status, 200);
  const session = await login.json();
  assert.deepEqual(session.user.roles, ['viewer']);
  assert.equal(session.access.clearance, 'PUBLIC');

  const invalidPassword = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'new_viewer_2026', password: 'wrong-password' }),
  });
  assert.equal(invalidPassword.status, 401);

  const adminLogin = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'usr_admin_dev', password: 'dev-password' }),
  });
  const admin = await adminLogin.json();
  const userList = await fetch(`${base}/access/principals`, {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  assert.equal(userList.status, 200);
  assert.ok((await userList.json()).some((principal: { id: string }) => principal.id === account.id));

  const rolesResponse = await fetch(`${base}/access/roles`, {
    headers: { Authorization: `Bearer ${admin.token}` },
  });
  const roles = await rolesResponse.json();
  const analyst = roles.find((role: { name: string }) => role.name === 'analyst');
  const update = await fetch(`${base}/access/principals/${account.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${admin.token}`,
    },
    body: JSON.stringify({ roles: ['analyst'], permissions: analyst.permissions, clearance: 'INTERNAL' }),
  });
  assert.equal(update.status, 200);
  const changed = await update.json();
  assert.deepEqual(changed.roles, ['analyst']);
  assert.equal(changed.clearance, 'INTERNAL');
  assert.ok(changed.permissions.includes('assessment.write'));

  const deactivate = await fetch(`${base}/access/principals/${account.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${admin.token}`,
    },
    body: JSON.stringify({ active: false }),
  });
  assert.equal(deactivate.status, 200);
  const deactivatedLogin = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'new_viewer_2026', password }),
  });
  assert.equal(deactivatedLogin.status, 401);

  const duplicate = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'new_viewer_2026', display_name: 'Duplicate User', password }),
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).code, 'conflict');
});

test('registration rejects invalid usernames, short passwords, and missing fields', async () => {
  const response = await fetch(`${base}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'bad-name', display_name: 'A', password: 'short' }),
  });
  assert.equal(response.status, 422);
  const problem = await response.json();
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'username'));
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'display_name'));
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'password'));
});

test('sign-out revokes the presented session and can be repeated', async () => {
  const login = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'usr_viewer_dev', password: 'dev-password' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const headers = { Authorization: `Bearer ${token}` };
  assert.equal((await fetch(`${base}/auth/session/me`, { headers })).status, 200);
  assert.equal((await fetch(`${base}/auth/session`, { method: 'DELETE', headers })).status, 204);
  assert.equal((await fetch(`${base}/auth/session/me`, { headers })).status, 401);
  assert.equal((await fetch(`${base}/auth/session`, { method: 'DELETE', headers })).status, 204);
});
