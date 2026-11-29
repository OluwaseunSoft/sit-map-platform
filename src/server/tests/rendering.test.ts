import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../http/server.ts';
import { findIsolatedSpans } from '../contexts/rendering.ts';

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
async function makeReport(token: string, text: string) {
  counter += 1;
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: text,
        sender: `render-src-${counter}-${Math.random()}`,
        event_time: '2026-11-20T07:10:00Z',
      },
      handling: { layer: 'training-libya', criticality: 'priority', classification: 'INTERNAL', reliability: 'C', credibility: '3' },
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

// ---- Span detection (the units of isolation) --------------------------------

test('iso: a coordinate pair is isolated as one span, not two numbers', () => {
  const spans = findIsolatedSpans('Located at 30.755, 20.226 today.');
  assert.equal(spans.length, 1);
  assert.equal(spans[0].kind, 'coordinate');
  assert.equal(spans[0].text, '30.755, 20.226');
});

test('iso: a date, a URL and a source identifier are each isolated', () => {
  const spans = findIsolatedSpans('See rep_000000000000000000000001 on 2026-11-20T07:10:00Z at https://example.test/a');
  const kinds = spans.map((s) => s.kind).sort();
  assert.ok(kinds.includes('identifier'));
  assert.ok(kinds.includes('date'));
  assert.ok(kinds.includes('url'));
});

test('iso: an Arabic run is isolated as a foreign span', () => {
  const spans = findIsolatedSpans('Report notes عبّرت مركبتان near the checkpoint.');
  assert.ok(spans.some((s) => s.kind === 'foreign'));
});

test('iso: the matched text is preserved verbatim', () => {
  const text = 'At 2026-11-20T07:10:00Z the figure was 12.5.';
  for (const s of findIsolatedSpans(text)) {
    assert.ok(text.includes(s.text), `span text "${s.text}" must appear verbatim in the source`);
  }
});

// ---- Rendering behaviour ------------------------------------------------------

test('render defaults to LTR + right alignment as two independent settings', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'A plain account with no special spans.');

  const res = await fetch(`${base}/reports/${report.id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.base_direction, 'ltr');
  assert.equal(body.alignment, 'right');
});

test('render allows LTR with left alignment, proving the two settings are independent', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'Independent settings check.');

  const res = await fetch(`${base}/reports/${report.id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ base_direction: 'ltr', alignment: 'left', format: 'html' }),
  });
  const body = await res.json();
  assert.equal(body.base_direction, 'ltr');
  assert.equal(body.alignment, 'left');
  assert.match(body.body, /dir="ltr"/);
  assert.match(body.body, /text-align: left/);
});

test('render isolates a coordinate inline in both markdown and html', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'Observed at 30.755, 20.226 by the patrol.');

  const md = await (
    await fetch(`${base}/reports/${report.id}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ format: 'markdown' }),
    })
  ).json();
  assert.ok(md.isolated_spans.some((s: { kind: string }) => s.kind === 'coordinate'));
  // Unicode FIRST STRONG ISOLATE / POP DIRECTIONAL ISOLATE wrap the span.
  assert.match(md.body, /\u206830\.755, 20\.226\u2069/);

  const html = await (
    await fetch(`${base}/reports/${report.id}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ format: 'html' }),
    })
  ).json();
  assert.match(html.body, /<bdi>30\.755, 20\.226<\/bdi>/);
});

test('render of an Arabic translation marks it as a translation and keeps the original readable', async () => {
  const token = await login('usr_operator_dev');
  const original = 'The original account stays as written.';
  const report = await makeReport(token, original);
  await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar', text: 'النص الأصلي يبقى كما هو مكتوب.' }),
  });

  const res = await fetch(`${base}/reports/${report.id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar' }),
  });
  const body = await res.json();
  assert.equal(body.is_translation, true);
  assert.equal(body.language, 'ar');

  // The original account is still read back verbatim and unchanged.
  const read = await (
    await fetch(`${base}/reports/${report.id}/translations`, { headers: { Authorization: `Bearer ${token}` } })
  ).json();
  assert.equal(read.original_text, original);
});

test('render refuses a language with no translation', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'No Arabic translation exists for this one.');

  const res = await fetch(`${base}/reports/${report.id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar' }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('render states its limitations rather than implying full shaping', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, 'Limitations check.');
  const body = await (
    await fetch(`${base}/reports/${report.id}/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    })
  ).json();
  assert.ok(body.limitations.join(' ').toLowerCase().includes('shaping'));
});

test('render of an out-of-scope report is a 404 (no oracle)', async () => {
  const operator = await login('usr_operator_dev');
  const viewer = await login('usr_viewer_dev');
  const report = await makeReport(operator, 'INTERNAL report the viewer cannot render.');

  const res = await fetch(`${base}/reports/${report.id}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 404);
});