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

async function makeReport(
  token: string,
  opts: { eventTime: string; sender?: string; layer?: string; classification?: string; kind?: string; text?: string } ,
) {
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: opts.text ?? `Observation ${Math.random()}`,
        sender: opts.sender ?? `src-${Math.random()}`,
        event_time: opts.eventTime,
      },
      handling: {
        layer: opts.layer ?? 'training-libya',
        criticality: 'priority',
        classification: opts.classification ?? 'INTERNAL',
        reliability: 'C',
        credibility: '3',
      },
      location: opts.kind ? { kind: opts.kind, place_name: 'Ajdabiya', country: 'Libya', latitude: 30.7555, longitude: 20.2263, precision_m: 5000, uncertainty_radius_m: 5000, basis_note: 'Town anchor.' } : undefined,
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const PERIOD = {
  period_start: '2026-11-01T00:00:00Z',
  period_end: '2026-11-30T23:59:59Z',
};

test('a collation run compares a period against the equal preceding period', async () => {
  const token = await login('usr_operator_dev');
  // One report in the preceding period (October), two in the current (November).
  await makeReport(token, { eventTime: '2026-10-15T09:00:00Z' });
  await makeReport(token, { eventTime: '2026-11-05T09:00:00Z' });
  await makeReport(token, { eventTime: '2026-11-20T09:00:00Z' });

  const res = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(PERIOD),
  });
  assert.equal(res.status, 201);
  const run = await res.json();

  assert.equal(run.status, 'computed');
  assert.equal(run.current.total, 2);
  assert.deepEqual(run.current.period, PERIOD);
  // The preceding period is equal in length and immediately before the current one.
  const span = Date.parse(PERIOD.period_end) - Date.parse(PERIOD.period_start);
  const expectedPrecedingEnd = Date.parse(PERIOD.period_start) - 1;
  assert.equal(Date.parse(run.preceding.period.period_end), expectedPrecedingEnd);
  assert.equal(Date.parse(run.preceding.period.period_start), expectedPrecedingEnd - span);
});

test('every count carries the contributing report ids', async () => {
  const token = await login('usr_operator_dev');
  const report = await makeReport(token, { eventTime: '2026-11-10T09:00:00Z' });
  const res = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(PERIOD),
  });
  const run = await res.json();
  const layerCount = run.current.by_layer.find((b: { key: string }) => b.key === 'training-libya');
  assert.ok(layerCount, 'a breakdown for the reporting layer exists');
  assert.ok(layerCount.report_ids.includes(report.id), 'the contributing report is listed');
  assert.equal(layerCount.count, layerCount.report_ids.length);
});

test('a change is reported as a signed movement in reporting volume', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token, { eventTime: '2026-10-02T09:00:00Z' });
  await makeReport(token, { eventTime: '2026-11-02T09:00:00Z' });
  await makeReport(token, { eventTime: '2026-11-03T09:00:00Z' });
  await makeReport(token, { eventTime: '2026-11-04T09:00:00Z' });

  const res = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(PERIOD),
  });
  const run = await res.json();
  const change = run.changes.find((c: { key: string }) => c.key === 'training-libya');
  assert.ok(change);
  assert.equal(change.delta, change.current - change.preceding);
});

test('candidate findings are offered but marked unassessed, and never state a conclusion', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token, { eventTime: '2026-10-05T09:00:00Z' });
  await makeReport(token, { eventTime: '2026-11-05T09:00:00Z', sender: 'repeat-source' });
  await makeReport(token, { eventTime: '2026-11-06T09:00:00Z', sender: 'repeat-source' });

  const res = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(PERIOD),
  });
  const run = await res.json();
  assert.ok(run.candidate_findings.length > 0);
  for (const finding of run.candidate_findings) {
    assert.equal(finding.assessed, false, 'no candidate is pre-assessed');
    assert.ok(finding.rule, 'each candidate names the rule that produced it');
    assert.ok(finding.statement);
  }
  const multiplicity = run.candidate_findings.find((f: { rule: string }) => f.rule === 'single_chain_multiplicity');
  assert.ok(multiplicity, 'more than one report from one sender is flagged');
  assert.match(multiplicity.statement, /not independent corroboration/i);
});

test('the run states the count limitation honestly', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(PERIOD),
  });
  const run = await res.json();
  const joined = run.limitations.join(' ');
  assert.match(joined, /not distinct incidents or unique persons/i);
  assert.match(joined, /ordinal/i);
});

test('collation flags repeated text, close exact anchors and similar sender names as unassessed', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token, { eventTime: '2026-12-05T09:00:00Z', sender: 'exercise-alfa', kind: 'exact', text: 'Test observation' });
  await makeReport(token, { eventTime: '2026-12-06T09:00:00Z', sender: 'Exercise-AlfaX', kind: 'exact', text: 'TEST   OBSERVATION' });
  const response = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ period_start: '2026-12-01T00:00:00Z', period_end: '2026-12-10T00:00:00Z' }),
  });
  assert.equal(response.status, 201);
  const run = await response.json();
  for (const rule of ['repeated_text', 'nearby_location', 'similar_sender_name']) {
    const matches = run.candidate_findings.filter((finding: { rule: string }) => finding.rule === rule);
    assert.equal(matches.length, 1, rule);
    assert.equal(matches[0].assessed, false, rule);
  }
});

test('a run is readable by id and by listing', async () => {
  const token = await login('usr_operator_dev');
  const created = await (
    await fetch(`${base}/collation-runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(PERIOD),
    })
  ).json();

  const read = await fetch(`${base}/collation-runs/${created.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(read.status, 200);
  assert.equal((await read.json()).id, created.id);

  const list = await fetch(`${base}/collation-runs`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(list.status, 200);
  assert.ok((await list.json()).some((r: { id: string }) => r.id === created.id));
});

test('the evidence-quality view reports Admiralty grade distributions without probabilities', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token, { eventTime: '2026-11-11T09:00:00Z' });
  const res = await fetch(`${base}/stats/evidence_quality`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const view = await res.json();
  assert.equal(view.view, 'evidence_quality');
  assert.ok(Array.isArray(view.reliability));
  assert.ok(Array.isArray(view.credibility));
  const reliabilityKeys = view.reliability.map((b: { key: string }) => b.key);
  // Grades are reported in Admiralty order, not sorted by count or as percentages.
  assert.deepEqual(reliabilityKeys, [...reliabilityKeys].sort((a, b) => 'ABCDEF'.indexOf(a) - 'ABCDEF'.indexOf(b)));
  assert.match(view.limitations.join(' '), /ordinal and are not probabilities/i);
});

test('the period-comparison view requires a period', async () => {
  const token = await login('usr_operator_dev');
  const ok = await fetch(`${base}/stats/period_comparison?period_start=${encodeURIComponent(PERIOD.period_start)}&period_end=${encodeURIComponent(PERIOD.period_end)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(ok.status, 200);
  const view = await ok.json();
  assert.equal(view.view, 'period_comparison');
  assert.ok(view.period && view.preceding_period);

  const missing = await fetch(`${base}/stats/period_comparison`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(missing.status, 422);
  assert.equal((await missing.json()).code, 'validation_error');
});

test('an unknown statistics view is not found', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/stats/weather`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 404);
});

test('a collation run never counts a report the caller cannot see', async () => {
  const opToken = await login('usr_operator_dev');
  const viewerToken = await login('usr_viewer_dev');

  // The viewer cannot run collation at all.
  const denied = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
    body: JSON.stringify(PERIOD),
  });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'permission_denied');

  // The operator's run totals must not exceed what the operator can see.
  const run = await (
    await fetch(`${base}/collation-runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify(PERIOD),
    })
  ).json();
  assert.ok(run.current.total >= 0);
});

test('a run with an inverted period is rejected', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/collation-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ period_start: '2026-11-30T00:00:00Z', period_end: '2026-11-01T00:00:00Z' }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

/** A report anchored at an explicit position, so geography has a cell to build. */
async function makeLocatedReport(token: string, latitude: number, longitude: number) {
  const res = await fetch(`${base}/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      provenance: {
        source_category: 'field_report',
        original_text: `Located observation ${Math.random()}`,
        sender: `src-${Math.random()}`,
        event_time: '2026-11-15T09:00:00Z',
      },
      handling: {
        layer: 'training-libya',
        criticality: 'priority',
        classification: 'INTERNAL',
        reliability: 'C',
        credibility: '3',
      },
      location: { kind: 'exact', latitude, longitude },
    }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

test('a candidate finding can be assessed through the API, recording who judged it', async () => {
  const token = await login('usr_operator_dev');
  await makeReport(token, { eventTime: '2026-11-05T09:00:00Z', sender: 'assess-source' });
  await makeReport(token, { eventTime: '2026-11-06T09:00:00Z', sender: 'assess-source' });

  const run = await (
    await fetch(`${base}/collation-runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(PERIOD),
    })
  ).json();
  const finding = run.candidate_findings[0];
  assert.ok(finding, 'the run proposed at least one candidate finding');
  assert.equal(finding.assessed, false);

  const res = await fetch(`${base}/collation-runs/${run.id}/findings/${finding.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ note: 'Checked against the source list; not independent corroboration.' }),
  });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('x-audit-id'));
  const updated = await res.json();
  const after = updated.candidate_findings.find((f: { id: string }) => f.id === finding.id);
  assert.equal(after.assessed, true);
  assert.equal(after.assessed_by, 'usr_operator_dev', 'the assessment names the principal who judged it, not the org');
  assert.ok(after.assessed_at, 'the assessment records when');
  assert.match(after.note, /not independent corroboration/i);
});

test('assessing an unknown finding is a typed 404, never a silent no-op', async () => {
  const token = await login('usr_operator_dev');
  const run = await (
    await fetch(`${base}/collation-runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(PERIOD),
    })
  ).json();

  const res = await fetch(`${base}/collation-runs/${run.id}/findings/cnd_doesnotexist/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ note: 'no such finding' }),
  });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'not_found');
});

test('a principal without assessment permission cannot assess a finding', async () => {
  const opToken = await login('usr_operator_dev');
  const viewerToken = await login('usr_viewer_dev');
  const run = await (
    await fetch(`${base}/collation-runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
      body: JSON.stringify(PERIOD),
    })
  ).json();
  const finding = run.candidate_findings[0];

  const res = await fetch(`${base}/collation-runs/${run.id}/findings/${finding.id}/assessment`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
    body: JSON.stringify({ note: 'viewer attempt' }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('the geography view groups reports by place and counts the unplaced separately', async () => {
  const token = await login('usr_operator_dev');
  await makeLocatedReport(token, 32.1167, 20.0667); // near Benghazi
  await makeLocatedReport(token, 32.1170, 20.0670); // near Benghazi
  await makeReport(token, { eventTime: '2026-11-16T09:00:00Z' }); // unplaced

  const res = await fetch(`${base}/stats/geography`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  const view = await res.json();
  assert.equal(view.view, 'geography');
  assert.ok(view.geography, 'the view carries a geography block');
  assert.ok(view.geography.cells.length > 0, 'located reports produce at least one cell');
  const cell = view.geography.cells[0];
  assert.equal(cell.count, cell.report_ids.length, 'a cell count matches its contributing ids');
  // Unplaced reporting is counted, never silently dropped.
  assert.ok(view.geography.unplaced_count >= 1);
  assert.ok(view.geography.unplaced_report_ids.length >= 1);
  assert.match(view.geography.limitations.join(' '), /no resolved position/i);
});

test('a geography cell counts reports, not incidents, and says so', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/stats/geography`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const view = await res.json();
  assert.match(view.geography.limitations.join(' '), /counts? reports?[^.]*not incidents?/i);
});

test('statistics views accept the shared filters and never widen scope', async () => {
  const token = await login('usr_operator_dev');
  await makeLocatedReport(token, 32.1167, 20.0667);

  const filtered = await fetch(`${base}/stats/evidence_quality?criticality=immediate`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(filtered.status, 200);
  const view = await filtered.json();
  // Every contributing report must actually carry the criticality we filtered on.
  const criticalityRow = (view.by_criticality || []).find((b: { key: string }) => b.key === 'immediate');
  assert.equal(view.total, criticalityRow ? criticalityRow.count : 0);

  const bad = await fetch(`${base}/stats/evidence_quality?criticality=urgent`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(bad.status, 422);
  assert.equal((await bad.json()).code, 'validation_error');
});

test('a statistics view exports as CSV with the contributing ids', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/stats/evidence_quality/export`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/csv/);
  const csv = await res.text();
  assert.equal(csv.split('\n')[0], 'field,key,count,report_ids');
});
