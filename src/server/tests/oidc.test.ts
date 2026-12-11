import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer, type AddressInfo } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createApp } from '../http/server.ts';
import { accessStore } from '../store/accessStore.ts';

test('OIDC PKCE exchange verifies signed tokens and maps only SitMap client roles', async () => {
  const keys = [
    'NODE_ENV',
    'SITMAP_IDENTITY_MODE',
    'SITMAP_OIDC_ISSUER',
    'SITMAP_OIDC_JWKS_URL',
    'SITMAP_OIDC_AUDIENCE',
    'SITMAP_OIDC_CLIENT_ID',
    'SITMAP_OIDC_AUTHORIZATION_ENDPOINT',
    'SITMAP_OIDC_TOKEN_ENDPOINT',
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = 'oidc-test-key';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  let assignedRole = 'operator';

  const issuerServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/realms/sitmap/protocol/openid-connect/certs') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/realms/sitmap/protocol/openid-connect/token') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      if (form.get('code') !== 'valid-code' || form.get('code_verifier') !== 'valid-verifier') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }

      const issuer = `http://127.0.0.1:${(issuerServer.address() as AddressInfo).port}/realms/sitmap`;
      const accessToken = await new SignJWT({
        preferred_username: 'oidc-operator',
        name: 'OIDC Operator',
        sitmap_roles: ['administrator'],
        resource_access: {
          'sitmap-dashboard': { roles: [assignedRole] },
          'unrelated-client': { roles: ['administrator'] },
        },
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'oidc-test-key' })
        .setIssuer(issuer)
        .setAudience('sitmap-api')
        .setSubject('oidc-subject-1')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: accessToken }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  process.env.NODE_ENV = 'test';
  process.env.SITMAP_IDENTITY_MODE = 'oidc';
  delete process.env.SITMAP_OIDC_AUTHORIZATION_ENDPOINT;
  delete process.env.SITMAP_OIDC_TOKEN_ENDPOINT;

  await new Promise<void>((resolve) => issuerServer.listen(0, '127.0.0.1', resolve));
  const issuer = `http://127.0.0.1:${(issuerServer.address() as AddressInfo).port}/realms/sitmap`;
  process.env.SITMAP_OIDC_ISSUER = issuer;
  process.env.SITMAP_OIDC_JWKS_URL = `${issuer}/protocol/openid-connect/certs`;
  process.env.SITMAP_OIDC_AUDIENCE = 'sitmap-api';
  process.env.SITMAP_OIDC_CLIENT_ID = 'sitmap-dashboard';

  const apiServer = createApp();
  await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
  const apiAddress = apiServer.address() as AddressInfo;
  const base = `http://127.0.0.1:${apiAddress.port}/api/v1`;

  try {
    const configResponse = await fetch(`${base}/auth/oidc/config`);
    const config = await configResponse.json();
    assert.equal(config.enabled, true);
    assert.equal(config.issuer, issuer);

    const exchange = () => fetch(`${base}/auth/oidc/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'valid-code',
        redirect_uri: 'https://sitmap.local/login?oidc_callback=1',
        code_verifier: 'valid-verifier',
      }),
    });

    const first = await exchange();
    assert.equal(first.status, 200);
    const firstSession = await first.json();
    assert.deepEqual(firstSession.user.roles, ['operator']);
    assert.equal(firstSession.access.clearance, 'PUBLIC');
    assert.ok(Date.parse(firstSession.expires_at) - Date.now() <= 5 * 60_000);

    assignedRole = 'viewer';
    const second = await exchange();
    assert.equal(second.status, 200);
    const secondSession = await second.json();
    assert.equal(secondSession.user.id, firstSession.user.id);
    assert.deepEqual(secondSession.user.roles, ['viewer']);
    assert.deepEqual(secondSession.access.allowed_layers, firstSession.access.allowed_layers);

    const current = await fetch(`${base}/auth/session/me`, {
      headers: { Authorization: `Bearer ${firstSession.token}` },
    });
    assert.equal(current.status, 200);
    assert.deepEqual((await current.json()).user.roles, ['viewer']);

    accessStore.updatePrincipal(firstSession.user.id, { roles: ['viewer'], access: { permissions: [] } });
    assignedRole = 'administrator';
    const exchangedAfterRestriction = await exchange();
    assert.equal(exchangedAfterRestriction.status, 200);
    const restricted = await exchangedAfterRestriction.json();
    assert.deepEqual(restricted.user.roles, ['viewer']);
    assert.deepEqual(restricted.access.permissions, []);

    const localLogin = await fetch(`${base}/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'usr_admin_dev', password: 'dev-password' }),
    });
    assert.equal(localLogin.status, 401);

    const localRegistration = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'oidc_local',
        display_name: 'Local User',
        password: 'never-accepted-password',
      }),
    });
    assert.equal(localRegistration.status, 409);
  } finally {
    await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    await new Promise<void>((resolve) => issuerServer.close(() => resolve()));
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
