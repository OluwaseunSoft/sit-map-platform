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

function intakeBody(overrides: Record<string, unknown> = {}) {
  return {
    provenance: {
      source_category: 'field_report',
      original_text: `Observation ${Math.random()}`,
      sender: `src-${Math.random()}`,
      event_time: '2026-11-24T07:10:00Z',
      receipt_time: '2026-11-24T07:42:00Z',
    },
    handling: {
      layer: 'training-libya',
      criticality: 'priority',
      classification: 'INTERNAL',
      reliability: 'C',
      credibility: '3',
    },
    ...overrides,
  };
}

test('health reports every required local dependency, and fails degraded when one is unavailable', async () => {
  const res = await fetch(`${base}/health`);
  const body = await res.json();
  assert.deepEqual(
    body.dependencies.map((d: { name: string }) => d.name).sort(),
    ['ai_gateway', 'datastore', 'identity', 'map_tiles'],
  );
  // Every dependency state is one of the two defined states — never a bare 'ok'
  // that hides an unconfigured service.
  for (const d of body.dependencies) {
    assert.ok(['ok', 'unavailable'].includes(d.status), `unexpected status ${d.status}`);
  }
  // The status is derived, not hard-coded: an unavailable dependency makes the
  // whole report degraded, which is the documented 503 branch.
  const anyUnavailable = body.dependencies.some((d: { status: string }) => d.status === 'unavailable');
  assert.equal(body.status, anyUnavailable ? 'degraded' : 'ok');
  assert.equal(res.status, anyUnavailable ? 503 : 200);
  // The datastore (in-memory working set) and the local credential check are
  // genuinely live in this build, so they are never reported unavailable.
  const byName = Object.fromEntries(body.dependencies.map((d: { name: string; status: string }) => [d.name, d.status]));
  assert.equal(byName.datastore, 'ok');
  assert.equal(byName.identity, 'ok');
});

test('intake creates a pending report with a revision chain seeded at 1', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(intakeBody()),
  });
  assert.equal(res.status, 201);
  assert.ok(res.headers.get('x-audit-id'));
  const body = await res.json();
  assert.equal(body.status, 'pending');
  assert.equal(body.revision, 1);
  assert.equal(body.revisions[0].revision, 1);
  assert.equal(body.location.kind, 'unplaced');
});

test('intake preserves the original account verbatim', async () => {
  const token = await login('usr_operator_dev');
  const text = 'Patrol observed two unidentified vehicles at the eastern checkpoint.';
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(intakeBody({ provenance: { source_category: 'field_report', original_text: text, sender: 'patrol-delta', event_time: '2026-11-24T08:00:00Z' } })),
  });
  const body = await res.json();
  assert.equal(body.provenance.original_text, text);
});

test('a town anchor is stored approximate and never silently exact', async () => {
  const token = await login('usr_operator_dev');
  const created = await (
    await fetch(`${base}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(
        intakeBody({
          location: {
            kind: 'town',
            place_name: 'Ajdabiya',
            country: 'Libya',
            precision_m: 5000,
            basis_note: 'Town name only in source.',
          },
        }),
      ),
    })
  ).json();
  assert.equal(created.location.kind, 'town');
  assert.equal(created.location.latitude, undefined);
});

test('an uncertainty radius on a town anchor requires a centre', async () => {
  const token = await login('usr_operator_dev');
  // A radius with no centre describes nothing, so it is refused rather than stored.
  const rejected = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(
      intakeBody({
        provenance: { source_category: 'field_report', original_text: 'Report near Ajdabiya.', sender: `s-${Math.random()}`, event_time: '2026-11-24T09:00:00Z' },
        location: { kind: 'town', place_name: 'Ajdabiya', precision_m: 5000, uncertainty_radius_m: 5000 },
      }),
    ),
  });
  assert.equal(rejected.status, 422);
  const problem = await rejected.json();
  assert.equal(problem.code, 'validation_error');
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'location.uncertainty_radius_m'));

  // With a centre — as an accepted directory resolution supplies — it is stored.
  const accepted = await (
    await fetch(`${base}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(
        intakeBody({
          provenance: { source_category: 'field_report', original_text: 'Report near Ajdabiya.', sender: `s-${Math.random()}`, event_time: '2026-11-24T09:00:00Z' },
          location: { kind: 'town', place_name: 'Ajdabiya', latitude: 30.7555, longitude: 20.2263, precision_m: 5000, uncertainty_radius_m: 5000, basis_note: 'Town centre with declared uncertainty.' },
        }),
      ),
    })
  ).json();
  assert.equal(accepted.location.uncertainty_radius_m, 5000);
  assert.equal(accepted.location.kind, 'town');
});

test('promoting a town-only report to an exact anchor is refused (precision_conflict)', async () => {
  const token = await login('usr_operator_dev');
  const created = await (
    await fetch(`${base}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(intakeBody({ provenance: { source_category: 'field_report', original_text: 'Report mentions Ajdabiya only.', sender: `s-${Math.random()}`, event_time: '2026-11-24T09:00:00Z' } })),
    })
  ).json();

  const res = await fetch(`${base}/reports/${created.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      anchor: { kind: 'exact', latitude: 30.75, longitude: 20.22, precision_m: 10 },
      basis_note: 'Claimed exact site.',
    }),
  });
  assert.equal(res.status, 409);
  const problem = await res.json();
  assert.equal(problem.code, 'precision_conflict');
});

test('a real anchor update appends a revision without overwriting provenance', async () => {
  const token = await login('usr_operator_dev');
  const created = await (
    await fetch(`${base}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(intakeBody()),
    })
  ).json();

  const res = await fetch(`${base}/reports/${created.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_name: 'Ajdabiya', country: 'Libya', precision_m: 5000 },
      basis_note: 'Country confirmed; town-level precision retained.',
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.revision, 2);
  assert.equal(body.provenance.original_text, created.provenance.original_text);
  assert.equal(body.status, 'pending'); // still not published
});

test('viewer without ingest permission is denied with a typed code', async () => {
  const token = await login('usr_viewer_dev');
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(intakeBody()),
  });
  assert.equal(res.status, 403);
  const problem = await res.json();
  assert.equal(problem.code, 'permission_denied');
});

test('authorisation precedes validation: a malformed body is still a 403, not a 422', async () => {
  // A caller without ingest permission must learn it is not permitted, never be
  // handed a validation error that describes the request contract.
  const token = await login('usr_viewer_dev');
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ nonsense: true }),
  });
  assert.equal(res.status, 403);
  const problem = await res.json();
  assert.equal(problem.code, 'permission_denied');
});

test('a restricted classification is denied for an INTERNAL-cleared caller', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(intakeBody({ handling: { layer: 'training-libya', criticality: 'priority', classification: 'RESTRICTED', reliability: 'C', credibility: '3' } })),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'classification_denied');
});

test('an unknown layer is denied with layer_scope_denied', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(intakeBody({ handling: { layer: 'not-allowed', criticality: 'priority', classification: 'INTERNAL', reliability: 'C', credibility: '3' } })),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'layer_scope_denied');
});

test('missing session yields unauthenticated', async () => {
  const res = await fetch(`${base}/reports`);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, 'unauthenticated');
});

test('validation failures name the offending fields', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ provenance: { source_category: 'nope', original_text: '' }, handling: { reliability: 'Z' } }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.equal(problem.code, 'validation_error');
  assert.ok(problem.errors.length >= 3);
});