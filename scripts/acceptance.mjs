/**
 * Owner-server pre-acceptance checks.
 *
 * Runs the deployment checks that can be automated against a *running* server,
 * and reports the ones that cannot honestly be automated as N/A with the reason
 * — never as a pass. The output is written to be pasted into the release record
 * (`docs/ops/RELEASE-RECORD.md`).
 *
 * Usage:  node scripts/acceptance.mjs [baseUrl]
 *         npm run acceptance
 *
 * Exit code is non-zero if any automated check FAILs.
 */

const BASE = (process.argv[2] || process.env.SITMAP_BASE_URL || 'http://localhost:8081/api/v1').replace(/\/$/, '');
const ORIGIN = BASE.replace(/\/api\/v1$/, '');
const PASSWORD = process.env.SITMAP_DEV_PASSWORD || 'dev-password';

const results = [];
let failed = 0;

function record(status, name, detail) {
  results.push({ status, name, detail });
  if (status === 'FAIL') failed += 1;
  const tag = { PASS: 'PASS', FAIL: 'FAIL', INFO: 'INFO', NA: 'N/A ' }[status];
  console.log(`  ${tag}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
  try {
    const detail = await fn();
    record('PASS', name, detail);
  } catch (err) {
    record('FAIL', name, err instanceof Error ? err.message : String(err));
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function req(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let parsed;
  const text = await res.text();
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = text;
  }
  return { status: res.status, headers: res.headers, body: parsed };
}

async function login(username) {
  const { status, body } = await req('/auth/session', { method: 'POST', body: { username, password: PASSWORD } });
  assert(status === 200 && body && body.token, `login ${username} failed (${status})`);
  return body.token;
}

const VALID_STATES = new Set(['configured', 'not_configured', 'in_memory', 'unavailable']);

console.log(`\nSitMap owner-server acceptance — ${BASE}\n`);

console.log('Reachability');
await check('server responds on /health with a derived status', async () => {
  const { status, body } = await req('/health');
  assert([200, 503].includes(status), `health returned ${status}`);
  assert(['ok', 'degraded'].includes(body.status), `health status is ${body.status}`);
  const anyUnavailable = body.dependencies.some((d) => d.status === 'unavailable');
  assert(body.status === (anyUnavailable ? 'degraded' : 'ok'), 'health status is not derived from dependency states');
  assert(status === (anyUnavailable ? 503 : 200), 'health HTTP status contradicts its body');
  return `status=${body.status}, deps=${body.dependencies.length}${anyUnavailable ? ' (degraded: a required dependency is unavailable)' : ''}`;
});
await check('dashboard SPA is served', async () => {
  const res = await fetch(`${ORIGIN}/`);
  assert(res.status === 200, `GET / returned ${res.status}`);
  const type = res.headers.get('content-type') || '';
  assert(/text\/html/.test(type), `content-type is ${type}`);
  const html = await res.text();
  assert(/<main id="main"/.test(html), 'shell is missing its main region');
  return 'GET / -> 200 text/html';
});

console.log('\nIdentity & typed denials');
const operator = await login('usr_operator_dev');
const reviewer = await login('usr_reviewer_dev');
const viewer = await login('usr_viewer_dev');
const admin = await login('usr_admin_dev');
record('PASS', 'all four development principals authenticate (operator, reviewer, viewer, administrator)');

await check('the administrator reads the access surface; the operator is denied it', async () => {
  const allowed = await req('/access/principals', { token: admin });
  assert(allowed.status === 200, `admin principals expected 200, got ${allowed.status}`);
  assert(Array.isArray(allowed.body) && allowed.body.length >= 4, 'expected at least four principals');
  assert(
    allowed.body.every((p) => p.password === undefined && p.access === undefined),
    'a principal view must never carry credential material',
  );
  const denied = await req('/access/principals', { token: operator });
  assert(denied.status === 403, `operator principals expected 403, got ${denied.status}`);
  assert(denied.body && denied.body.code === 'permission_denied', `code is ${denied.body && denied.body.code}`);
  return `admin -> 200 (${allowed.body.length} principals), operator -> 403 permission_denied`;
});

await check('a privileged change is recorded on the audit trail as metadata only', async () => {
  const change = await req('/settings/display', {
    method: 'PUT',
    token: admin,
    body: { values: { base_direction: 'rtl' } },
  });
  assert(change.status === 200, `settings update expected 200, got ${change.status}`);
  const trail = await req('/audit?action=settings.update', { token: admin });
  assert(trail.status === 200, `audit read expected 200, got ${trail.status}`);
  const entry = trail.body.find((e) => e.actor === 'usr_admin_dev');
  assert(entry, 'the settings change is not on the trail');
  assert(entry.outcome === 'success', `outcome is ${entry.outcome}`);
  assert(entry.prompt === undefined && entry.output === undefined, 'the trail must not record prompt or output content');
  // Restore the default so the check is repeatable.
  await req('/settings/display', { method: 'PUT', token: admin, body: { values: { base_direction: 'ltr' } } });
  return `entry ${entry.action} by ${entry.actor}, no prompt/output recorded`;
});

await check('unauthenticated request is refused', async () => {
  const { status } = await req('/server/capabilities');
  assert(status === 401, `expected 401, got ${status}`);
  return 'no session -> 401';
});
await check('a disallowed action is a typed 403 (no oracle)', async () => {
  const { status, body } = await req('/server/capabilities', { token: viewer });
  assert(status === 403, `viewer capabilities expected 403, got ${status}`);
  assert(body && body.code === 'permission_denied', `code is ${body && body.code}`);
  return 'viewer -> 403 permission_denied';
});

console.log('\nCapability truthfulness');
let caps;
await check('capability report is a valid self-description', async () => {
  const { status, body } = await req('/server/capabilities', { token: operator });
  assert(status === 200, `expected 200, got ${status}`);
  assert(Array.isArray(body.capabilities) && body.capabilities.length > 0, 'no capabilities reported');
  for (const c of body.capabilities) {
    assert(VALID_STATES.has(c.state), `${c.key} has unknown state "${c.state}"`);
    assert(typeof c.external === 'boolean', `${c.key} missing external flag`);
    assert(c.state === 'configured' || c.external === false, `${c.key} claims external but is ${c.state}`);
  }
  caps = body;
  const configured = body.capabilities.filter((c) => c.state === 'configured').length;
  return `${body.capabilities.length} entries, states valid, ${configured} configured`;
});
record('INFO', 'capability states on this host',
  caps ? caps.capabilities.map((c) => `${c.key}=${c.state}`).join(', ') : '(unavailable)');

console.log('\nFail-closed external services (no silent substitute)');
await check('machine translation is refused when unconfigured', async () => {
  const reports = await req('/reports?limit=1', { token: operator });
  const id = reports.body && reports.body.items && reports.body.items[0] && reports.body.items[0].id;
  assert(id, 'no report available — run `npm run seed` first');
  const { status, body } = await req(`/reports/${id}/translations/machine`, {
    method: 'POST', token: operator, body: { language: 'ar' },
  });
  assert(status === 503, `expected 503, got ${status}`);
  assert(body && body.code === 'not_configured', `code is ${body && body.code}`);
  return 'POST machine translation -> 503 not_configured';
});

console.log('\nBilingual contract');
await check('en and ar catalogs are present and key-complete', async () => {
  const en = await req('/i18n/en', { token: operator });
  const ar = await req('/i18n/ar', { token: operator });
  assert(en.status === 200 && ar.status === 200, 'catalog fetch failed');
  assert(ar.body.base_direction === 'rtl', `ar direction is ${ar.body.base_direction}`);
  const enKeys = Object.keys(en.body.messages).sort();
  const arKeys = Object.keys(ar.body.messages).sort();
  const missing = enKeys.filter((k) => !ar.body.messages[k]);
  assert(missing.length === 0, `ar is missing ${missing.length} key(s): ${missing.slice(0, 3).join(', ')}`);
  return `${enKeys.length} keys, ar base_direction=rtl`;
});
await check('presentation resources publish the asset origins', async () => {
  const { status, body } = await req('/presentation/resources', { token: operator });
  assert(status === 200, `expected 200, got ${status}`);
  assert(Array.isArray(body.locales) && body.locales.includes('en') && body.locales.includes('ar'), 'locales incomplete');
  return `locales=${body.locales.join(',')}, tiles=${body.map_tiles_url ? 'configured' : 'unset'}, fonts=${body.fonts_url ? 'configured' : 'unset'}`;
});

console.log('\nContract liveness');
await check('the report register answers', async () => {
  const { status, body } = await req('/reports?limit=5', { token: operator });
  assert(status === 200, `expected 200, got ${status}`);
  assert(Array.isArray(body.items), 'reports list shape changed');
  return `${body.items.length} report(s) in operator scope`;
});
await check('the reviewer can read but not ingest', async () => {
  const read = await req('/reports?limit=1', { token: reviewer });
  assert(read.status === 200, `reviewer read returned ${read.status}`);
  const ingest = await req('/reports', { method: 'POST', token: reviewer, body: {} });
  assert(ingest.status === 403, `reviewer ingest expected 403, got ${ingest.status}`);
  return 'reviewer read 200, ingest 403';
});

console.log('\nDeployment durability (owner-run, not automatable here)');
record('NA', 'clean install on owner server',
  'run against a fresh host from the release artefacts (Dockerfile / systemd), not this dev process');
record('NA', 'works with external internet disabled',
  'owner-run: needs an egress change on the real host, then repeat these checks there; a full pass also needs the local services to prove they answer (ADR-04)');
record('NA', 'backup / restore drill',
  'N/A — in-memory stores pending the Gate G1 data-store decision (ADR-08); becomes automatable when a durable store is wired');
record('NA', 'rollback preserving newer data',
  'N/A — same dependency on ADR-08; the designed procedure restores code/config, not the database');

const passed = results.filter((r) => r.status === 'PASS').length;
const na = results.filter((r) => r.status === 'NA').length;
console.log(`\n${'-'.repeat(64)}`);
console.log(`Automated checks: ${passed} passed, ${failed} failed. Manual/owner items: ${na} N/A (see above).`);
console.log(`Verdict: ${failed === 0 ? 'PRE-ACCEPTANCE CHECKS PASS' : 'FAILED — do not record a release'}`);
console.log(`${'-'.repeat(64)}\n`);

process.exit(failed === 0 ? 0 : 1);
