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

async function intake(token: string, location: Record<string, unknown> | undefined) {
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: `Observation near a town ${Math.random()}`,
        sender: `src-${Math.random()}`,
        event_time: '2026-11-24T07:10:00Z',
      },
      handling: {
        layer: 'training-libya',
        criticality: 'priority',
        classification: 'INTERNAL',
        reliability: 'C',
        credibility: '3',
      },
      ...(location ? { location } : {}),
    }),
  });
  return res;
}

test('the directory is non-empty local reference data readable by a reader', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/places`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const places = await res.json();
  assert.ok(places.length > 0);
  const place = places[0];
  assert.match(place.id, /^plc_/);
  assert.equal(typeof place.latitude, 'number');
  assert.equal(typeof place.precision_m, 'number');
  assert.ok(Array.isArray(place.aliases));
});

test('a viewer can read the directory (reference data, not privileged)', async () => {
  const token = await login('usr_viewer_dev');
  const res = await fetch(`${base}/places`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
});

test('resolution returns matches with an explicit ambiguity flag and notes', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/places/resolve?q=Benghazi`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const resolution = await res.json();
  assert.equal(resolution.query, 'Benghazi');
  assert.ok(resolution.matches.length >= 1);
  assert.equal(resolution.ambiguous, false);
  assert.ok(resolution.notes.length >= 1);
});

test('resolution matches an alias as well as the canonical name', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/places/resolve?q=Bengasi`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const resolution = await res.json();
  assert.ok(resolution.matches.some((p: { name: string }) => p.name === 'Benghazi'));
});

test('an unmatched query returns no matches and never a fabricated nearest guess', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/places/resolve?q=Nowhereville`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const resolution = await res.json();
  assert.equal(resolution.matches.length, 0);
  assert.equal(resolution.ambiguous, false);
  assert.match(resolution.notes.join(' '), /no matching place/i);
});

test('an empty query explains itself rather than returning everything', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/places/resolve?q=`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const resolution = await res.json();
  assert.equal(resolution.matches.length, 0);
  assert.match(resolution.notes.join(' '), /empty query/i);
});

test('a place id read through the API matches the directory entry', async () => {
  const token = await login('usr_operator_dev');
  const list = await (
    await fetch(`${base}/places`, { headers: { Authorization: `Bearer ${token}` } })
  ).json();
  const target = list[0];
  const res = await fetch(`${base}/places/${target.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const place = await res.json();
  assert.equal(place.id, target.id);
  assert.equal(place.name, target.name);
});

test('an unknown place id is a typed 404', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/places/plc_000000000000000000000000`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'not_found');
});

test('registering a place requires the location-editing permission', async () => {
  const viewerToken = await login('usr_viewer_dev');
  const res = await fetch(`${base}/places`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
    body: JSON.stringify({ name: 'Somewhere', country: 'Libya', latitude: 30, longitude: 20, precision_m: 1000 }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('a registered place becomes resolvable and addressable', async () => {
  const token = await login('usr_operator_dev');
  const created = await fetch(`${base}/places`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Marj Oasis',
      aliases: ['Al Marj Oasis'],
      country: 'Libya',
      latitude: 32.5000,
      longitude: 20.8300,
      precision_m: 2000,
    }),
  });
  assert.equal(created.status, 201);
  const place = await created.json();
  assert.match(place.id, /^plc_/);

  const resolution = await (
    await fetch(`${base}/places/resolve?q=Al%20Marj%20Oasis`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  assert.ok(resolution.matches.some((p: { id: string }) => p.id === place.id));
});

test('a duplicate place name in the same country is refused as a conflict', async () => {
  const token = await login('usr_operator_dev');
  const body = JSON.stringify({
    name: 'Twin Town',
    country: 'Libya',
    latitude: 31.0,
    longitude: 21.0,
    precision_m: 3000,
  });
  const first = await fetch(`${base}/places`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body,
  });
  assert.equal(first.status, 201);
  const second = await fetch(`${base}/places`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body,
  });
  assert.equal(second.status, 409);
  assert.equal((await second.json()).code, 'conflict');
});

test('an anchor may be resolved from a directory entry, recording which one', async () => {
  const token = await login('usr_operator_dev');
  const places = await (
    await fetch(`${base}/places`, { headers: { Authorization: `Bearer ${token}` } })
  ).json();
  const place = places.find((p: { name: string }) => p.name === 'Ajdabiya') ?? places[0];

  const created = await (
    await intake(token, { kind: 'town', place_name: place.name, country: place.country, precision_m: place.precision_m })
  ).json();

  const res = await fetch(`${base}/reports/${created.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_id: place.id, precision_m: place.precision_m },
      basis_note: 'Accepted the directory entry for the named town.',
    }),
  });
  assert.equal(res.status, 200);
  const updated = await res.json();
  // The coordinates come from the directory, and the entry is recorded so the
  // resolution can be re-checked rather than trusted as a free-text name.
  assert.equal(updated.location.place_id, place.id);
  assert.equal(updated.location.latitude, place.latitude);
  assert.equal(updated.location.longitude, place.longitude);
  assert.equal(updated.location.place_name, place.name);
});

test('an anchor naming a place id outside the directory is refused', async () => {
  const token = await login('usr_operator_dev');
  const created = await (await intake(token, { kind: 'town', place_name: 'Ajdabiya', precision_m: 5000 })).json();
  const res = await fetch(`${base}/reports/${created.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_id: 'plc_000000000000000000000000', precision_m: 5000 },
      basis_note: 'Bogus directory id.',
    }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'anchor.place_id'));
});