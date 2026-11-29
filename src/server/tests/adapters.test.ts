import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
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

let counter = 0;
async function registerDoc(token: string, text: string) {
  counter += 1;
  const res = await fetch(`${base}/knowledge/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: `Seam doc ${counter}`,
      classification: 'INTERNAL',
      layer: 'training-libya',
      checksum: `seam-${counter}-${Math.random()}`,
      text,
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const retrieve = (token: string, body: Record<string, unknown>) =>
  fetch(`${base}/knowledge/retrieve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

// ---- Retrieval strategy ------------------------------------------------------

test('with no embedding service, retrieval reports the lexical strategy', async () => {
  const token = await login('usr_operator_dev');
  await registerDoc(token, 'Two unidentified vehicles crossed near the eastern checkpoint.');

  const res = await retrieve(token, { query: 'eastern checkpoint' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.strategy, 'lexical');
  assert.equal(body.simulated, true);
  assert.ok(body.chunks.length >= 1);
  assert.equal(body.chunks[0].score, undefined, 'lexical hits are unscored');
});

test('with an embedding service wired, retrieval reports the embedding strategy and scores', async () => {
  const token = await login('usr_operator_dev');
  await registerDoc(token, 'A convoy of three vehicles was seen at the northern crossing.');

  // A stub embedding service: returns deterministic vectors that make the
  // query most similar to the first embedded chunk.
  const stub = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const { input } = JSON.parse(raw) as { input: string[] };
      const embeddings = input.map((text, i) => (i === 0 ? [1, 0] : text.includes('convoy') ? [0.9, 0.1] : [0.1, 0.9]));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ embeddings }));
    });
  });
  await new Promise<void>((resolve) => stub.listen(0, resolve));
  const stubPort = (stub.address() as AddressInfo).port;

  const previous = process.env.SITMAP_EMBEDDING_BASE_URL;
  process.env.SITMAP_EMBEDDING_BASE_URL = `http://127.0.0.1:${stubPort}`;
  try {
    const res = await retrieve(token, { query: 'convoy vehicles', limit: 3 });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.strategy, 'embedding');
    assert.equal(body.simulated, false);
    assert.ok(body.chunks.length >= 1);
    assert.equal(typeof body.chunks[0].score, 'number');
    // Ranked by score descending.
    for (let i = 1; i < body.chunks.length; i += 1) {
      assert.ok(body.chunks[i - 1].score >= body.chunks[i].score);
    }
  } finally {
    if (previous === undefined) delete process.env.SITMAP_EMBEDDING_BASE_URL;
    else process.env.SITMAP_EMBEDDING_BASE_URL = previous;
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  }
});

test('an unreachable embedding service fails closed rather than falling back to lexical', async () => {
  const token = await login('usr_operator_dev');
  const previous = process.env.SITMAP_EMBEDDING_BASE_URL;
  process.env.SITMAP_EMBEDDING_BASE_URL = 'http://127.0.0.1:9';
  try {
    const res = await retrieve(token, { query: 'anything' });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'not_configured');
  } finally {
    if (previous === undefined) delete process.env.SITMAP_EMBEDDING_BASE_URL;
    else process.env.SITMAP_EMBEDDING_BASE_URL = previous;
  }
});

// ---- OCR ingestion -----------------------------------------------------------

test('an image-only submission is refused when no OCR service is configured', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/knowledge/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: 'Scanned note',
      classification: 'INTERNAL',
      layer: 'training-libya',
      checksum: `ocr-${Math.random()}`,
      image_base64: 'aGVsbG8=',
    }),
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'not_configured');
});

test('a document with neither text nor an image is a validation error', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/knowledge/documents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: 'Nothing to chunk',
      classification: 'INTERNAL',
      layer: 'training-libya',
      checksum: `empty-${Math.random()}`,
    }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('with an OCR service wired, an image is extracted to text and chunked', async () => {
  const token = await login('usr_operator_dev');

  const ocr = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text: 'Extracted from the scanned annex: two vehicles at the depot.' }));
    });
  });
  await new Promise<void>((resolve) => ocr.listen(0, resolve));
  const ocrPort = (ocr.address() as AddressInfo).port;

  const previous = process.env.SITMAP_OCR_BASE_URL;
  process.env.SITMAP_OCR_BASE_URL = `http://127.0.0.1:${ocrPort}`;
  try {
    const res = await fetch(`${base}/knowledge/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Scanned annex',
        classification: 'INTERNAL',
        layer: 'training-libya',
        checksum: `ocr-ok-${Math.random()}`,
        image_base64: 'aGVsbG8=',
      }),
    });
    assert.equal(res.status, 201);
    const doc = await res.json();
    assert.ok(doc.chunks.length >= 1);
    assert.match(doc.chunks[0].text, /scanned annex/);
  } finally {
    if (previous === undefined) delete process.env.SITMAP_OCR_BASE_URL;
    else process.env.SITMAP_OCR_BASE_URL = previous;
    await new Promise<void>((resolve) => ocr.close(() => resolve()));
  }
});

// ---- Machine translation -----------------------------------------------------

let reportCounter = 0;
async function makeReport(token: string, text: string) {
  reportCounter += 1;
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: text,
        sender: `mt-src-${reportCounter}-${Math.random()}`,
        event_time: '2026-11-20T07:10:00Z',
      },
      handling: { layer: 'training-libya', criticality: 'priority', classification: 'INTERNAL', reliability: 'C', credibility: '3' },
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

test('machine translation is refused when no service is configured', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'Two vehicles crossed the eastern checkpoint.');
  const res = await fetch(`${base}/reports/${report.id}/translations/machine`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar' }),
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'not_configured');
});

test('with a translation service wired, the output is marked machine and never replaces the original', async () => {
  const token = await login('usr_operator_dev');
  const original = 'Two vehicles crossed the eastern checkpoint at 07:10.';
  const report = await makeReport(token, original);

  const mt = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text: 'عبّرت مركبتان نقطة التفتيش الشرقية عند الساعة 07:10.', provider: 'example-mt' }));
    });
  });
  await new Promise<void>((resolve) => mt.listen(0, resolve));
  const mtPort = (mt.address() as AddressInfo).port;

  const previous = process.env.SITMAP_TRANSLATION_BASE_URL;
  process.env.SITMAP_TRANSLATION_BASE_URL = `http://127.0.0.1:${mtPort}`;
  try {
    const res = await fetch(`${base}/reports/${report.id}/translations/machine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ language: 'ar', store: true }),
    });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('X-Audit-Id'));
    const body = await res.json();
    assert.equal(body.is_translation, true);
    assert.equal(body.simulated, false);
    assert.equal(body.stored, true);
    assert.match(body.translator, /^machine:/);

    // The original account is still read back verbatim and unchanged.
    const read = await (
      await fetch(`${base}/reports/${report.id}/translations`, { headers: { Authorization: `Bearer ${token}` } })
    ).json();
    assert.equal(read.original_text, original);
    assert.equal(read.translations[0].translator, 'machine:example-mt');
  } finally {
    if (previous === undefined) delete process.env.SITMAP_TRANSLATION_BASE_URL;
    else process.env.SITMAP_TRANSLATION_BASE_URL = previous;
    await new Promise<void>((resolve) => mt.close(() => resolve()));
  }
});

test('machine-translating into the report language is a validation error', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'Already in the report language.');
  const res = await fetch(`${base}/reports/${report.id}/translations/machine`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'en' }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});