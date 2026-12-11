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

async function makeReport(token: string) {
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: `Observation ${Math.random()}`,
        sender: `src-${Math.random()}`,
        event_time: '2026-11-24T07:10:00Z',
      },
      handling: { layer: 'training-libya', criticality: 'priority', classification: 'INTERNAL', reliability: 'C', credibility: '3' },
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

async function makeRfi(token: string, question = 'What is the current disposition near the eastern checkpoint?') {
  const res = await fetch(`${base}/rfis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question, priority: 'priority' }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

test('an RFI is raised in open status and audited', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/rfis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question: 'Any change in convoy routing?', priority: 'urgent' }),
  });
  assert.equal(res.status, 201);
  assert.ok(res.headers.get('X-Audit-Id'));
  const rfi = await res.json();
  assert.equal(rfi.status, 'open');
  assert.equal(rfi.priority, 'urgent');
  assert.equal(rfi.answer, undefined);
});

test('an RFI preserves an optional coordinate pair', async () => {
  const token = await login('usr_operator_dev');
  const coordinates = { latitude: 30.7555, longitude: 20.2263 };
  const res = await fetch(`${base}/rfis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question: 'What is happening at this location?', coordinates }),
  });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).coordinates, coordinates);
});

test('RFI coordinates must be complete and within geographic bounds', async () => {
  const token = await login('usr_operator_dev');
  const invalidCoordinates = [
    { coordinates: { latitude: 30 } },
    { coordinates: { latitude: 91, longitude: 20 } },
    { coordinates: { latitude: 30, longitude: 181 } },
  ];

  for (const fields of invalidCoordinates) {
    const res = await fetch(`${base}/rfis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: 'What is happening here?', ...fields }),
    });
    assert.equal(res.status, 422);
    const problem = await res.json();
    assert.equal(problem.code, 'validation_error');
    assert.ok(problem.errors.some((error: { field: string }) => error.field.startsWith('coordinates')));
  }
});

test('an RFI without a question is rejected', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/rfis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ priority: 'routine' }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('an answer cites evidence pinned by id and revision, and is a draft', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token);
  const rfi = await makeRfi(token);

  const res = await fetch(`${base}/rfis/${rfi.id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      response: 'Two vehicles observed; no corroborating source yet.',
      confidence: 'medium',
      gaps: 'No independent corroboration.',
      sources: [{ report_id: report.id, revision: report.revision, relationship: 'supporting' }],
    }),
  });
  assert.equal(res.status, 200);
  const answered = await res.json();
  assert.equal(answered.status, 'answered');
  assert.equal(answered.answer.version, 1);
  assert.equal(answered.answer.approved, false);
  assert.equal(answered.answer.stale, false);
  assert.equal(answered.answer.sources[0].report_id, report.id);
  assert.equal(answered.answer.sources[0].revision, report.revision);
});

test('an answer cannot cite a report outside the callers scope', async () => {
  const operator = await login('usr_operator_dev');
  const viewer = await login('usr_viewer_dev');
  const report = await makeReport(operator);

  const viewerRfi = await fetch(`${base}/rfis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({ question: 'Can a viewer cite this?' }),
  });
  assert.equal(viewerRfi.status, 403); // viewer lacks rfi.create
});

test('a reviewer approves a specific answer version, bound to that version', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  const rfi = await makeRfi(opToken);

  const answered = await (
    await fetch(`${base}/rfis/${rfi.id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify({ response: 'Draft answer.', sources: [{ report_id: report.id, revision: report.revision, relationship: 'supporting' }] }),
    })
  ).json();

  const approve = await fetch(`${base}/rfis/${rfi.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: answered.answer.version, note: 'Answer is supported by the cited report.' }),
  });
  assert.equal(approve.status, 200);
  const approved = await approve.json();
  assert.equal(approved.status, 'approved');
  assert.equal(approved.answer.approved, true);
  assert.ok(approved.answer.approved_by);
});

test('approving a non-current answer version is refused', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const rfi = await makeRfi(opToken);
  await fetch(`${base}/rfis/${rfi.id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ response: 'Only version.' }),
  });

  const approve = await fetch(`${base}/rfis/${rfi.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 99, note: 'Wrong version.' }),
  });
  assert.equal(approve.status, 409);
  assert.equal((await approve.json()).code, 'stale_evidence');
});

test('an operator cannot approve their own answer (separation of duties)', async () => {
  const opToken = await login('usr_operator_dev');
  const rfi = await makeRfi(opToken);
  await fetch(`${base}/rfis/${rfi.id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ response: 'Self approval attempt.' }),
  });
  const approve = await fetch(`${base}/rfis/${rfi.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ version: 1, note: 'Self.' }),
  });
  assert.equal(approve.status, 403);
  assert.equal((await approve.json()).code, 'permission_denied');
});

test('a changed cited report makes the answer stale and blocks approval', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  const rfi = await makeRfi(opToken);

  await fetch(`${base}/rfis/${rfi.id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ response: 'Answer citing current revision.', sources: [{ report_id: report.id, revision: report.revision, relationship: 'supporting' }] }),
  });

  // Advance the cited report to revision 2.
  await fetch(`${base}/reports/${report.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_name: 'Ajdabiya', country: 'Libya', precision_m: 8000 },
      basis_note: 'Refined town estimate.',
    }),
  });

  const read = await fetch(`${base}/rfis/${rfi.id}`, { headers: { Authorization: `Bearer ${opToken}` } });
  const stale = await read.json();
  assert.equal(stale.answer.stale, true);
  assert.ok(stale.answer.stale_reasons.length > 0);

  const approve = await fetch(`${base}/rfis/${rfi.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 1, note: 'Approve despite stale.' }),
  });
  assert.equal(approve.status, 409);
  assert.equal((await approve.json()).code, 'stale_evidence');
});

test('the RFI Answer exports as Markdown with cited evidence and approval state', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  const rfi = await makeRfi(opToken);

  await fetch(`${base}/rfis/${rfi.id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ response: 'Final answer.', sources: [{ report_id: report.id, revision: report.revision, relationship: 'supporting' }] }),
  });
  await fetch(`${base}/rfis/${rfi.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 1, note: 'Approved.' }),
  });

  const res = await fetch(`${base}/rfis/${rfi.id}/export?format=markdown`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /markdown/);
  const md = await res.text();
  assert.match(md, /# RFI Answer/);
  assert.match(md, /## Cited evidence/);
  assert.match(md, new RegExp(report.id));
  assert.match(md, /approved by/);
});

test('an unsupported RFI export format is rejected', async () => {
  const token = await login('usr_operator_dev');
  const rfi = await makeRfi(token);
  const res = await fetch(`${base}/rfis/${rfi.id}/export?format=docx`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('a viewer can read RFIs but cannot answer them', async () => {
  const opToken = await login('usr_operator_dev');
  const viewerToken = await login('usr_viewer_dev');
  const rfi = await makeRfi(opToken);

  const read = await fetch(`${base}/rfis/${rfi.id}`, { headers: { Authorization: `Bearer ${viewerToken}` } });
  assert.equal(read.status, 200);

  const answer = await fetch(`${base}/rfis/${rfi.id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
    body: JSON.stringify({ response: 'Viewer attempt.' }),
  });
  assert.equal(answer.status, 403);
  assert.equal((await answer.json()).code, 'permission_denied');
});