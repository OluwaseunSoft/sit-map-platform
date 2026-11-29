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

let counter = 0;
async function makeReport(token: string, text = 'Original account of the incident.') {
  counter += 1;
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: text,
        sender: `post-${counter}`,
        event_time: '2026-11-20T07:10:00Z',
        document_ref: `doc-ref-${counter}`,
      },
      handling: {
        layer: 'training-libya',
        criticality: 'priority',
        classification: 'INTERNAL',
        reliability: 'B',
        credibility: '2',
      },
    }),
  });
  assert.equal(res.status, 201, 'report intake should succeed');
  return res.json();
}

test('a translation is marked and cites the report revision it was made from', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token);

  const res = await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar', text: 'سرد أصلي للحادث.', translator: 'human:analyst-2' }),
  });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('X-Audit-Id'));

  const body = await res.json();
  assert.equal(body.translations.length, 1);
  const t = body.translations[0];
  assert.equal(t.is_translation, true);
  assert.equal(t.source_revision, report.revision);
  assert.equal(t.translator, 'human:analyst-2');
});

test('the original account is returned verbatim and unchanged by any translation', async () => {
  const token = await login('usr_operator_dev');
  const original = 'Two vehicles crossed the eastern checkpoint at 0710.';
  const report = await makeReport(token, original);

  await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar', text: 'عبّرت مركبتان نقطة التفتيش.' }),
  });

  const read = await fetch(`${base}/reports/${report.id}/translations`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await read.json();
  assert.equal(body.original_text, original, 'the original account is never overwritten');
  assert.equal(body.original_language, 'en');
});

test('adding a second translation for the same language replaces the first', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token);

  await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar', text: 'First Arabic rendering.' }),
  });
  const second = await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar', text: 'Revised Arabic rendering.' }),
  });
  const body = await second.json();
  const arabic = body.translations.filter((t: { language: string }) => t.language === 'ar');
  assert.equal(arabic.length, 1);
  assert.equal(arabic[0].text, 'Revised Arabic rendering.');
});

test('a translation identical to the original account is refused', async () => {
  const token = await login('usr_operator_dev');
  const original = 'The original text stays as written.';
  const report = await makeReport(token, original);

  const res = await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'ar', text: original }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('an unsupported language is refused', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token);

  const res = await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ language: 'fr', text: 'Texte traduit.' }),
  });
  assert.equal(res.status, 422);
});

test('a principal without report.translate cannot add a translation', async () => {
  const operator = await login('usr_operator_dev');
  const viewer = await login('usr_viewer_dev');
  const report = await makeReport(operator, 'Public-facing account.');

  const res = await fetch(`${base}/reports/${report.id}/translations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({ language: 'ar', text: 'ترجمة.' }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('translations for an unknown report are a 404', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/reports/rep_000000000000000000000000/translations`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 404);
});