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

async function makeReport(token: string, located = true, coordinates = true) {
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
      handling: {
        layer: 'training-libya',
        criticality: 'priority',
        classification: 'INTERNAL',
        reliability: 'C',
        credibility: '3',
      },
      ...(located
        ? { location: {
          kind: 'town', place_name: 'Ajdabiya', country: 'Libya', precision_m: 5000,
          ...(coordinates ? { latitude: 30.7555, longitude: 20.2263 } : {}),
        } }
        : {}),
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const worksheet = {
  confidence: 'medium',
  rationale: 'Consistent with town context; no independent corroboration.',
  alternatives: 'Routine logistics movement.',
  gaps: 'Exact site unknown.',
  independence_basis: 'Single reporting chain.',
};

test('a worksheet is saved as an unapproved draft', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token);
  const res = await fetch(`${base}/reports/${report.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(worksheet),
  });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('x-audit-id'));
  const body = await res.json();
  assert.equal(body.approved, false);
  assert.equal(body.stale, false);
  assert.equal(body.version, 1);
});

test('a reviewer cannot approve without an assessment', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);

  const res = await fetch(`${base}/reports/${report.id}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ note: 'Looks fine.', location_confirmed: true }),
  });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'not_found');
});

test('an operator without report.approve is refused, with a typed code', async () => {
  const opToken = await login('usr_operator_dev');
  const report = await makeReport(opToken);
  await fetch(`${base}/reports/${report.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify(worksheet),
  });

  const res = await fetch(`${base}/reports/${report.id}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ note: 'Approving my own draft.', location_confirmed: true }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('approval without confirming the location is refused', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  await fetch(`${base}/reports/${report.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify(worksheet),
  });

  const res = await fetch(`${base}/reports/${report.id}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ note: 'Approve.', location_confirmed: false }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.equal(problem.code, 'validation_error');
});

test('a located, non-stale report is published and bound to the assessment version', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  await fetch(`${base}/reports/${report.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify(worksheet),
  });

  const res = await fetch(`${base}/reports/${report.id}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ note: 'Reviewed.', location_confirmed: true }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'published');
  assert.equal(body.assessment_version, 1);
  assert.equal(body.location.kind, 'town'); // still approximate
  assert.equal(body.location.latitude, report.location.latitude);

  const amended = await fetch(`${base}/reports/${report.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      anchor: { ...report.location, latitude: 30.76 },
      basis_note: 'Revised town anchor for review.',
    }),
  });
  assert.equal(amended.status, 200);
  const updated = await amended.json();
  assert.equal(updated.status, 'in_review');
  assert.equal(updated.assessment_version, undefined);
});

test('unplaced reports and town anchors without coordinates cannot be published', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  for (const located of [false, true]) {
    const report = await makeReport(opToken, located, false);
    await fetch(`${base}/reports/${report.id}/assessment`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify(worksheet),
    });

    const res = await fetch(`${base}/reports/${report.id}/approval`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
      body: JSON.stringify({ note: 'Reviewed.', location_confirmed: true }),
    });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).code, 'precision_conflict');
  }
});

test('a changed pinned source makes the worksheet stale and blocks approval', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');

  const source = await makeReport(opToken); // a report we will pin
  const target = await makeReport(opToken); // the report under assessment

  // Pin the source at its current revision (1).
  await fetch(`${base}/reports/${target.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      ...worksheet,
      sources: [{ report_id: source.id, revision: 1, relationship: 'supporting' }],
    }),
  });

  // Now the pinned source advances to revision 2 (its anchor is amended).
  const amend = await fetch(`${base}/reports/${source.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_name: 'Ajdabiya', country: 'Libya', precision_m: 8000 },
      basis_note: 'Refined town-level estimate.',
    }),
  });
  assert.equal(amend.status, 200);
  assert.equal((await amend.json()).revision, 2);

  // The worksheet must now report itself stale.
  const read = await fetch(`${base}/reports/${target.id}/assessment`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  const assessment = await read.json();
  assert.equal(assessment.stale, true);
  assert.ok(assessment.stale_reasons.length > 0);

  // And approval must be refused with the typed stale code.
  const res = await fetch(`${base}/reports/${target.id}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ note: 'Reviewed.', location_confirmed: true, assessment_version: 1 }),
  });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'stale_evidence');
});

test('approving against the wrong assessment version is refused', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  await fetch(`${base}/reports/${report.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify(worksheet),
  });

  const res = await fetch(`${base}/reports/${report.id}/approval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ note: 'Reviewed.', location_confirmed: true, assessment_version: 99 }),
  });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'stale_evidence');
});

test('citing a source outside one\'s scope is refused without an oracle', async () => {
  const opToken = await login('usr_operator_dev');
  const report = await makeReport(opToken);
  const res = await fetch(`${base}/reports/${report.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      ...worksheet,
      sources: [{ report_id: 'rep_ffffffffffffffffffffffff', revision: 1, relationship: 'supporting' }],
    }),
  });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'not_found');
});
