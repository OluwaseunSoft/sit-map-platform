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

async function makeRun(token: string, sourceIds: string[]) {
  const res = await fetch(`${base}/workflow-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title: `Run ${Math.random()}`, source_report_ids: sourceIds }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const ALL_STAGES = [
  'source_preservation',
  'field_extraction',
  'classification',
  'entity_mentions',
  'reliability_credibility',
  'location_review',
  'correlation',
  'analysis',
];

async function runStage(token: string, runId: string, stage: string) {
  return fetch(`${base}/workflow-runs/${runId}/stages/${stage}/run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
}

test('a run pins its sources and starts with eight pending stages', async () => {
  const token = await login('usr_operator_dev');
  const src = await makeReport(token);
  const run = await makeRun(token, [src.id]);

  assert.equal(run.stages.length, 8);
  assert.deepEqual(run.stages.map((s: { stage_id: string }) => s.stage_id), ALL_STAGES);
  assert.equal(run.stages.every((s: { status: string }) => s.status === 'pending'), true);
  assert.deepEqual(run.pinned_sources, [{ report_id: src.id, revision: 1 }]);
  assert.equal(run.stale, false);
});

test('a run requires at least one source', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/workflow-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title: 'Empty', source_report_ids: [] }),
  });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('stages must run in order', async () => {
  const token = await login('usr_operator_dev');
  const src = await makeReport(token);
  const run = await makeRun(token, [src.id]);

  const res = await runStage(token, run.id, 'classification'); // stage 3, skipping 1 and 2
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'stage_out_of_order');
});

test('a stage saves its output and provenance; only analysis is AI-eligible', async () => {
  const token = await login('usr_operator_dev');
  const src = await makeReport(token);
  const run = await makeRun(token, [src.id]);

  const res = await runStage(token, run.id, 'source_preservation');
  assert.equal(res.status, 200);
  const body = await res.json();
  const stage = body.stages.find((s: { stage_id: string }) => s.stage_id === 'source_preservation');
  assert.equal(stage.status, 'complete');
  assert.equal(stage.output.used_ai, false);
  assert.equal(stage.attempts.length, 1);
  assert.equal(stage.attempts[0].outcome, 'success');
});

test('running every stage in order completes the run', async () => {
  const token = await login('usr_operator_dev');
  const a = await makeReport(token);
  const b = await makeReport(token);
  const run = await makeRun(token, [a.id, b.id]);

  let last: any;
  for (const stage of ALL_STAGES) {
    const res = await runStage(token, run.id, stage);
    assert.equal(res.status, 200, `stage ${stage} should succeed`);
    last = await res.json();
  }
  assert.equal(last.status, 'complete');
  assert.equal(last.stages.every((s: { status: string }) => s.status === 'complete'), true);
  // analysis must still never claim AI until WS-10 is wired
  const analysis = last.stages.find((s: { stage_id: string }) => s.stage_id === 'analysis');
  assert.equal(analysis.output.used_ai, false);
  assert.equal(last.product_versions[0].version, 1);
  assert.match(last.product_versions[0].summary, /pinned source/);

  const reviewer = await login('usr_reviewer_dev');
  const update = (action: string, actor: string, body: object) =>
    fetch(`${base}/workflow-runs/${run.id}/product/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${actor}` },
      body: JSON.stringify(body),
    });
  const approval = { version: 1, note: 'Reviewed pinned material.' };
  assert.equal((await update('approval', token, approval)).status, 403);
  const approved = await update('approval', reviewer, approval);
  assert.equal(approved.status, 200);
  const publication = (await approved.json()).product_versions[0].approval;
  assert.equal(publication.reviewer, 'usr_reviewer_dev');
  const retry = await update('approval', reviewer, { ...approval, note: 'Retry' });
  assert.deepEqual((await retry.json()).product_versions[0].approval, publication);
  const revised = await update('revisions', token, { version: 1, summary: 'Revised workflow findings.' });
  assert.equal(revised.status, 201);
  const { product_versions: versions } = await revised.json();
  assert.deepEqual(versions[0].approval, publication);
  assert.equal(versions[1].version, 2);
  assert.equal(versions[1].approval, undefined);
  assert.equal((await update('approval', reviewer, approval)).status, 409);
});

test('a pinned source moving makes the run stale and blocks stage execution', async () => {
  const token = await login('usr_operator_dev');
  const src = await makeReport(token);
  const run = await makeRun(token, [src.id]);

  // Advance the pinned source from revision 1 to 2.
  const amend = await fetch(`${base}/reports/${src.id}/anchor`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      anchor: { kind: 'town', place_name: 'Ajdabiya', country: 'Libya', precision_m: 8000 },
      basis_note: 'Refined town-level estimate.',
    }),
  });
  assert.equal((await amend.json()).revision, 2);

  const read = await fetch(`${base}/workflow-runs/${run.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const stale = await read.json();
  assert.equal(stale.stale, true);
  assert.ok(stale.stale_reasons.length > 0);

  const res = await runStage(token, run.id, 'source_preservation');
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'stale_evidence');
});

test('the store marks a temporary failure retryable and a permanent one not retryable', async () => {
  const { WorkflowStore } = await import('../store/workflowStore.ts');
  const store = new WorkflowStore();
  const run = store.create('t', [{ report_id: 'rep_000000000000000000000001', revision: 1 }]);

  const failedTemp = store.executeStage(run.id, 'source_preservation', () => ({
    output: { summary: '', produced_at: new Date().toISOString(), used_ai: false },
    outcome: 'temporary_failure',
    error: 'Transient upstream timeout.',
  }))!;
  const tempStage = failedTemp.stages[0];
  assert.equal(tempStage.status, 'failed');
  assert.equal(tempStage.retryable, true);
  assert.equal(failedTemp.status, 'failed');

  // A retry succeeds and clears the retryable marker.
  const retried = store.executeStage(run.id, 'source_preservation', () => ({
    output: { summary: 'ok', produced_at: new Date().toISOString(), used_ai: false },
    outcome: 'success',
  }))!;
  assert.equal(retried.stages[0].status, 'complete');
  assert.equal(retried.stages[0].retryable, undefined);
  assert.equal(retried.stages[0].attempts.length, 2);

  // A permanent failure is recorded as non-retryable.
  const permRun = store.create('p', [{ report_id: 'rep_000000000000000000000002', revision: 1 }]);
  const perm = store.executeStage(permRun.id, 'field_extraction', () => ({
    output: { summary: '', produced_at: new Date().toISOString(), used_ai: false },
    outcome: 'permanent_failure',
    error: 'Malformed source.',
  }))!;
  assert.equal(perm.stages[1].retryable, false);
});

test('an unknown stage is rejected as a validation error', async () => {
  const token = await login('usr_operator_dev');
  const src = await makeReport(token);
  const run = await makeRun(token, [src.id]);
  const res = await runStage(token, run.id, 'not_a_stage');
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('a viewer cannot create runs', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await fetch(`${base}/workflow-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewer}` },
    body: JSON.stringify({ title: 'Nope', source_report_ids: ['rep_000000000000000000000001'] }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});
