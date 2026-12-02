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

const getCatalog = (token: string) =>
  fetch(`${base}/symbols/catalog`, { headers: { Authorization: `Bearer ${token}` } });

const setDecision = (token: string, edition: string | null, ratifiedOn = '2026-12-01') =>
  fetch(`${base}/symbols/app6-edition`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(edition === null
      ? { edition: null }
      : {
        edition,
        profile: 'Coalition training profile',
        ratified_by: 'Product Owner and Sponsor',
        ratified_on: ratifiedOn,
        modifier_set: ['reinforced', 'reduced'],
      }),
  });

const validateSidc = (token: string, sidc: string) =>
  fetch(`${base}/symbols/validate-sidc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sidc }),
  });

const validateCatalog = (
  token: string,
  entries: unknown,
  metadata: Record<string, unknown> = {
    source: 'Owner-cleared APP-6 catalog',
    version: '2026.1',
    provenance: 'Approved catalog package SHA-256: test-fixture',
  },
) =>
  fetch(`${base}/symbols/catalog/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...metadata, entries }),
  });

const encode = (token: string, body: Record<string, unknown>) =>
  fetch(`${base}/symbols/encode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

const SAMPLE_SIDC = '10031000161211000000';
const ENCODED_HOSTILE_PLANNED = '1603100012AB001211';
const VALID_CATALOG_ENTRY = { id: 'sample-unit', sidc: SAMPLE_SIDC };

test('the catalog starts closed and offers basic presets', async () => {
  const token = await login('usr_operator_dev');
  const catalog = await (await getCatalog(token)).json();

  assert.equal(catalog.app6_decided, false);
  assert.equal(catalog.app6_catalog_validated, false);
  assert.equal(catalog.app6_available, false);
  assert.equal(catalog.app6_edition, null);
  assert.equal(catalog.catalog, null);
  assert.ok(catalog.presets.length > 0);
});

test('every preset is explicitly not APP-6 certified and carries no SIDC', async () => {
  const token = await login('usr_operator_dev');
  const catalog = await (await getCatalog(token)).json();
  for (const preset of catalog.presets) {
    assert.equal(preset.app6_certified, false, 'a preset is never certified');
  }
  assert.ok(catalog.limitations.join(' ').includes('not constitute APP-6 certification'));
});

test('a valid catalog cannot open the gate before decision ratification', async () => {
  const admin = await login('usr_admin_dev');
  const result = await (await validateCatalog(admin, [VALID_CATALOG_ENTRY])).json();

  assert.equal(result.candidate_valid, false);
  assert.equal(result.catalog_validated, false);
  assert.equal(result.app6_available, false);
  assert.match(result.entries[0].reason, /must be ratified/i);
});

test('ratification alone does not open the gate; a validated catalog does', async () => {
  const admin = await login('usr_admin_dev');
  const decisionResponse = await setDecision(admin, 'APP-6 D');
  assert.equal(decisionResponse.status, 200);
  assert.ok(decisionResponse.headers.get('X-Audit-Id'));
  const decision = await decisionResponse.json();
  assert.equal(decision.app6_decided, true);
  assert.equal(decision.app6_available, false);
  assert.equal(decision.app6_edition, 'APP-6 D');
  assert.equal(decision.app6_profile, 'Coalition training profile');
  assert.equal(decision.app6_ratified_by, 'Product Owner and Sponsor');
  assert.deepEqual(decision.app6_modifier_set, ['reinforced', 'reduced']);

  const validationResponse = await validateCatalog(admin, [VALID_CATALOG_ENTRY]);
  assert.equal(validationResponse.status, 200);
  assert.ok(validationResponse.headers.get('X-Audit-Id'));
  const validation = await validationResponse.json();
  assert.equal(validation.candidate_valid, true);
  assert.equal(validation.catalog_validated, true);
  assert.equal(validation.app6_available, true);

  const catalog = await (await getCatalog(admin)).json();
  assert.equal(catalog.app6_available, true);
  assert.equal(catalog.catalog.source, 'Owner-cleared APP-6 catalog');
  assert.equal(catalog.catalog.version, '2026.1');
  assert.equal(catalog.catalog.entries.length, 1);

  const decoded = await (await validateSidc(admin, SAMPLE_SIDC)).json();
  assert.equal(decoded.valid, true);
  assert.ok(decoded.decoded);

  await setDecision(admin, null);
});

test('SIDCs outside the validated catalog do not decode', async () => {
  const admin = await login('usr_admin_dev');
  await setDecision(admin, 'APP-6 D');
  await validateCatalog(admin, [VALID_CATALOG_ENTRY]);

  try {
    const result = await (await validateSidc(admin, '10031000161211000001')).json();
    assert.equal(result.valid, false);
    assert.match(result.reason, /not present in the validated catalog/i);
  } finally {
    await setDecision(admin, null);
  }
});

test('changing or withdrawing a decision invalidates the previously validated catalog', async () => {
  const admin = await login('usr_admin_dev');
  await setDecision(admin, 'APP-6 D');
  await validateCatalog(admin, [VALID_CATALOG_ENTRY]);

  const changed = await setDecision(admin, 'APP-6 E');
  const changedCatalog = await changed.json();
  assert.equal(changedCatalog.app6_decided, true);
  assert.equal(changedCatalog.app6_catalog_validated, false);
  assert.equal(changedCatalog.app6_available, false);
  assert.equal(changedCatalog.catalog, null);

  await setDecision(admin, null);
  const closed = await (await getCatalog(admin)).json();
  assert.equal(closed.app6_decided, false);
  assert.equal(closed.app6_catalog_validated, false);
  assert.equal(closed.app6_available, false);
});

test('a non-administrator cannot ratify an edition or activate a catalog', async () => {
  const operator = await login('usr_operator_dev');
  assert.equal((await setDecision(operator, 'APP-6 D')).status, 403);
  assert.equal((await validateCatalog(operator, [VALID_CATALOG_ENTRY])).status, 403);
});

test('an invalid decision is rejected with all missing ratification fields named', async () => {
  const admin = await login('usr_admin_dev');
  const res = await fetch(`${base}/symbols/app6-edition`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
    body: JSON.stringify({ edition: 'APP-6 D' }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'profile'));
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'ratified_by'));
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'ratified_on'));
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'modifier_set'));
});

test('a ratification date must be a real calendar date', async () => {
  const admin = await login('usr_admin_dev');
  const res = await setDecision(admin, 'APP-6 D', '2026-02-31');
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((error: { field: string }) => error.field === 'ratified_on'));
});

test('malformed SIDCs and duplicate catalog ids or SIDCs invalidate a candidate', async () => {
  const admin = await login('usr_admin_dev');
  await setDecision(admin, 'APP-6 D');
  try {
    const result = await (await validateCatalog(admin, [
      { id: 'duplicate', sidc: SAMPLE_SIDC },
      { id: 'duplicate', sidc: SAMPLE_SIDC },
      { id: 'bad-shape', sidc: 'nope' },
    ])).json();
    assert.equal(result.candidate_valid, false);
    assert.equal(result.catalog_validated, false);
    assert.equal(result.app6_available, false);
    assert.equal(result.invalid_count, 3);
    assert.match(result.entries[0].reason, /ids must be unique/i);
    assert.match(result.entries[0].reason, /SIDCs must be unique/i);
    assert.match(result.entries[2].reason, /15 alphanumeric characters/i);
  } finally {
    await setDecision(admin, null);
  }
});

test('catalog validation requires provenance and a non-empty entries array', async () => {
  const admin = await login('usr_admin_dev');
  for (const entries of [[], undefined]) {
    const res = await fetch(`${base}/symbols/catalog/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
      body: JSON.stringify({
        source: 'catalog',
        version: '1',
        provenance: 'owner-supplied',
        ...(entries === undefined ? {} : { entries }),
      }),
    });
    assert.equal(res.status, 422);
  }
});

test('encoding is refused until both decision and catalog are available', async () => {
  const admin = await login('usr_admin_dev');
  const res = await encode(admin, { affiliation: 'friend', function_id: '1211' });
  assert.equal(res.status, 422);
  assert.match((await res.json()).errors[0].message, /ratified.*validated catalog/i);
});

test('encoding only produces SIDCs included in the validated catalog', async () => {
  const admin = await login('usr_admin_dev');
  await setDecision(admin, 'APP-6 D');
  await validateCatalog(admin, [{ id: 'hostile-planned', sidc: ENCODED_HOSTILE_PLANNED }]);
  try {
    const res = await encode(admin, {
      affiliation: 'hostile',
      status: 'planned',
      echelon: 'B',
      function_id: '1211',
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.sidc, ENCODED_HOSTILE_PLANNED);

    const decoded = await (await validateSidc(admin, body.sidc)).json();
    assert.equal(decoded.valid, true);
    assert.equal(decoded.decoded.affiliation, 'hostile');
    assert.equal(decoded.decoded.status, 'planned');

    const absent = await encode(admin, { affiliation: 'friend', function_id: '1' });
    assert.equal(absent.status, 422);
    assert.match((await absent.json()).errors[0].message, /not present in the validated catalog/i);
  } finally {
    await setDecision(admin, null);
  }
});

test('an encode request with a bad function id is a validation error', async () => {
  const admin = await login('usr_admin_dev');
  await setDecision(admin, 'APP-6 D');
  await validateCatalog(admin, [VALID_CATALOG_ENTRY]);
  try {
    const res = await encode(admin, { affiliation: 'friend', function_id: 'not-digits' });
    assert.equal(res.status, 422);
  } finally {
    await setDecision(admin, null);
  }
});
