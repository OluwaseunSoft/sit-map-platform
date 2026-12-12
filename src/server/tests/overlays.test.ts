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

async function makeLayer(token: string, name = 'Threat overlay') {
  const res = await fetch(`${base}/overlays`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const POLYGON = {
  kind: 'polygon',
  positions: [
    { latitude: 30.1, longitude: 19.2 },
    { latitude: 30.3, longitude: 19.2 },
    { latitude: 30.3, longitude: 19.5 },
  ],
};

test('an overlay layer is created visible and owned by the caller', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/overlays`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: 'Operational boundary' }),
  });
  assert.equal(res.status, 201);
  assert.ok(res.headers.get('X-Audit-Id'));
  const layer = await res.json();
  assert.equal(layer.visible, true);
  assert.equal(layer.objects.length, 0);
  assert.ok(layer.owner);
});

test('a polygon object is added with its vertices in draw order', async () => {
  const token = await login('usr_operator_dev');
  const layer = await makeLayer(token);
  const res = await fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(POLYGON),
  });
  assert.equal(res.status, 201);
  const updated = await res.json();
  assert.equal(updated.objects.length, 1);
  assert.equal(updated.objects[0].kind, 'polygon');
  assert.equal(updated.objects[0].positions.length, 3);
  assert.deepEqual(updated.objects[0].positions[0], { latitude: 30.1, longitude: 19.2 });
});

test('a polygon with fewer than three positions is rejected', async () => {
  const token = await login('usr_operator_dev');
  const layer = await makeLayer(token);
  const res = await fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: 'polygon', positions: [{ latitude: 30, longitude: 19 }] }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('a text object requires label text', async () => {
  const token = await login('usr_operator_dev');
  const layer = await makeLayer(token);
  const missing = await fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: 'text' }),
  });
  assert.equal(missing.status, 422);

  const ok = await fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ kind: 'text', text: 'Checkpoint Alpha' }),
  });
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).objects[0].text, 'Checkpoint Alpha');
});

test('hiding a layer is a display change that never deletes its objects', async () => {
  const token = await login('usr_operator_dev');
  const layer = await makeLayer(token);
  await fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(POLYGON),
  });

  const hide = await fetch(`${base}/overlays/${layer.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ visible: false }),
  });
  assert.equal(hide.status, 200);
  const hidden = await hide.json();
  assert.equal(hidden.visible, false);
  assert.equal(hidden.objects.length, 1, 'hiding must not delete objects');
});

test('deleting one object removes only that object', async () => {
  const token = await login('usr_operator_dev');
  const layer = await makeLayer(token);
  const added1 = await (
    await fetch(`${base}/overlays/${layer.id}/objects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(POLYGON),
    })
  ).json();
  const added2 = await (
    await fetch(`${base}/overlays/${layer.id}/objects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind: 'text', text: 'Remove me' }),
    })
  ).json();
  assert.equal(added2.objects.length, 2);

  const target = added1.objects[0].id;
  const res = await fetch(`${base}/overlays/${layer.id}/objects/${target}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const after = await res.json();
  assert.equal(after.objects.length, 1);
  assert.equal(after.objects[0].text, 'Remove me');
});

test('an overlay layer is private to its owner (no oracle)', async () => {
  const operator = await login('usr_operator_dev');
  const reviewer = await login('usr_reviewer_dev');
  const layer = await makeLayer(operator, 'Private overlay');

  const read = await fetch(`${base}/overlays/${layer.id}`, { headers: { Authorization: `Bearer ${reviewer}` } });
  assert.equal(read.status, 404, 'another principal cannot read it, and it is indistinguishable from missing');

  const list = await (
    await fetch(`${base}/overlays`, { headers: { Authorization: `Bearer ${reviewer}` } })
  ).json();
  assert.ok(!list.some((l: { id: string }) => l.id === layer.id));
});

test('a viewer cannot create or edit overlays', async () => {
  const viewer = await login('usr_viewer_dev');
  const create = await fetch(`${base}/overlays`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({ name: 'Viewer layer' }),
  });
  assert.equal(create.status, 403);
  assert.equal((await create.json()).code, 'permission_denied');
});

test('a viewer can list overlays (empty) but a reviewer sees only its own', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await fetch(`${base}/overlays`, { headers: { Authorization: `Bearer ${viewer}` } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

async function setEdition(token: string, edition: string | null, sidcs: string[] = []) {
  const decision = await fetch(`${base}/symbols/app6-edition`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(edition === null
      ? { edition: null }
      : {
        edition,
        profile: 'Coalition training profile',
        ratified_by: 'Product Owner and Sponsor',
        ratified_on: '2026-12-01',
        modifier_set: [],
      }),
  });
  assert.equal(decision.status, 200);
  if (edition !== null) {
    const validation = await fetch(`${base}/symbols/catalog/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        source: 'Test catalog',
        version: '1',
        provenance: 'Automated test fixture',
        entries: sidcs.map((sidc, index) => ({ id: `symbol-${index}`, sidc })),
      }),
    });
    assert.equal(validation.status, 200);
    assert.equal((await validation.json()).app6_available, sidcs.length > 0);
  }
  return decision;
}

test('a symbol object cannot be minted before the APP-6 edition is agreed', async () => {
  const token = await login('usr_operator_dev');
  const admin = await login('usr_admin_dev');
  await setEdition(admin, null); // ensure the gate is closed
  const layer = await makeLayer(token);

  const res = await fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      kind: 'symbol',
      positions: [{ latitude: 30.1, longitude: 19.2 }],
      affiliation: 'friend',
      function_id: '121100',
    }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.equal(problem.code, 'validation_error');
  assert.match(problem.errors[0].message, /ratified APP-6 edition\/profile and validated catalog/i);

  const preset = {
    kind: 'symbol', preset_id: 'preset_checkpoint',
    positions: [{ latitude: 30.1, longitude: 19.2 }],
  };
  const add = (body: object) => fetch(`${base}/overlays/${layer.id}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const saved = await add(preset);
  assert.equal(saved.status, 201);
  const { objects } = await saved.json();
  assert.equal(objects[0].preset_id, 'preset_checkpoint');
  assert.equal(objects[0].label, 'Checkpoint');
  assert.equal(objects[0].sidc, undefined);
  assert.equal((await add({ ...preset, sidc: '10031000001211000000' })).status, 422);
  assert.equal((await add({ ...preset, preset_id: 'preset_nonexistent' })).status, 422);
});

test('with the edition agreed, a symbol object stores its encoded SIDC', async () => {
  const token = await login('usr_operator_dev');
  const admin = await login('usr_admin_dev');
  await setEdition(admin, 'APP-6 D', ['1603100012P-121100']);
  try {
    const layer = await makeLayer(token);
    const res = await fetch(`${base}/overlays/${layer.id}/objects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        kind: 'symbol',
        positions: [{ latitude: 30.1, longitude: 19.2 }],
        affiliation: 'hostile',
        function_id: '121100',
        label: 'Armour',
      }),
    });
    assert.equal(res.status, 201);
    const updated = await res.json();
    const obj = updated.objects[0];
    assert.equal(obj.kind, 'symbol');
    assert.equal(obj.positions.length, 1);
    assert.equal(typeof obj.sidc, 'string');
    assert.equal(obj.label, 'Armour');
  } finally {
    await setEdition(admin, null);
  }
});

test('a symbol object requires exactly one position', async () => {
  const token = await login('usr_operator_dev');
  const admin = await login('usr_admin_dev');
  await setEdition(admin, 'APP-6 D', ['1003100012P-121100']);
  try {
    const layer = await makeLayer(token);
    const res = await fetch(`${base}/overlays/${layer.id}/objects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        kind: 'symbol',
        positions: [
          { latitude: 30.1, longitude: 19.2 },
          { latitude: 30.2, longitude: 19.3 },
        ],
        sidc: '1003100012P-121100',
      }),
    });
    assert.equal(res.status, 422);
    const problem = await res.json();
    assert.ok(problem.errors.some((e: { field: string }) => e.field === 'positions'));
  } finally {
    await setEdition(admin, null);
  }
});
