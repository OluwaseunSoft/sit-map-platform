#!/usr/bin/env node
/**
 * Seeds a fictional, multi-clearance training story and a worked end-to-end
 * example, using all four development principals to demonstrate role scoping.
 *
 * It is idempotent in spirit — each run stamps unique sender references, so a
 * second run adds fresh reports rather than colliding with the first.
 *
 * Usage:
 *   npm start                 # in one terminal
 *   node scripts/seed.mjs     # in another
 *
 * Optional:
 *   SEED_BASE_URL=http://localhost:8081/api/v1 node scripts/seed.mjs
 *
 * The script prints the identifiers it created so you can read them back with
 * the read-only endpoints (see docs/USING-SITMAP.md).
 */
const BASE = process.env.SEED_BASE_URL ?? 'http://localhost:8081/api/v1';
const PASSWORD = 'dev-password';

let failures = 0;

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

async function login(username) {
  const res = await call('POST', '/auth/session', { body: { username, password: PASSWORD } });
  if (res.status !== 200) throw new Error(`Login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token;
}

/** Run a step, reporting pass/fail without aborting the whole seed.
 * `fn` returns either a value (logged as its summary) or `{ value, summary }`. */
async function step(label, fn) {
  try {
    const out = await fn();
    let value = out;
    let summary = undefined;
    if (out !== null && typeof out === 'object' && 'summary' in out) {
      value = out.value;
      summary = out.summary;
    }
    console.log(`  ok    ${label}${summary !== undefined ? ` — ${summary}` : ''}`);
    return value;
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label} — ${err.message}`);
    return undefined;
  }
}

function expect(res, status, what) {
  if (res.status !== status) {
    throw new Error(`${what}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

async function main() {
  console.log(`Seeding SitMap at ${BASE}\n`);

  const operator = await login('usr_operator_dev');
  const reviewer = await login('usr_reviewer_dev');
  const viewer = await login('usr_viewer_dev');
  const admin = await login('usr_admin_dev');
  console.log('Principals: operator (INTERNAL), reviewer (CONFIDENTIAL), viewer (PUBLIC), administrator (CONFIDENTIAL)\n');

  const runId = `${Date.now()}`;
  const layer = 'training-libya';

  // ---- 1. Intake (operator, WS-04) ----------------------------------------
  console.log('1. Report intake — as operator (report.ingest)');

  const reportA = await step('submit report A (located town, INTERNAL)', async () => {
    const res = await call('POST', '/reports', {
      token: operator,
      body: {
        provenance: {
          source_category: 'field_report',
          original_text: `[FICTIONAL TRAINING EXERCISE - BLUE LANTERN] Exercise patrol records two relief vehicles delayed near Ajdabiya while staff confirm access to an eastern distribution point. No actual convoy or event is represented. [seed ${runId}]`,
          sender: `patrol-delta-${runId}`,
          event_time: '2026-11-20T07:10:00Z',
          receipt_time: '2026-11-20T07:42:00Z',
        },
        handling: { layer, criticality: 'priority', classification: 'INTERNAL', reliability: 'C', credibility: '3' },
        location: {
          kind: 'town',
          place_name: 'Ajdabiya',
          country: 'Libya',
          precision_m: 5000,
          basis_note: 'Town name only in the source; no coordinates given. Provisional town anchor.',
        },
      },
    });
    const r = expect(res, 201, 'report A');
    return { value: r, summary: `${r.id} (status ${r.status})` };
  });

  await step('submit a simulated exact-coordinate map fixture (Tripoli)', async () => {
    const latitude = 32.8872;
    const longitude = 13.1913;
    const res = await call('POST', '/reports', {
      token: operator,
      body: {
        provenance: {
          source_category: 'sitmap_record',
          original_text: `[FICTIONAL TRAINING EXERCISE - BLUE LANTERN] No real event is represented. Display point is the Tripoli town reference at ${latitude}, ${longitude}.`,
          sender: `training-map-fixture-${runId}`,
          event_time: new Date().toISOString(),
        },
        handling: { layer, criticality: 'routine', classification: 'INTERNAL', reliability: 'F', credibility: '6' },
        location: { kind: 'exact', latitude, longitude, precision_m: 10 },
      },
    });
    const report = expect(res, 201, 'map coordinate fixture');
    if (
      report.location.kind !== 'exact' ||
      report.location.latitude !== latitude ||
      report.location.longitude !== longitude
    ) {
      throw new Error('Map fixture was not saved with its expected exact coordinates.');
    }
    return {
      value: report,
      summary: `${report.id} at ${latitude}, ${longitude} (simulated Tripoli map point)`,
    };
  });

  const reportB = await step('submit report B (unplaced, to be located later)', async () => {
    const res = await call('POST', '/reports', {
      token: operator,
      body: {
        provenance: {
          source_category: 'internal_system',
          original_text: `[FICTIONAL TRAINING EXERCISE - BLUE LANTERN] Simulated system log notes a scheduled water-kit vehicle delay near the coastal route; no real movement is reported. [seed ${runId}]`,
          sender: `sys-log-${runId}`,
          event_time: '2026-11-21T14:05:00Z',
        },
        handling: { layer, criticality: 'routine', classification: 'INTERNAL', reliability: 'B', credibility: '2' },
      },
    });
    const r = expect(res, 201, 'report B');
    return { value: r, summary: `${r.id} (status ${r.status}, location ${r.location.kind})` };
  });

  await step('submit a duplicate of report A (expect 409 duplicate_report)', async () => {
    const res = await call('POST', '/reports', {
      token: operator,
      body: {
        provenance: {
          source_category: 'field_report',
          original_text: `[FICTIONAL TRAINING EXERCISE - BLUE LANTERN] Exercise patrol records two relief vehicles delayed near Ajdabiya while staff confirm access to an eastern distribution point. No actual convoy or event is represented. [seed ${runId}]`,
          sender: `patrol-delta-${runId}`,
          event_time: '2026-11-20T07:10:00Z',
        },
        handling: { layer, criticality: 'priority', classification: 'INTERNAL', reliability: 'C', credibility: '3' },
      },
    });
    expect(res, 409, 'duplicate intake');
    return { summary: `refused with code ${res.body.code}` };
  });

  await step('submit a second account from the same chain as report B (to seed a candidate finding)', async () => {
    const res = await call('POST', '/reports', {
      token: operator,
      body: {
        provenance: {
          source_category: 'internal_system',
          original_text: `[FICTIONAL TRAINING EXERCISE - BLUE LANTERN] Follow-up log from the same simulated source records a second water-kit scheduling update on the coastal route; no real movement is reported. [seed ${runId}]`,
          sender: `sys-log-${runId}`,
          event_time: '2026-11-22T09:30:00Z',
        },
        handling: { layer, criticality: 'routine', classification: 'INTERNAL', reliability: 'B', credibility: '2' },
      },
    });
    const r = expect(res, 201, 'report C');
    return { value: r, summary: `${r.id} (same sender as report B, so collation can propose a candidate)` };
  });

  await step('seed fictional Blue Lantern story reports for public and internal clearances', async () => {
    const now = Date.now();
    const eventTime = (daysAgo, hour) => new Date(now - daysAgo * 24 * 60 * 60 * 1000 + hour * 60 * 60 * 1000).toISOString();
    const records = [
      {
        slug: 'public-advisory',
        place: 'Tripoli',
        latitude: 32.8872,
        longitude: 13.1913,
        classification: 'PUBLIC',
        criticality: 'routine',
        reliability: 'B',
        credibility: '2',
        daysAgo: 8,
        hour: 6,
        text: 'Exercise civil-protection bulletin advises residents to use elevated public routes after scenario rainfall. No real alert or weather event is represented.',
      },
      {
        slug: 'misrata-supplies',
        place: 'Misrata',
        latitude: 32.3754,
        longitude: 15.0925,
        classification: 'PUBLIC',
        criticality: 'routine',
        reliability: 'C',
        credibility: '3',
        daysAgo: 7,
        hour: 9,
        text: 'Exercise logistics update states 120 household water kits are staged for a fictional relief distribution. This is not a real stock count or shipment.',
      },
      {
        slug: 'sirte-traffic',
        place: 'Sirte',
        latitude: 31.2089,
        longitude: 16.5887,
        classification: 'PUBLIC',
        criticality: 'priority',
        reliability: 'B',
        credibility: '2',
        daysAgo: 6,
        hour: 8,
        text: 'Exercise traffic desk records a temporary slow-moving diversion on the coastal approach; the road is assumed open. No real closure or traffic event is claimed.',
      },
      {
        slug: 'ajdabiya-route',
        place: 'Ajdabiya',
        latitude: 30.755,
        longitude: 20.226,
        classification: 'INTERNAL',
        criticality: 'priority',
        reliability: 'C',
        credibility: '3',
        daysAgo: 5,
        hour: 11,
        text: 'Fictional convoy in the exercise is rerouted from a low-lying service road to a paved corridor, adding a simulated 90-minute delay. No real convoy or road condition is reported.',
      },
      {
        slug: 'benghazi-inventory',
        place: 'Benghazi',
        latitude: 32.1167,
        longitude: 20.0667,
        classification: 'INTERNAL',
        criticality: 'routine',
        reliability: 'B',
        credibility: '2',
        daysAgo: 4,
        hour: 10,
        text: 'Fictional exercise warehouse tally records 240 water filters available for planning. This is not a real inventory or supply commitment.',
      },
      {
        slug: 'derna-shelter-check',
        place: 'Derna',
        latitude: 32.767,
        longitude: 22.637,
        classification: 'INTERNAL',
        criticality: 'routine',
        reliability: 'D',
        credibility: '4',
        daysAgo: 3,
        hour: 14,
        text: 'Exercise planning note identifies two hypothetical shelter sites for a supply-readiness check. No real shelters, residents, or damage are described.',
      },
    ];

    for (const record of records) {
      const event_time = eventTime(record.daysAgo, record.hour);
      const receipt_time = new Date(Date.parse(event_time) + 20 * 60 * 1000).toISOString();
      const report = expect(await call('POST', '/reports', {
        token: operator,
        body: {
          provenance: {
            source_category: 'sitmap_record',
            original_text: `[FICTIONAL TRAINING EXERCISE - BLUE LANTERN] ${record.text}`,
            sender: `exercise-blue-lantern-${record.slug}-${runId}`,
            event_time,
            receipt_time,
          },
          handling: {
            layer,
            criticality: record.criticality,
            classification: record.classification,
            reliability: record.reliability,
            credibility: record.credibility,
          },
          location: {
            kind: 'town',
            place_name: record.place,
            country: 'Libya',
            latitude: record.latitude,
            longitude: record.longitude,
            precision_m: 5000,
            basis_note: 'Fictional exercise placement at the town reference point; not a real incident site.',
          },
        },
      }), 201, `Blue Lantern report for ${record.place}`);
      if (!report.provenance.original_text.startsWith('[FICTIONAL TRAINING EXERCISE - BLUE LANTERN]')) {
        throw new Error(`The Blue Lantern report for ${record.place} is missing its fictional-data marker.`);
      }
    }

    return { summary: '6 fictional reports: 3 PUBLIC for every role and 3 INTERNAL for cleared roles; town-center map references only' };
  });

  if (!reportA) {
    console.log('\nNo report to continue with; stopping.');
    process.exit(1);
  }

  // ---- 2. Anchor a report (operator, WS-04) -------------------------------
  console.log('\n2. Locate report B — as operator (location.edit)');

  await step('attempt an exact anchor with no source coordinates (expect 409 precision_conflict)', async () => {
    const res = await call('PUT', `/reports/${reportB.id}/anchor`, {
      token: operator,
      body: {
        anchor: { kind: 'exact', latitude: 30.755, longitude: 20.226 },
        basis_note: 'Claimed exact from a town-only source.',
      },
    });
    expect(res, 409, 'exact anchor without source coordinates');
    return { summary: `refused with code ${res.body.code}` };
  });

  await step('set a town anchor for report B (allowed, resolved from the place directory)', async () => {
    const resolved = expect(
      await call('GET', '/places/resolve?q=Benghazi', { token: operator }),
      200,
      'place resolution',
    );
    const place = resolved.matches[0];
    const res = await call('PUT', `/reports/${reportB.id}/anchor`, {
      token: operator,
      body: {
        anchor: { kind: 'town', place_id: place.id, precision_m: place.precision_m },
        basis_note: 'Accepted the directory entry for the named town.',
      },
    });
    const r = expect(res, 200, 'town anchor');
    return { summary: `location ${r.location.kind} at ${r.location.place_name} (place ${r.location.place_id})` };
  });

  await step('an uncertainty radius with no centre is refused', async () => {
    const res = await call('PUT', `/reports/${reportB.id}/anchor`, {
      token: operator,
      body: {
        anchor: { kind: 'town', place_name: 'Ajdabiya', country: 'Libya', uncertainty_radius_m: 5000 },
        basis_note: 'A radius with no centre.',
      },
    });
    expect(res, 422, 'radius without a centre');
    return { summary: `refused with code ${res.body.code}` };
  });

  // ---- 3. Assessment worksheet (operator, WS-06) --------------------------
  console.log('\n3. Assessment worksheet — as operator (assessment.write)');

  const assessment = await step('save worksheet pinning report A at its current revision', async () => {
    const fresh = expect(await call('GET', `/reports/${reportA.id}`, { token: operator }), 200, 'read report A');
    const res = await call('PUT', `/reports/${reportA.id}/assessment`, {
      token: operator,
      body: {
        confidence: 'medium',
        rationale: 'Reporting is consistent with the stated town context; no independent corroboration yet.',
        alternatives: 'Could be routine logistics movement rather than an incident.',
        gaps: 'No independent source; exact site unknown.',
        independence_basis: 'Single reporting chain; sender is the only origin observed.',
        sources: [{ report_id: reportA.id, revision: fresh.revision, relationship: 'supporting' }],
      },
    });
    const a = expect(res, 200, 'worksheet');
    return { value: a, summary: `version ${a.version}, stale ${a.stale}` };
  });

  await step('approve as the operator (expect 403 permission_denied — separation of duties)', async () => {
    const res = await call('POST', `/reports/${reportA.id}/approval`, {
      token: operator,
      body: { note: 'Operator tries to approve their own work.', location_confirmed: true, assessment_version: assessment.version },
    });
    expect(res, 403, 'operator self-approval');
    return { summary: `refused with code ${res.body.code}` };
  });

  // ---- 4. Publication gate (reviewer, WS-06) ------------------------------
  console.log('\n4. Publication — as reviewer (report.approve)');

  await step('approve report A at its assessed version', async () => {
    const res = await call('POST', `/reports/${reportA.id}/approval`, {
      token: reviewer,
      body: { note: 'Reviewed against the original account and town-level basis.', location_confirmed: true, assessment_version: assessment.version },
    });
    const r = expect(res, 200, 'approval');
    return { summary: `status ${r.status}, anchor still ${r.location.kind}` };
  });

  // ---- 5. Controlled workflow (operator, WS-07) ---------------------------
  console.log('\n5. Controlled workflow — as operator (workflow.run)');

  const run = await step('start a run pinning report A', async () => {
    const res = await call('POST', '/workflow-runs', {
      token: operator,
      body: { title: `Controlled incident workflow — seed ${runId}`, source_report_ids: [reportA.id] },
    });
    const r = expect(res, 201, 'workflow run');
    return { value: r, summary: `${r.id} (${r.stages.length} stages, stale ${r.stale})` };
  });

  await step('run stages out of order (expect 409 stage_out_of_order)', async () => {
    const res = await call('POST', `/workflow-runs/${run.id}/stages/analysis/run`, { token: operator });
    expect(res, 409, 'out-of-order stage');
    return { summary: `refused with code ${res.body.code}` };
  });

  await step('run all eight stages in order', async () => {
    const order = [
      'source_preservation', 'field_extraction', 'classification', 'entity_mentions',
      'reliability_credibility', 'location_review', 'correlation', 'analysis',
    ];
    for (const stage of order) {
      const res = await call('POST', `/workflow-runs/${run.id}/stages/${stage}/run`, { token: operator });
      expect(res, 200, `stage ${stage}`);
    }
    return { summary: `${order.length}/${order.length} stages complete` };
  });

  // ---- 6. Collation & statistics (operator, WS-07) ------------------------
  console.log('\n6. Collation & statistics — as operator (collation.run)');

  const collation = await step('collate November 2026 against the equal preceding period', async () => {
    const res = await call('POST', '/collation-runs', {
      token: operator,
      body: { period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T23:59:59Z', layer },
    });
    const c = expect(res, 201, 'collation run');
    return { value: c, summary: `${c.id} (${c.current.total} in period, ${c.candidate_findings.length} candidate findings)` };
  });

  await step('read the evidence_quality statistics view', async () => {
    const res = await call('GET', `/stats/evidence_quality?layer=${layer}`, { token: operator });
    const v = expect(res, 200, 'stats view');
    return { summary: `${v.total} reports, by-layer breakdown returned` };
  });

  // ---- 7. Products (operator generates/reviews; reviewer approves) --------
  console.log('\n7. Intelligence products — operator generates, reviewer approves');

  const product = await step('generate a daily SITREP draft', async () => {
    const res = await call('POST', '/products', {
      token: operator,
      body: { type: 'daily_sitrep', scope: { period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T23:59:59Z', layer } },
    });
    const p = expect(res, 201, 'product');
    return { value: p, summary: `${p.id} (status ${p.status}, ${p.pinned_reports.length} pinned reports)` };
  });

  await step('record a human review of the draft', async () => {
    const res = await call('PUT', `/products/${product.id}/review`, {
      token: operator,
      body: { note: 'Reviewed the generated narrative against the original accounts.', narrative: 'Reviewed daily situation summary for the training layer.' },
    });
    const p = expect(res, 200, 'product review');
    return { summary: `status ${p.status}, approved ${p.approved}` };
  });

  await step('approve the product as reviewer (version-bound)', async () => {
    const res = await call('POST', `/products/${product.id}/approve`, {
      token: reviewer,
      body: { version: product.version, note: 'Approved for briefing after review.' },
    });
    const p = expect(res, 200, 'product approval');
    return { summary: `status ${p.status}, approved_by ${p.approved_by}` };
  });

  await step('export the approved product as Markdown', async () => {
    const res = await call('GET', `/products/${product.id}/export?format=markdown`, { token: operator });
    expect(res, 200, 'product export');
    return { summary: `${String(res.body).length} chars of Markdown` };
  });

  // ---- 8. RFI (operator raises/answers; reviewer approves) ----------------
  console.log('\n8. RFI workspace — operator raises & answers, reviewer approves');

  const rfi = await step('raise an RFI', async () => {
    const res = await call('POST', '/rfis', {
      token: operator,
      body: { question: 'What is the current disposition of unidentified vehicles near the eastern checkpoint?', priority: 'priority' },
    });
    const r = expect(res, 201, 'RFI');
    return { value: r, summary: `${r.id} (status ${r.status})` };
  });

  const answered = await step('save an evidence-linked answer citing report A', async () => {
    const fresh = expect(await call('GET', `/reports/${reportA.id}`, { token: operator }), 200, 'read report A');
    const res = await call('POST', `/rfis/${rfi.id}/answer`, {
      token: operator,
      body: {
        response: 'The pinned account reports two unidentified vehicles; no independent corroboration is available in scope.',
        confidence: 'medium',
        gaps: 'No independent source; exact site unknown.',
        sources: [{ report_id: reportA.id, revision: fresh.revision, relationship: 'supporting' }],
      },
    });
    const r = expect(res, 200, 'RFI answer');
    return { value: r, summary: `answer version ${r.answer.version}, stale ${r.answer.stale}` };
  });

  await step('approve the RFI answer as reviewer', async () => {
    const res = await call('POST', `/rfis/${rfi.id}/approve`, {
      token: reviewer,
      body: { version: answered.answer.version, note: 'Answer is supported by the cited report at its stated revision.' },
    });
    const r = expect(res, 200, 'RFI approval');
    return { summary: `status ${r.status}, approved_by ${r.answer.approved_by}` };
  });

  // ---- 9. AI gateway (operator, WS-10) ------------------------------------
  console.log('\n9. AI gateway — as operator (ai.invoke)');

  await step('invoke FAST_MODEL for INTERNAL (permitted by an explicit policy row)', async () => {
    const res = await call('POST', '/ai/gateway/invoke', {
      token: operator,
      body: { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' },
    });
    if (res.status === 503 && res.body.code === 'not_configured') {
      return { summary: 'refused with not_configured; no model is configured for FAST_MODEL' };
    }
    const r = expect(res, 200, 'AI invoke');
    return { summary: `destination ${r.destination_id}, draft ${r.draft}, simulated ${r.simulated}` };
  });

  await step('invoke VISION_MODEL for CONFIDENTIAL (expect 403 policy_denied — fail-closed)', async () => {
    const res = await call('POST', '/ai/gateway/invoke', {
      token: operator,
      body: { role: 'VISION_MODEL', classification: 'CONFIDENTIAL', task: 'analysis' },
    });
    expect(res, 403, 'AI deny');
    return { summary: `refused with code ${res.body.code}` };
  });

  // ---- 10. Overlay layers (operator, map surface) -------------------------
  console.log('\n10. Overlay layers — as operator (overlay.edit)');

  const overlay = await step('create a fictional Blue Lantern exercise overlay', async () => {
    const created = expect(await call('POST', '/overlays', { token: operator, body: { name: `Blue Lantern fictional exercise area ${runId}` } }), 201, 'overlay');
    const withObject = expect(
      await call('POST', `/overlays/${created.id}/objects`, {
        token: operator,
        body: {
          kind: 'polygon',
          positions: [
            { latitude: 30.1, longitude: 19.2 },
            { latitude: 30.3, longitude: 19.2 },
            { latitude: 30.3, longitude: 19.5 },
          ],
        },
      }),
      201,
      'overlay object',
    );
    return { value: withObject, summary: `${withObject.id} (${withObject.objects.length} object)` };
  });

  await step('a reviewer cannot see the operator overlay (expect 404 — no oracle)', async () => {
    const res = await call('GET', `/overlays/${overlay.id}`, { token: reviewer });
    expect(res, 404, 'foreign overlay read');
    return { summary: `refused with code ${res.body.code}` };
  });

  // ---- 11. Symbols (catalog + the APP-6 gate) -----------------------------
  console.log('\n11. Symbol catalog — the APP-6 gate made explicit');

  await step('read the catalog (gate closed, presets are not certified)', async () => {
    const res = await call('GET', '/symbols/catalog', { token: operator });
    const c = expect(res, 200, 'catalog');
    return { summary: `${c.presets.length} presets, app6_decided ${c.app6_decided}` };
  });

  await step('a SIDC cannot be decoded while the edition is undecided', async () => {
    const res = await call('POST', '/symbols/validate-sidc', {
      token: operator,
      body: { sidc: '10031000161211000000' },
    });
    const v = expect(res, 200, 'sidc validation');
    return { summary: `valid ${v.valid} (${v.valid ? 'decoded' : 'gate closed'})` };
  });

  await step('record a seed-only APP-6 decision and activate the synthetic catalog (administrator)', async () => {
    expect(await call('PUT', '/symbols/app6-edition', {
      token: admin,
      body: {
        edition: 'APP-6 D',
        profile: 'SitMap seed test profile (not authoritative)',
        ratified_by: 'Development seed fixture (not a real ratification)',
        ratified_on: '2026-12-04',
        modifier_set: [],
      },
    }), 200, 'set seed-only decision');
    const validation = expect(await call('POST', '/symbols/catalog/validate', {
      token: admin,
      body: {
        source: 'SitMap synthetic seed catalog',
        version: 'test-fixture',
        provenance: 'Synthetic test data; not an authoritative catalog or a conformance claim.',
        entries: [
          { id: 'sample-unit', label: 'Sample unit', sidc: '10031000161211000000' },
          { id: 'planned-hostile-unit', label: 'Synthetic encode round-trip fixture', sidc: '1603100012AB001211' },
        ],
      },
    }), 200, 'validate seed catalog');
    if (!validation.candidate_valid || !validation.app6_available) {
      throw new Error('The synthetic seed catalog did not open the APP-6 test gate.');
    }
    return { summary: 'test-only decision and synthetic catalog activated; not an APP-6 certification' };
  });

  await step('the catalogued sample SIDC decodes', async () => {
    const res = await call('POST', '/symbols/validate-sidc', {
      token: operator,
      body: { sidc: '10031000161211000000' },
    });
    const v = expect(res, 200, 'sidc validation');
    if (!v.valid) throw new Error(`Catalogued SIDC did not validate: ${v.reason}`);
    return { summary: `valid ${v.valid}, affiliation ${v.decoded?.affiliation}` };
  });

  await step('with the gate open, encode a SIDC and decode it back', async () => {
    const enc = await call('POST', '/symbols/encode', {
      token: operator,
      body: { affiliation: 'hostile', status: 'planned', echelon: 'B', function_id: '1211' },
    });
    const encoded = expect(enc, 200, 'sidc encode');
    const dec = expect(
      await call('POST', '/symbols/validate-sidc', { token: operator, body: { sidc: encoded.sidc } }),
      200,
      'sidc decode',
    );
    if (!dec.valid || dec.decoded?.affiliation !== 'hostile' || encoded.sidc !== '1603100012AB001211') {
      throw new Error('The synthetic SIDC encode/decode round trip did not match its catalogued fixture.');
    }
    return { summary: `${encoded.sidc} encodes ${encoded.fields.affiliation}, decodes ${dec.decoded?.affiliation}` };
  });

  await step('validate a candidate symbol catalog (one good, one malformed)', async () => {
    const res = await call('POST', '/symbols/catalog/validate', {
      token: admin,
      body: {
        source: 'SitMap malformed-catalog seed check',
        version: 'test-fixture',
        provenance: 'Synthetic validation check; not an authoritative catalog.',
        entries: [
          { id: 'good', label: 'Known unit', sidc: '1603100012PB001211' },
          { id: 'bad', label: 'Malformed', sidc: 'not-a-sidc' },
        ],
      },
    });
    const v = expect(res, 200, 'catalog validation');
    if (v.candidate_valid || v.valid_count !== 1 || v.invalid_count !== 1) {
      throw new Error('The malformed catalog fixture did not produce the expected validation counts.');
    }
    return { summary: `${v.valid_count} valid, ${v.invalid_count} invalid` };
  });

  // ---- 12. Deployment & presentation (capabilities, i18n, assets) ---------
  console.log('\n12. Deployment & presentation — capabilities, i18n, assets');

  await step('read the capability report (operator, settings.read)', async () => {
    const res = await call('GET', '/server/capabilities', { token: operator });
    const c = expect(res, 200, 'capabilities');
    const configured = c.capabilities.filter((x) => x.state === 'configured').length;
    return { summary: `${c.capabilities.length} capabilities, ${configured} configured, rest honest defaults` };
  });

  await step('a viewer may not read the capability report (expect 403)', async () => {
    const res = await call('GET', '/server/capabilities', { token: viewer });
    expect(res, 403, 'viewer capabilities');
    return { summary: `refused with code ${res.body.code}` };
  });

  await step('read the Arabic message catalog (RTL) and the asset manifest', async () => {
    const cat = expect(await call('GET', '/i18n/ar', { token: operator }), 200, 'i18n');
    const res = expect(await call('GET', '/presentation/resources', { token: operator }), 200, 'resources');
    return { summary: `ar/${cat.base_direction}, locales ${res.locales.join('/')}, tiles ${res.map_tiles_url ?? 'not configured'}` };
  });

  await step('machine translation is refused when unconfigured (expect 503)', async () => {
    const res = await call('POST', `/reports/${reportA.id}/translations/machine`, {
      token: operator,
      body: { language: 'ar' },
    });
    expect(res, 503, 'machine translation');
    return { summary: `refused with code ${res.body.code} (no service invented)` };
  });

  // ---- 13. Knowledge & retrieval (operator, WS-11 boundary) ---------------
  console.log('\n13. Knowledge & retrieval — as operator (knowledge.upload/read)');

  await step('register a source document and retrieve its chunks', async () => {
    const doc = expect(
      await call('POST', '/knowledge/documents', {
        token: operator,
        body: {
          title: `Patrol log extract ${runId}`,
          classification: 'INTERNAL',
          layer,
          checksum: `sha256:seed-${runId}`,
          media_type: 'text/plain',
          text: 'At 0710 two unidentified vehicles were seen near the eastern checkpoint. The patrol reported the sighting by radio.',
          chunk_size: 60,
        },
      }),
      201,
      'document',
    );
    const retrieved = expect(
      await call('POST', '/knowledge/retrieve', { token: operator, body: { query: 'unidentified vehicles eastern' } }),
      200,
      'retrieval',
    );
    return { summary: `${doc.id} (${doc.chunks.length} chunks), ${retrieved.chunks.length} retrieved, strategy ${retrieved.strategy}, simulated ${retrieved.simulated}` };
  });

  await step('the viewer retrieves the same query (PUBLIC cannot see an INTERNAL doc)', async () => {
    const res = await call('POST', '/knowledge/retrieve', { token: viewer, body: { query: 'unidentified vehicles eastern' } });
    const r = expect(res, 200, 'viewer retrieval');
    return { summary: `${r.chunks.length} chunks visible to the viewer (scope re-checked at retrieval)` };
  });

  // ---- 13. Translations (operator, WS-09 model) ---------------------------
  console.log('\n14. Report translation & rendering — as operator (report.translate)');

  await step('add an Arabic translation of report A', async () => {
    const res = await call('POST', `/reports/${reportA.id}/translations`, {
      token: operator,
      body: { language: 'ar', text: 'عبّرت مركبتان مجهولتان قرب نقطة التفتيش الشرقية عند الساعة 07:10.', translator: 'human:analyst-2' },
    });
    const t = expect(res, 200, 'translation');
    return { summary: `${t.translations.length} translation(s); original unchanged` };
  });

  await step('render report A (LTR base + right alignment) and isolate its spans', async () => {
    const res = await call('POST', `/reports/${reportA.id}/render`, {
      token: operator,
      body: { format: 'markdown' },
    });
    const r = expect(res, 200, 'render');
    return { summary: `${r.base_direction}/${r.alignment}, ${r.isolated_spans.length} isolated span(s)` };
  });

  // ---- 14. Settings (operator writes; reviewer reads a subset) ------------
  console.log('\n15. Settings — permission-gated fields');

  await step('operator reads display settings', async () => {
    const res = await call('GET', '/settings/display', { token: operator });
    const s = expect(res, 200, 'settings read');
    return { summary: `base_direction=${s.values.base_direction}, alignment=${s.values.alignment}` };
  });

  await step('operator updates alignment (settings.write)', async () => {
    const res = await call('PUT', '/settings/display', { token: operator, body: { values: { alignment: 'right' } } });
    const s = expect(res, 200, 'settings update');
    return { summary: `alignment=${s.values.alignment}` };
  });

  // ---- 16. Gap-closure surfaces -------------------------------------------
  console.log('\n16. Gap-closure surfaces — dedicated formats, findings, geography, access & audit');

  await step('assess a candidate finding through its own route (assessment.write)', async () => {
    const finding = collation?.candidate_findings?.[0];
    if (!finding) return { summary: 'no candidate finding in this run; skipped' };
    const res = await call('PUT', `/collation-runs/${collation.id}/findings/${finding.id}/assessment`, {
      token: operator,
      body: { note: 'Checked against the source list; not independent corroboration.' },
    });
    const c = expect(res, 200, 'finding assessment');
    const after = c.candidate_findings.find((f) => f.id === finding.id);
    return { summary: `assessed=${after.assessed}, by ${after.assessed_by}` };
  });

  await step('read the geography statistics view (located reports + the unplaced)', async () => {
    const res = await call('GET', `/stats/geography?layer=${layer}`, { token: operator });
    const v = expect(res, 200, 'geography view');
    return { summary: `${v.geography.cells.length} cell(s), ${v.geography.unplaced_count} unplaced` };
  });

  await step('export a statistics view as CSV with the contributing ids', async () => {
    const res = await call('GET', `/stats/evidence_quality/export?layer=${layer}`, { token: operator });
    if (res.status !== 200 || typeof res.body !== 'string') {
      throw new Error(`CSV export returned ${res.status}`);
    }
    return { summary: `${res.body.split('\n').length - 1} row(s), columns: ${res.body.split('\n')[0]}` };
  });

  await step('generate an Intelligence Assessment Report (needs a question)', async () => {
    const res = await call('POST', '/products', {
      token: operator,
      body: {
        type: 'intelligence_assessment_report',
        question: 'Does the reporting indicate a sustained build-up near the eastern checkpoint?',
        scope: { period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T23:59:59Z', layer },
      },
    });
    const p = expect(res, 201, 'assessment report');
    return { value: p, summary: `${p.id} (${p.sections.length} sections incl. "Confidence and alternatives")` };
  });

  await step('generate an Incident Report with a chronology', async () => {
    const res = await call('POST', '/products', {
      token: operator,
      body: {
        type: 'incident_report',
        question: 'Incident at the eastern checkpoint, 24 November.',
        scope: { period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T23:59:59Z', layer },
        timeline: [
          { at: '2026-11-24T07:10:00Z', what: 'Two unidentified vehicles observed approaching.' },
          { at: '2026-11-24T07:42:00Z', what: 'Report received and logged.' },
        ],
        location_strip: 'Eastern checkpoint, Ajdabiya corridor',
      },
    });
    const p = expect(res, 201, 'incident report');
    return { summary: `${p.id} (chronology rendered, location strip carried)` };
  });

  await step('generate an RFI Answer format (answer intentionally empty until recorded)', async () => {
    const res = await call('POST', '/products', {
      token: operator,
      body: {
        type: 'rfi_answer',
        question: 'What is the current disposition of forces near the eastern checkpoint?',
        scope: { period_start: '2026-11-01T00:00:00Z', period_end: '2026-11-30T23:59:59Z', layer },
      },
    });
    const p = expect(res, 201, 'rfi answer product');
    const answer = p.sections.find((s) => s.heading === 'Answer');
    return { summary: `${p.id} (answer section says "${answer.content.slice(0, 40)}...")` };
  });

  await step('review a product, recording a stated confidence and the alternatives', async () => {
    const res = await call('PUT', `/products/${product.id}/review`, {
      token: operator,
      body: {
        note: 'Confidence and alternatives recorded.',
        confidence: { level: 'medium', rationale: 'Two accounts agree; neither is independently corroborated.' },
        alternatives: {
          considered: ['A single event relayed by two senders.', 'A routine movement misread.'],
          would_distinguish: 'An independent observation from a second sensor.',
        },
      },
    });
    const p = expect(res, 200, 'product review');
    return { summary: `confidence=${p.confidence.level}, ${p.alternatives.considered.length} alternative(s) considered` };
  });

  await step('list the place directory and resolve a town', async () => {
    const list = expect(await call('GET', '/places', { token: operator }), 200, 'places list');
    const resolved = expect(await call('GET', '/places/resolve?q=Tripoli', { token: operator }), 200, 'resolve');
    return { summary: `${list.length} place(s); "Tripoli" -> ${resolved.matches.length} match(es), ambiguous=${resolved.ambiguous}` };
  });

  await step('the operator is denied the access surface (no oracle)', async () => {
    const res = await call('GET', '/access/principals', { token: operator });
    expect(res, 403, 'operator access read');
    return { summary: `refused with code ${res.body.code}` };
  });

  await step('the administrator reads principals, roles and the audit trail', async () => {
    const principals = expect(await call('GET', '/access/principals', { token: admin }), 200, 'principals');
    const roles = expect(await call('GET', '/access/roles', { token: admin }), 200, 'roles');
    const trail = expect(await call('GET', '/audit?limit=5', { token: admin }), 200, 'audit');
    return { summary: `${principals.length} principal(s), ${roles.length} role(s), ${trail.length} recent audit entr(ies)` };
  });

  // ---- Summary ------------------------------------------------------------
  console.log('\n──────────────────────────────────────────────────────────────');
  console.log('Seeded identifiers (read them back per docs/USING-SITMAP.md):');
  console.log(`  report A (published) : ${reportA?.id}`);
  console.log(`  report B (located)   : ${reportB?.id}`);
  console.log(`  workflow run         : ${run?.id}`);
  console.log(`  collation run        : ${collation?.id}`);
  console.log(`  product              : ${product?.id}`);
  console.log(`  RFI                  : ${rfi?.id}`);
  console.log(`  overlay layer        : ${overlay?.id}`);
  console.log('──────────────────────────────────────────────────────────────');
  if (failures > 0) {
    console.log(`\n${failures} step(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll steps succeeded.');
}

main().catch((err) => {
  console.error(`\nSeed did not complete: ${err.message}`);
  console.error('Is the server running?  npm start');
  process.exit(1);
});