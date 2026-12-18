import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../http/server.ts';
import { AI_ROLE_ENV } from '../adapters/external.ts';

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

const caps = (token: string) =>
  fetch(`${base}/server/capabilities`, { headers: { Authorization: `Bearer ${token}` } });

test('capabilities report every service as an explicit state, never implied', async () => {
  const token = await login('usr_operator_dev');
  const res = await caps(token);
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.ok(body.server.api_version);
  assert.ok(body.server.node_version);
  assert.equal(typeof body.server.uptime_seconds, 'number');

  const keys = body.capabilities.map((c: { key: string }) => c.key).sort();
  for (const key of [
    'ai_gateway',
    'ai_fast_model',
    'ai_reasoning_model',
    'ai_vision_model',
    'datastore',
    'embedding',
    'fonts',
    'identity',
    'map_tiles',
    'ocr',
    'translation',
  ]) {
    assert.ok(keys.includes(key), `capability ${key} must be reported`);
  }
  for (const cap of body.capabilities) {
    assert.ok(['configured', 'not_configured', 'in_memory'].includes(cap.state));
    assert.equal(typeof cap.external, 'boolean');
    assert.ok(cap.detail.length > 0, 'every capability explains its state');
  }
});

test('with no role destinations configured, the gateway and each role fail closed', async () => {
  const token = await login('usr_operator_dev');
  const body = await (await caps(token)).json();
  const byKey = Object.fromEntries(body.capabilities.map((c: { key: string }) => [c.key, c]));
  assert.equal(byKey.ai_gateway.state, 'not_configured');
  assert.equal(byKey.ai_fast_model.state, 'not_configured');
  assert.equal(byKey.ai_reasoning_model.state, 'not_configured');
  assert.equal(byKey.ai_vision_model.state, 'not_configured');
  assert.equal(byKey.embedding.state, 'not_configured');
  assert.equal(byKey.ocr.state, 'not_configured');
  assert.equal(byKey.translation.state, 'not_configured');
});

test('a partially configured role is reported without implying the others are ready', async () => {
  const token = await login('usr_operator_dev');
  const names = Object.values(AI_ROLE_ENV).flatMap(({ url, key, model }) => [url, key, model]);
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  process.env.SITMAP_AI_FAST_BASE_URL = 'http://127.0.0.1:11434/v1';
  process.env.SITMAP_AI_FAST_MODEL = 'fast-model';
  try {
    const body = await (await caps(token)).json();
    const byKey = Object.fromEntries(body.capabilities.map((c: { key: string }) => [c.key, c]));
    assert.equal(byKey.ai_gateway.state, 'not_configured');
    assert.equal(byKey.ai_fast_model.state, 'configured');
    assert.equal(byKey.ai_reasoning_model.state, 'not_configured');
    assert.equal(byKey.ai_vision_model.state, 'not_configured');
  } finally {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('a viewer may not read capabilities (settings.read is required)', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await caps(viewer);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

// ---- i18n / presentation -----------------------------------------------------

test('the English and Arabic message catalogs are served and differ', async () => {
  const token = await login('usr_operator_dev');
  const en = await (await fetch(`${base}/i18n/en`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const ar = await (await fetch(`${base}/i18n/ar`, { headers: { Authorization: `Bearer ${token}` } })).json();

  assert.equal(en.locale, 'en');
  assert.equal(en.base_direction, 'ltr');
  assert.equal(ar.locale, 'ar');
  assert.equal(ar.base_direction, 'rtl');
  assert.notEqual(en.messages['nav.reports'], ar.messages['nav.reports']);
  // The same keys exist in both, so the UI never falls back mid-screen.
  assert.deepEqual(Object.keys(en.messages).sort(), Object.keys(ar.messages).sort());
});

test('an unknown locale is a 404 that names the available ones', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/i18n/fr`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 404);
  const problem = await res.json();
  assert.equal(problem.code, 'not_found');
  assert.match(problem.detail, /en, ar/);
});

test('presentation resources publish null origins when nothing is configured', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/presentation/resources`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.map_tiles_url, null);
  assert.equal(body.fonts_url, null);
  assert.deepEqual(body.locales.sort(), ['ar', 'en']);
});

test('presentation resources reflect a configured asset origin', async () => {
  const token = await login('usr_operator_dev');
  const previous = process.env.SITMAP_MAP_TILES_URL;
  process.env.SITMAP_MAP_TILES_URL = 'http://owner.example/tiles/';
  try {
    const body = await (
      await fetch(`${base}/presentation/resources`, { headers: { Authorization: `Bearer ${token}` } })
    ).json();
    // Trailing slashes are normalised away.
    assert.equal(body.map_tiles_url, 'http://owner.example/tiles');
  } finally {
    if (previous === undefined) delete process.env.SITMAP_MAP_TILES_URL;
    else process.env.SITMAP_MAP_TILES_URL = previous;
  }
});

test('i18n and presentation are readable by any authenticated principal', async () => {
  const viewer = await login('usr_viewer_dev');
  assert.equal((await fetch(`${base}/i18n/ar`, { headers: { Authorization: `Bearer ${viewer}` } })).status, 200);
});

test('an unauthenticated capabilities request is refused', async () => {
  const res = await fetch(`${base}/server/capabilities`);
  assert.equal(res.status, 401);
});

// ---- Dashboard SPA (static serving) ------------------------------------------

const root = () => base.replace(/\/api\/v1$/, '');

test('the dashboard shell is served unauthenticated at the root', async () => {
  const res = await fetch(`${root()}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const body = await res.text();
  assert.match(body, /<title>SitMap<\/title>/);
  // The shell loads the app and its stylesheet from the same origin.
  assert.match(body, /\/web\/app\.js/);
});

test('the app script and stylesheet are served with correct types', async () => {
  const js = await fetch(`${root()}/web/app.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);

  const css = await fetch(`${root()}/web/styles.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
});

test('the pinned local Leaflet bundle is served', async () => {
  const leafletJs = await fetch(`${root()}/web/vendor/leaflet/leaflet.js`);
  assert.equal(leafletJs.status, 200);
  assert.match(leafletJs.headers.get('content-type'), /javascript/);

  const leafletCss = await fetch(`${root()}/web/vendor/leaflet/leaflet.css`);
  assert.equal(leafletCss.status, 200);
  assert.match(leafletCss.headers.get('content-type'), /text\/css/);
});

test('a path traversal attempt cannot read a file outside the web root', async () => {
  // dot-segments are normalised by fetch before the request; use encoded ones.
  const res = await fetch(`${root()}/web/%2e%2e%2fsrc%2fserver%2fmain.ts`);
  // It is never served: the request falls through (401) or 404s. Either way the
  // source is not disclosed.
  assert.notEqual(res.status, 200);
  const body = await res.text();
  assert.doesNotMatch(body, /createServer/);
});

test('the traversal guard refuses an escaping path directly', async () => {
  // Unit-level: the guard itself, independent of HTTP normalisation.
  const { serveStatic } = await import('../http/static.ts');
  const captured = { status: 0, ended: false };
  const res = {
    writeHead(status: number) { captured.status = status; },
    end() { captured.ended = true; },
  };
  const webRoot = new URL('../../../web', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

  const escape = await serveStatic(webRoot, '../src/server/main.ts', res as never);
  assert.equal(escape.handled, false, 'a path escaping the web root is not handled');
  assert.equal(captured.ended, false, 'nothing is written for a refused path');

  const real = await serveStatic(webRoot, 'index.html', res as never);
  assert.equal(real.handled, true, 'a file inside the web root is served');
  assert.equal(captured.status, 200);
});

test('a missing static file is never served', async () => {
  const res = await fetch(`${root()}/web/does-not-exist.js`);
  // It falls through to the API/auth boundary, so it is not a 200 and the body
  // is not the file the caller hoped for.
  assert.notEqual(res.status, 200);
});

test('the en and ar catalogs share every key the dashboard uses', async () => {
  const token = await login('usr_operator_dev');
  const en = await (await fetch(`${base}/i18n/en`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const ar = await (await fetch(`${base}/i18n/ar`, { headers: { Authorization: `Bearer ${token}` } })).json();

  const localizedKeys = Object.keys(en.messages).filter((key) =>
    key.startsWith('ui.') || key.startsWith('dashboard.') || key.startsWith('rfi.'));
  assert.ok(localizedKeys.length >= 20, 'the dashboard contributes localized UI and RFI keys');
  for (const key of localizedKeys) {
    assert.ok(ar.messages[key], `missing Arabic for ${key}`);
    assert.notEqual(ar.messages[key], key, `${key} must be translated, not echoed`);
  }
});
