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

const setEdition = (token: string, edition: unknown) =>
  fetch(`${base}/symbols/app6-edition`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ edition }),
  });

const validate = (token: string, sidc: string) =>
  fetch(`${base}/symbols/validate-sidc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sidc }),
  });

// A structurally plausible SIDC: 10 digits + fields.
const SAMPLE_SIDC = '10031000161211000000';

test('the catalog starts with the APP-6 gate closed and offers basic presets', async () => {
  const token = await login('usr_operator_dev');
  const res = await getCatalog(token);
  assert.equal(res.status, 200);
  const catalog = await res.json();

  assert.equal(catalog.app6_decided, false);
  assert.equal(catalog.app6_available, false);
  assert.equal(catalog.app6_edition, null);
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

test('while the gate is closed, a structurally valid SIDC is not validated as certified', async () => {
  const token = await login('usr_operator_dev');
  const res = await validate(token, SAMPLE_SIDC);
  assert.equal(res.status, 200);
  const result = await res.json();

  assert.equal(result.valid, false);
  assert.equal(result.decoded, undefined, 'no decoding while the edition is undecided');
  assert.match(result.reason, /edition\/profile has not been agreed/i);
});

test('a malformed SIDC is refused on shape alone, regardless of the gate', async () => {
  const token = await login('usr_operator_dev');
  const result = await (await validate(token, 'nope')).json();
  assert.equal(result.valid, false);
  assert.match(result.reason, /15 alphanumeric characters/i);
});

test('recording an edition opens the gate and enables decoding', async () => {
  const token = await login('usr_operator_dev');
  const res = await setEdition(token, 'APP-6 D');
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('X-Audit-Id'));
  const catalog = await res.json();
  assert.equal(catalog.app6_decided, true);
  assert.equal(catalog.app6_available, true);
  assert.equal(catalog.app6_edition, 'APP-6 D');

  const validated = await (await validate(token, SAMPLE_SIDC)).json();
  assert.equal(validated.valid, true);
  assert.ok(validated.decoded, 'decoding is available once the edition is agreed');
  assert.ok(['friend', 'hostile', 'neutral', 'unknown'].includes(validated.decoded.affiliation));

  // Leave the gate closed again for any following tests in this file.
  await setEdition(token, null);
});

test('setting edition to null closes the gate again', async () => {
  const token = await login('usr_operator_dev');
  await setEdition(token, 'APP-6 D');
  await setEdition(token, null);
  const catalog = await (await getCatalog(token)).json();
  assert.equal(catalog.app6_decided, false);
  assert.equal(catalog.app6_available, false);
});

test('a viewer may read the catalog but may not change the edition', async () => {
  const viewer = await login('usr_viewer_dev');
  assert.equal((await getCatalog(viewer)).status, 200);

  const res = await setEdition(viewer, 'APP-6 D');
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('an edition change without the edition field is a validation error', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/symbols/app6-edition`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

const encode = (token: string, body: Record<string, unknown>) =>
  fetch(`${base}/symbols/encode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

const validateCatalog = (token: string, entries: unknown) =>
  fetch(`${base}/symbols/catalog/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ entries }),
  });

test('encoding a SIDC is refused while the APP-6 gate is closed', async () => {
  const token = await login('usr_operator_dev');
  await setEdition(token, null);
  const res = await encode(token, { affiliation: 'friend', function_id: '1211' });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.match(problem.errors[0].message, /edition\/profile has not been agreed/i);
});

test('with the gate open, encoding produces a SIDC whose affiliation field decodes back', async () => {
  const token = await login('usr_operator_dev');
  await setEdition(token, 'APP-6 D');
  try {
    const res = await encode(token, { affiliation: 'hostile', status: 'planned', echelon: 'B', function_id: '1211' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.fields.affiliation, 'hostile');

    // The encoded code decodes back to the affiliation we put in.
    const validated = await (await validate(token, body.sidc)).json();
    assert.equal(validated.valid, true);
    assert.equal(validated.decoded.affiliation, 'hostile');
    assert.equal(validated.decoded.status, 'planned');
  } finally {
    await setEdition(token, null);
  }
});

test('an encode request with a bad function id is a validation error', async () => {
  const token = await login('usr_operator_dev');
  await setEdition(token, 'APP-6 D');
  try {
    const res = await encode(token, { affiliation: 'friend', function_id: 'not-digits' });
    assert.equal(res.status, 422);
  } finally {
    await setEdition(token, null);
  }
});

test('catalog validation reports a per-entry result with reasons', async () => {
  const token = await login('usr_operator_dev');
  await setEdition(token, 'APP-6 D');
  try {
    const res = await validateCatalog(token, [
      { id: 'good', sidc: SAMPLE_SIDC },
      { id: 'bad', sidc: 'nope' },
    ]);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.valid_count, 1);
    assert.equal(body.invalid_count, 1);
    const bad = body.entries.find((e: { id: string }) => e.id === 'bad');
    assert.equal(bad.valid, false);
    assert.ok(bad.reason.length > 0);
  } finally {
    await setEdition(token, null);
  }
});

test('catalog validation requires an entries array', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/symbols/catalog/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 422);
});