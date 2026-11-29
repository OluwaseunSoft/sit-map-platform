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

const HEADER =
  'source_category,original_text,sender,event_time,layer,criticality,classification,reliability,credibility';

async function importSheet(token: string, sheet: string, dryRun = false) {
  return fetch(`${base}/reports/import-excel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sheet, dry_run: dryRun }),
  });
}

test('a valid sheet imports every row as a pending, unplaced report', async () => {
  const token = await login('usr_operator_dev');
  const run = Math.random();
  const sheet = [
    HEADER,
    `field_report,Account one ${run},src-a-${run},2026-11-24T07:10:00Z,training-libya,priority,INTERNAL,C,3`,
    `field_report,Account two ${run},src-b-${run},2026-11-24T08:10:00Z,training-libya,routine,INTERNAL,D,4`,
  ].join('\n');

  const res = await importSheet(token, sheet);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('X-Audit-Id'));
  const body = await res.json();

  assert.equal(body.dry_run, false);
  assert.equal(body.imported, 2);
  assert.equal(body.failed, 0);
  assert.deepEqual(body.header, HEADER.split(','));

  const good = body.rows.find((r: { outcome: string; report_id?: string }) => r.outcome === 'imported');
  assert.ok(good.report_id);

  // The imported report is pending and unplaced, exactly like manual intake.
  const read = await fetch(`${base}/reports/${good.report_id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const report = await read.json();
  assert.equal(report.status, 'pending');
  assert.equal(report.location.kind, 'unplaced');
});

test('a bad row does not discard the good ones (per-row recovery)', async () => {
  const token = await login('usr_operator_dev');
  const run = Math.random();
  const sheet = [
    HEADER,
    `field_report,Good row ${run},src-good-${run},2026-11-24T09:10:00Z,training-libya,priority,INTERNAL,C,3`,
    `not_a_category,Bad category ${run},src-bad-${run},2026-11-24T09:20:00Z,training-libya,priority,INTERNAL,C,3`,
    `field_report,Missing grade ${run},src-missing-${run},2026-11-24T09:30:00Z,training-libya,priority,INTERNAL,X,9`,
  ].join('\n');

  const res = await importSheet(token, sheet);
  const body = await res.json();

  assert.equal(body.imported, 1);
  assert.equal(body.failed, 2);
  const failures = body.rows.filter((r: { outcome: string }) => r.outcome === 'failed');
  for (const f of failures) {
    assert.ok(Array.isArray(f.errors) && f.errors.length > 0);
    assert.ok(f.errors[0].field);
  }
});

test('a dry run validates every row without writing anything', async () => {
  const token = await login('usr_operator_dev');
  const run = Math.random();
  const sheet = [HEADER, `field_report,Dry run row ${run},src-dry-${run},2026-11-24T10:10:00Z,training-libya,priority,INTERNAL,C,3`].join('\n');

  const res = await importSheet(token, sheet, true);
  const body = await res.json();
  assert.equal(body.dry_run, true);
  assert.equal(body.imported, 0);
  assert.equal(body.failed, 0);
  const row = body.rows[0];
  assert.equal(row.outcome, 'validated');
  assert.equal(row.report_id, undefined);

  // Nothing was written: the register does not contain that source.
  const list = await fetch(`${base}/reports?q=Dry run row ${run}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const items = (await list.json()).items;
  assert.equal(items.length, 0);
});

test('a formula-like cell is refused (values only, no execution surface)', async () => {
  const token = await login('usr_operator_dev');
  const run = Math.random();
  const sheet = [
    HEADER,
    `field_report,=HYPERLINK("http://evil") ${run},src-formula-${run},2026-11-24T11:10:00Z,training-libya,priority,INTERNAL,C,3`,
  ].join('\n');

  const res = await importSheet(token, sheet);
  const body = await res.json();
  assert.equal(body.imported, 0);
  assert.equal(body.failed, 1);
  assert.match(body.rows[0].errors[0].message, /values-only/i);
});

test('a sheet missing a required column is rejected outright', async () => {
  const token = await login('usr_operator_dev');
  const sheet = ['original_text,sender', 'Something,src-a'].join('\n');
  const res = await importSheet(token, sheet);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('an import cannot create a report in a layer outside the caller scope', async () => {
  const token = await login('usr_operator_dev');
  const run = Math.random();
  const sheet = [
    HEADER,
    `field_report,Out of scope ${run},src-oos-${run},2026-11-24T12:10:00Z,some-other-layer,priority,INTERNAL,C,3`,
  ].join('\n');

  const res = await importSheet(token, sheet);
  const body = await res.json();
  assert.equal(body.imported, 0);
  assert.equal(body.failed, 1);
});

test('a viewer cannot import reports', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await importSheet(viewer, [HEADER, 'field_report,X,s,2026-11-24T00:00:00Z,training-libya,priority,INTERNAL,C,3'].join('\n'));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('a quoted field containing a comma parses as one value', async () => {
  const token = await login('usr_operator_dev');
  const run = Math.random();
  const sheet = [
    HEADER,
    `field_report,"Two vehicles, one truck ${run}",src-comma-${run},2026-11-24T13:10:00Z,training-libya,priority,INTERNAL,C,3`,
  ].join('\n');

  const res = await importSheet(token, sheet);
  const body = await res.json();
  assert.equal(body.imported, 1);
});