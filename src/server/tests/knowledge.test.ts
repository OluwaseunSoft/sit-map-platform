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

let checksumCounter = 0;
function makeChecksum() {
  checksumCounter += 1;
  return `sha256:${Date.now()}-${checksumCounter}-${Math.random().toString(16).slice(2)}`;
}

async function register(token: string, overrides: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/knowledge/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: 'Patrol log extract',
      classification: 'INTERNAL',
      layer: 'training-libya',
      checksum: makeChecksum(),
      text: 'At 0710 two unidentified vehicles were seen near the eastern checkpoint. The patrol reported the sighting by radio.',
      ...overrides,
    }),
  });
  return res;
}

test('a document is registered and chunked with citations', async () => {
  const token = await login('usr_operator_dev');
  const res = await register(token, { chunk_size: 40 });
  assert.equal(res.status, 201);
  assert.ok(res.headers.get('X-Audit-Id'));
  const doc = await res.json();

  assert.equal(doc.extraction_method, 'supplied');
  assert.ok(doc.chunks.length > 1, 'text is split into multiple chunks');
  doc.chunks.forEach((c: { index: number }, i: number) => assert.equal(c.index, i));
});

test('a duplicate checksum is refused as a conflict', async () => {
  const token = await login('usr_operator_dev');
  const checksum = makeChecksum();
  const first = await register(token, { checksum });
  assert.equal(first.status, 201);
  const second = await register(token, { checksum });
  assert.equal(second.status, 409);
  assert.equal((await second.json()).code, 'conflict');
});

test('retrieval returns chunks with a citation', async () => {
  const token = await login('usr_operator_dev');
  await register(token, { text: 'UniqueMarkerAlpha appears in this document only.', chunk_size: 400 });

  const res = await fetch(`${base}/knowledge/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query: 'UniqueMarkerAlpha' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.strategy, 'lexical');
  assert.ok(body.chunks.length >= 1);
  const hit = body.chunks[0];
  assert.ok(hit.citation.document_id.startsWith('doc_'));
  assert.equal(typeof hit.citation.chunk_index, 'number');
  assert.ok(hit.citation.checksum);
});

test('retrieval re-checks scope: a lower-clearance caller never receives a higher-classification chunk', async () => {
  const operator = await login('usr_operator_dev');
  const viewer = await login('usr_viewer_dev');

  await register(operator, {
    classification: 'INTERNAL',
    text: 'ClearanceScopedMarker sits in an INTERNAL document.',
  });

  // The viewer (PUBLIC) may not see INTERNAL chunks.
  const viewerRes = await fetch(`${base}/knowledge/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({ query: 'ClearanceScopedMarker' }),
  });
  const viewerBody = await viewerRes.json();
  assert.equal(viewerBody.chunks.length, 0, 'the viewer must not receive an INTERNAL chunk');

  // The operator (INTERNAL) does see it.
  const opRes = await fetch(`${base}/knowledge/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${operator}` },
    body: JSON.stringify({ query: 'ClearanceScopedMarker' }),
  });
  assert.ok((await opRes.json()).chunks.length >= 1);
});

test('a document above the caller clearance is invisible (no oracle)', async () => {
  const operator = await login('usr_operator_dev');
  const viewer = await login('usr_viewer_dev');

  // A PUBLIC document in the viewer's layer is in scope, and read works.
  const publicDoc = await (await register(operator, { classification: 'PUBLIC' })).json();
  const read = await fetch(`${base}/knowledge/documents/${publicDoc.id}`, {
    headers: { Authorization: `Bearer ${viewer}` },
  });
  assert.equal(read.status, 200);

  // Register a CONFIDENTIAL doc the viewer cannot see, and confirm a 404.
  const secret = await (
    await register(operator, { classification: 'CONFIDENTIAL', text: 'Secret content.' })
  ).json();
  const denied = await fetch(`${base}/knowledge/documents/${secret.id}`, {
    headers: { Authorization: `Bearer ${viewer}` },
  });
  assert.equal(denied.status, 404, 'out-of-clearance documents are indistinguishable from missing');
});

test('a viewer cannot upload a document', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await register(viewer);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('registering a document in a foreign layer is denied by layer scope', async () => {
  const token = await login('usr_operator_dev');
  const res = await register(token, { layer: 'some-other-layer' });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'layer_scope_denied');
});

test('a document without text is a validation error', async () => {
  const token = await login('usr_operator_dev');
  const res = await register(token, { text: '' });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});
test('registration requires nonblank text even with an image', async () => {
  const token = await login('usr_operator_dev');
  for (const text of [undefined, '  ']) {
    const response = await register(token, { text, image_base64: 'YWJj' });
    assert.equal(response.status, 422);
  }
});
