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

async function makeReport(token: string, eventTime = '2026-11-24T07:10:00Z') {
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: `Observation ${Math.random()}`,
        sender: `src-${Math.random()}`,
        event_time: eventTime,
      },
      handling: {
        layer: 'training-libya',
        criticality: 'priority',
        classification: 'INTERNAL',
        reliability: 'C',
        credibility: '3',
      },
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const SCOPE = {
  period_start: '2026-11-01T00:00:00Z',
  period_end: '2026-11-30T23:59:59Z',
  layer: 'training-libya',
};

async function makeProduct(token: string, type: string) {
  const res = await fetch(`${base}/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type, scope: SCOPE }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

test('a SITREP draft is generated with product-specific sections and pinned sources', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token);
  const product = await makeProduct(token, 'daily_sitrep');

  assert.equal(product.status, 'draft');
  assert.equal(product.version, 1);
  assert.equal(product.approved, false);
  assert.equal(product.stale, false);
  const headings = product.sections.map((s: { heading: string }) => s.heading);
  assert.ok(headings.includes('Timeline'));
  assert.ok(headings.includes('Evidence and scope'));
  assert.ok(headings.includes('Limitations'));
  assert.ok(product.pinned_reports.length >= 1);
});

test('a product binds an owned overlay and includes only reports inside or on its boundary', async () => {
  const token = await login('usr_operator_dev');
  const post = async (path: string, body: unknown, auth = token) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 201);
    return response.json();
  };
  const layer = await post('/overlays', { name: 'Test boundary', visible: false });
  const positions = [
    { latitude: 29, longitude: 179 }, { latitude: 29, longitude: -179 },
    { latitude: 31, longitude: -179 }, { latitude: 31, longitude: 179 },
  ];
  const overlay = await post(`/overlays/${layer.id}/objects`, { kind: 'polygon', positions });
  const object = overlay.objects[0];
  const addReport = (longitude: number) => post('/reports', {
    provenance: {
      source_category: 'field_report', original_text: 'Boundary test.',
      sender: `boundary-${longitude}`, event_time: '2026-11-24T07:10:00Z',
    },
    handling: {
      layer: 'training-libya', criticality: 'routine', classification: 'INTERNAL', reliability: 'C', credibility: '3',
    },
    location: { kind: 'exact', latitude: 30, longitude, basis_note: 'Test anchor.' },
  });
  const inside = await addReport(180);
  const edge = await addReport(179);
  await addReport(0);
  const product = await post('/products', {
    type: 'selected_area_assessment',
    scope: { ...SCOPE, area_overlay: { layer_id: layer.id, object_id: object.id, positions: [] } },
  });
  assert.deepEqual(product.scope.area_overlay.positions, positions);
  assert.deepEqual(new Set(product.pinned_reports.map((pin: { report_id: string }) => pin.report_id)),
    new Set([inside.id, edge.id]));
});

test('every product type generates; the gaps register carries next steps', async () => {
  const token = await login('usr_operator_dev');
  const types = [
    'daily_sitrep',
    'weekly_trends',
    'selected_area_assessment',
    'early_warning_bulletin',
    'intelligence_gaps_register',
  ];
  for (const type of types) {
    const product = await makeProduct(token, type);
    assert.equal(product.type, type);
    assert.ok(product.sections.length >= 3, `${type} should have >=3 sections`);
  }
  const gaps = await makeProduct(token, 'intelligence_gaps_register');
  const headings = gaps.sections.map((s: { heading: string }) => s.heading);
  assert.ok(headings.includes('Unresolved questions'));
  assert.ok(headings.includes('Next steps'));
});

test('the produced evidence section states the count limitation honestly', async () => {
  const token = await login('usr_operator_dev');
  const product = await makeProduct(token, 'daily_sitrep');
  const limitations = product.sections.find((s: { heading: string }) => s.heading === 'Limitations');
  assert.match(limitations.content, /not distinct incidents or unique persons/i);
  assert.match(limitations.content, /ordinal/i);
});

test('an invalid product type is rejected', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type: 'weather_report', scope: SCOPE }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('an operator cannot generate without the permission (viewer)', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await fetch(`${base}/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({ type: 'daily_sitrep', scope: SCOPE }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('a reviewed product is approved by a reviewer and bound to its version', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const product = await makeProduct(opToken, 'daily_sitrep');

  const review = await fetch(`${base}/products/${product.id}/review`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ note: 'Corrected the narrative.', narrative: 'Reviewed summary.' }),
  });
  assert.equal(review.status, 200);
  const reviewed = await review.json();
  assert.equal(reviewed.status, 'in_review');
  assert.equal(reviewed.narrative, 'Reviewed summary.');

  const approve = await fetch(`${base}/products/${product.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 1, note: 'Approved for briefing.' }),
  });
  assert.equal(approve.status, 200);
  const approved = await approve.json();
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approved, true);
});

test('an operator cannot approve a product', async () => {
  const opToken = await login('usr_operator_dev');
  const product = await makeProduct(opToken, 'daily_sitrep');
  const res = await fetch(`${base}/products/${product.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({ version: 1, note: 'Self-approve.' }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('approving the wrong product version is refused', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const product = await makeProduct(opToken, 'daily_sitrep');
  const res = await fetch(`${base}/products/${product.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 99, note: 'Wrong version.' }),
  });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'stale_evidence');
});

test('a changed pinned report makes the product stale and blocks approval', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const report = await makeReport(opToken);
  const product = await makeProduct(opToken, 'daily_sitrep');

  // Advance a pinned report from revision 1 to 2.
  await fetch(`${base}/reports/${report.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_name: 'Ajdabiya', country: 'Libya', precision_m: 8000 },
      basis_note: 'Refined town-level estimate.',
    }),
  });

  const read = await fetch(`${base}/products/${product.id}`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  const staleProduct = await read.json();
  assert.equal(staleProduct.stale, true);

  const approve = await fetch(`${base}/products/${product.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 1, note: 'Approve despite stale.' }),
  });
  assert.equal(approve.status, 409);
  assert.equal((await approve.json()).code, 'stale_evidence');
});

test('markdown export preserves scope, sources and approval state', async () => {
  const opToken = await login('usr_operator_dev');
  const reviewToken = await login('usr_reviewer_dev');
  const product = await makeProduct(opToken, 'daily_sitrep');
  await fetch(`${base}/products/${product.id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reviewToken}` },
    body: JSON.stringify({ version: 1, note: 'Approved.' }),
  });

  const res = await fetch(`${base}/products/${product.id}/export?format=markdown`, {
    headers: { Authorization: `Bearer ${opToken}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /markdown/);
  const md = await res.text();
  assert.match(md, /- Version: 1/);
  assert.match(md, /## Sources/);
  assert.match(md, /approved by/);
});

test('json export returns the full product', async () => {
  const token = await login('usr_operator_dev');
  const product = await makeProduct(token, 'weekly_trends');
  const res = await fetch(`${base}/products/${product.id}/export?format=json`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.id, product.id);
  assert.equal(body.type, 'weekly_trends');
});

test('an unsupported export format is rejected', async () => {
  const token = await login('usr_operator_dev');
  const product = await makeProduct(token, 'daily_sitrep');
  const res = await fetch(`${base}/products/${product.id}/export?format=pdf`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

async function makeDedicated(
  token: string,
  type: string,
  extra: Record<string, unknown> = {},
) {
  const res = await fetch(`${base}/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type, scope: SCOPE, ...extra }),
  });
  return res;
}

test('a dedicated format requires the question it answers', async () => {
  const token = await login('usr_operator_dev');
  const res = await makeDedicated(token, 'intelligence_assessment_report');
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.equal(problem.code, 'validation_error');
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'question'));
});

test('the Intelligence Assessment Report renders its distinctive sections', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token);
  const res = await makeDedicated(token, 'intelligence_assessment_report', {
    question: 'Does the reporting indicate a sustained build-up near the eastern checkpoint?',
  });
  assert.equal(res.status, 201);
  const product = await res.json();
  assert.equal(product.type, 'intelligence_assessment_report');
  assert.equal(product.question, 'Does the reporting indicate a sustained build-up near the eastern checkpoint?');
  const headings = product.sections.map((s: { heading: string }) => s.heading);
  for (const h of ['Assessment question', 'Assessment', 'Source evaluation', 'Geographic basis', 'Confidence and alternatives', 'Intelligence gaps']) {
    assert.ok(headings.includes(h), `an assessment report should carry "${h}"`);
  }
  const confidence = product.sections.find((s: { heading: string }) => s.heading === 'Confidence and alternatives');
  // The platform must not invent a confidence or an alternative hypothesis.
  assert.match(confidence.content, /does not invent/i);
});

test('the Incident Report renders a chronology from the supplied timeline', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token);
  const res = await makeDedicated(token, 'incident_report', {
    question: 'Incident at the eastern checkpoint, 24 November.',
    timeline: [
      { at: '2026-11-24T07:10:00Z', what: 'Two unidentified vehicles observed approaching.' },
      { at: '2026-11-24T07:42:00Z', what: 'Report received and logged.' },
    ],
    location_strip: 'Eastern checkpoint, Ajdabiya corridor',
  });
  assert.equal(res.status, 201);
  const product = await res.json();
  const headings = product.sections.map((s: { heading: string }) => s.heading);
  assert.ok(headings.includes('Chronology (all times as recorded)'));
  const chronology = product.sections.find((s: { heading: string }) => s.heading === 'Chronology (all times as recorded)');
  assert.match(chronology.content, /07:10:00Z/);
  assert.match(chronology.content, /07:42:00Z/);
  const location = product.sections.find((s: { heading: string }) => s.heading === 'Location');
  assert.equal(location.content, 'Eastern checkpoint, Ajdabiya corridor');
});

test('the Incident Report says so when no chronology was supplied, rather than omitting it', async () => {
  const token = await login('usr_operator_dev');
  const res = await makeDedicated(token, 'incident_report', { question: 'Incident with no timeline supplied.' });
  assert.equal(res.status, 201);
  const product = await res.json();
  const chronology = product.sections.find((s: { heading: string }) => s.heading === 'Chronology (all times as recorded)');
  assert.ok(chronology, 'the chronology section is present even when empty');
  assert.match(chronology.content, /no chronology supplied/i);
});

test('the RFI Answer renders the question and an explicitly-empty answer until one is recorded', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token);
  const res = await makeDedicated(token, 'rfi_answer', {
    question: 'What is the current disposition of forces near the eastern checkpoint?',
  });
  assert.equal(res.status, 201);
  const product = await res.json();
  assert.equal(product.type, 'rfi_answer');
  const headings = product.sections.map((s: { heading: string }) => s.heading);
  for (const h of ['Question', 'Answer', 'Supporting reporting', 'Assumptions and caveats']) {
    assert.ok(headings.includes(h), `an RFI answer should carry "${h}"`);
  }
  const answer = product.sections.find((s: { heading: string }) => s.heading === 'Answer');
  assert.match(answer.content, /intentionally empty/i);
});

test('a malformed timeline entry is rejected with the offending field named', async () => {
  const token = await login('usr_operator_dev');
  const res = await makeDedicated(token, 'incident_report', {
    question: 'Incident with a bad timeline.',
    timeline: [{ at: 'not-a-date', what: '' }],
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'timeline[0].at'));
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'timeline[0].what'));
});

test('a review records the stated confidence and the alternatives considered', async () => {
  const token = await login('usr_operator_dev');
  const product = await makeProduct(token, 'daily_sitrep');
  const res = await fetch(`${base}/products/${product.id}/review`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      note: 'Confidence and alternatives recorded.',
      confidence: {
        level: 'medium',
        rationale: 'Two accounts agree; neither is independently corroborated.',
      },
      alternatives: {
        considered: ['A single event relayed by two senders.', 'A routine movement misread.'],
        would_distinguish: 'An independent observation from a second sensor.',
      },
    }),
  });
  assert.equal(res.status, 200);
  const reviewed = await res.json();
  assert.equal(reviewed.confidence.level, 'medium');
  assert.equal(reviewed.confidence.rationale.length > 0, true);
  assert.equal(reviewed.alternatives.considered.length, 2);
  assert.match(reviewed.alternatives.would_distinguish, /second sensor/i);
});

test('a confidence without a rationale is refused', async () => {
  const token = await login('usr_operator_dev');
  const product = await makeProduct(token, 'daily_sitrep');
  const res = await fetch(`${base}/products/${product.id}/review`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ note: 'ok', confidence: { level: 'high' } }),
  });
  assert.equal(res.status, 422);
  const problem = await res.json();
  assert.ok(problem.errors.some((e: { field: string }) => e.field === 'confidence.rationale'));
});

test('the exported product carries the recorded confidence and alternatives', async () => {
  const token = await login('usr_operator_dev');
  const product = await makeProduct(token, 'daily_sitrep');
  await fetch(`${base}/products/${product.id}/review`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      note: 'Recorded for export.',
      confidence: { level: 'low', rationale: 'Single, uncorroborated source.' },
      alternatives: { considered: ['An alternative reading of the same account.'] },
    }),
  });
  const res = await fetch(`${base}/products/${product.id}/export?format=markdown`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const md = await res.text();
  assert.match(md, /## Confidence/);
  assert.match(md, /Single, uncorroborated source\./);
  assert.match(md, /## Alternatives considered/);
  assert.match(md, /An alternative reading of the same account\./);
});
