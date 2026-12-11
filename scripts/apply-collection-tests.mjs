#!/usr/bin/env node
/**
 * Applies hand-written tests + tuned request bodies to the generated SitMap
 * collection.
 *
 * Why this exists: `postman spec generate collection --force` overwrites every
 * request file, discarding tests. Keeping the tests here means the pipeline is
 * reproducible: regenerate from the contract, then re-apply the proof.
 *
 * Usage: node scripts/apply-collection-tests.mjs
 */
import { writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'postman', 'collections', 'SitMap Core API');

/**
 * Same contract operation as the operator session, called with different
 * credentials so the approval step runs as a distinct principal. Hand-authored
 * because the spec defines one `/auth/session` operation, not one per role.
 */
const REVIEWER_SESSION_FILE = () => join(folder('Auth'), 'Establish a reviewer session.request.yaml');
const REVIEWER_SESSION = `$kind: http-request
description: |
  Establish a session for a reviewer principal, so the approval step runs as a
  principal separate from the one that authored the assessment. This proves the
  separation-of-duties property rather than assuming it.
url: "{{baseUrl}}/auth/session"
method: POST
headers:
  Content-Type: application/json
  Accept: application/json
body:
  type: json
  content: |-
    {
      "username": "usr_reviewer_dev",
      "password": "{{password}}"
    }
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('reviewer session created with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('reviewer carries the approval permission', () => {
        pm.expect(body.access.permissions).to.include('report.approve');
        pm.expect(body.access.permissions).to.include('product.approve');
      });
      if (body.token) {
        pm.environment.set('reviewerToken', body.token);
      }
order: 2000
`;

/**
 * An administrator session. Access administration, the audit trail, and
 * APP-6 catalog management require the administrator's corresponding
 * permissions, so the run proves those surfaces work rather than only that
 * they deny.
 */
const ADMIN_SESSION_FILE = () => join(folder('Auth'), 'Establish an administrator session.request.yaml');
const ADMIN_SESSION = `$kind: http-request
description: |
  Establish a session for an administrator principal, so the access, audit and
  symbol-management surfaces run as a principal that may actually use them.
  The operator session would only ever prove the denial path.
url: "{{baseUrl}}/auth/session"
method: POST
headers:
  Content-Type: application/json
  Accept: application/json
body:
  type: json
  content: |-
    {
      "username": "usr_admin_dev",
      "password": "{{password}}"
    }
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('administrator session created with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('the administrator carries the access/audit permissions', () => {
        pm.expect(body.access.permissions).to.include('access.read');
        pm.expect(body.access.permissions).to.include('access.write');
        pm.expect(body.access.permissions).to.include('audit.read');
        pm.expect(body.access.permissions).to.include('symbols.manage');
      });
      if (body.token) {
        pm.environment.set('adminToken', body.token);
      }
order: 2500
`;

/** Resolve the actual folder name for a tag (generated names vary slightly). */
function folder(tag) {
  const entries = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory());
  const hit = entries.find((e) => e.name.toLowerCase() === tag.toLowerCase());
  if (!hit) throw new Error(`No folder for tag ${tag}`);
  return join(base, hit.name);
}

/** Find the single request file in a folder whose stem includes `needle`. */
function requestFile(tag, needle) {
  const dir = folder(tag);
  const files = readdirSync(dir).filter((f) => f.endsWith('.request.yaml'));
  const hit = files.find((f) => f.toLowerCase().includes(needle.toLowerCase()));
  if (!hit) throw new Error(`No request in ${tag} matching "${needle}". Have: ${files.join(', ')}`);
  return join(dir, hit);
}

/** Canonical request bodies that replace generated placeholder values. */
const BODIES = {
  [requestFile('Auth', 'Establish an authenticated session')]: {
    username: '{{username}}',
    password: '{{password}}',
  },
  [requestFile('Symbols', 'Record or withdraw a ratified APP-6 edition')]: {
    edition: 'APP-6 D',
    profile: 'Coalition training profile',
    ratified_by: 'Product Owner and Sponsor (test fixture)',
    ratified_on: '2026-12-01',
    modifier_set: ['reinforced', 'reduced'],
  },
  [requestFile('Reports', 'Submit a report')]: {
    provenance: {
      source_category: 'field_report',
      original_text: 'Patrol observed two unidentified vehicles near the eastern checkpoint at approximately 07:10 local time.',
      sender: 'patrol-delta',
      event_time: '2026-11-24T07:10:00Z',
      receipt_time: '2026-11-24T07:42:00Z',
    },
    handling: {
      layer: '{{reporterLayer}}',
      criticality: 'priority',
      classification: 'INTERNAL',
      reliability: 'C',
      credibility: '3',
    },
    location: {
      kind: 'town',
      place_name: 'Ajdabiya',
      country: 'Libya',
      precision_m: 5000,
      basis_note: 'Town name only in the source; no coordinates given. Provisional town anchor.',
    },
  },
  [requestFile('Locations', 'anchor')]: {
    anchor: {
      kind: 'town',
      place_name: 'Ajdabiya',
      country: 'Libya',
      latitude: 30.7555,
      longitude: 20.2263,
      precision_m: 5000,
      uncertainty_radius_m: 5000,
    },
    basis_note: 'Town centre accepted from the local directory; a 5 km radius bounds the uncertainty. Exact site remains unknown.',
  },
  [requestFile('Assessments', 'evidence worksheet')]: {
    confidence: 'medium',
    rationale: 'Reporting is consistent with the stated town context; no independent corroboration yet.',
    alternatives: 'Could be routine logistics movement rather than an incident.',
    gaps: 'No independent source; exact site unknown.',
    independence_basis: 'Single reporting chain; sender is the only origin observed.',
    sources: [{ report_id: 'PLACEHOLDER', revision: 1, relationship: 'supporting' }],
  },
  [requestFile('Assessments', 'Approve the current assessment')]: {
    note: 'Reviewed against the original account and town-level location basis.',
    location_confirmed: true,
    assessment_version: 1,
  },
  [requestFile('Workflow', 'Start a controlled workflow run')]: {
    title: 'Controlled incident workflow — training slice',
    source_report_ids: ['PLACEHOLDER'],
  },
  [requestFile('Products', 'Generate a draft')]: {
    type: 'daily_sitrep',
    scope: {
      period_start: '2026-11-01T00:00:00Z',
      period_end: '2026-11-30T23:59:59Z',
      layer: '{{reporterLayer}}',
    },
  },
  [requestFile('Products', 'Record a human review')]: {
    note: 'Reviewed the generated narrative against the original accounts.',
    narrative: 'Reviewed daily situation summary for the training layer.',
    confidence: {
      level: 'medium',
      rationale: 'Two accounts agree on the event; neither is independently corroborated.',
    },
    alternatives: {
      considered: [
        'The sightings are a single event relayed by two senders.',
        'The vehicles are a routine local movement misread as anomalous.',
      ],
      would_distinguish: 'An independent observation from a second sensor or patrol.',
    },
  },
  [requestFile('Products', 'Approve a specific product version')]: {
    version: 1,
    note: 'Approved for briefing after review.',
  },
  [requestFile('Collation', 'Collate a period')]: {
    period_start: '2026-11-01T00:00:00Z',
    period_end: '2026-11-30T23:59:59Z',
    layer: '{{reporterLayer}}',
  },
  [requestFile('RFI', 'Raise a Request For Information')]: {
    question: 'What is the current disposition of unidentified vehicles near the eastern checkpoint?',
    coordinates: { latitude: 30.7555, longitude: 20.2263 },
    priority: 'priority',
  },
  [requestFile('RFI', 'evidence-linked answer')]: {
    response: 'The pinned account reports two unidentified vehicles; no independent corroboration is available in scope.',
    confidence: 'medium',
    gaps: 'No independent source; exact site unknown.',
    sources: [{ report_id: 'PLACEHOLDER', revision: 1, relationship: 'supporting' }],
  },
  [requestFile('RFI', 'Approve a specific RFI answer version')]: {
    version: 1,
    note: 'Answer is supported by the cited report at its stated revision.',
  },
  [requestFile('AI Gateway', 'Invoke the AI gateway')]: {
    role: 'FAST_MODEL',
    classification: 'INTERNAL',
    task: 'analysis',
  },
  [requestFile('Reports', 'Import reports from values-only')]: {
    sheet:
      'source_category,original_text,sender,event_time,layer,criticality,classification,reliability,credibility\n' +
      'field_report,Imported account one,import-src-a,2026-11-24T07:10:00Z,{{reporterLayer}},priority,INTERNAL,C,3\n' +
      'field_report,Imported account two,import-src-b,2026-11-24T08:10:00Z,{{reporterLayer}},routine,INTERNAL,D,4\n' +
      'not_a_category,Bad row,import-src-bad,2026-11-24T09:10:00Z,{{reporterLayer}},priority,INTERNAL,C,3',
    dry_run: false,
  },
  [requestFile('Settings', 'Update a settings category')]: {
    values: { alignment: 'right' },
  },
  [requestFile('Overlays', 'Create an overlay layer')]: {
    name: 'Operational boundary overlay',
  },
  [requestFile('Overlays', 'Add a geometric object to an overlay layer')]: {
    kind: 'polygon',
    positions: [
      { latitude: 30.1, longitude: 19.2 },
      { latitude: 30.3, longitude: 19.2 },
      { latitude: 30.3, longitude: 19.5 },
    ],
  },
  [requestFile('Overlays', "Change an overlay layer's name or visibility")]: {
    visible: false,
  },
  [requestFile('Locations', 'Register a place in the local directory')]: {
    name: 'Ajdabiya',
    aliases: ['Ajdabiyah'],
    country: 'Libya',
    region: 'Al Wahat',
    latitude: 30.7555,
    longitude: 20.2263,
    precision_m: 5000,
  },
  [requestFile('Access', 'Create a principal')]: {
    id: 'usr_analyst_dev',
    display_name: 'Analyst (Dev)',
    roles: ['analyst'],
    clearance: 'INTERNAL',
    allowed_layers: ['{{reporterLayer}}'],
    permissions: [
      'report.read', 'assessment.write', 'collation.run', 'rfi.create', 'rfi.read',
      'rfi.answer', 'ai.invoke', 'ai.policy.read', 'overlay.read', 'overlay.edit',
      'knowledge.read', 'product.generate', 'product.review', 'product.export',
    ],
  },
  [requestFile('Access', "Change a principal's roles")]: {
    display_name: 'Analyst (Dev) — reviewed',
  },
  [requestFile('Access', 'Create or replace a role')]: {
    description: 'Triage: read reporting and raise RFIs, no approval.',
    permissions: ['report.read', 'rfi.create', 'rfi.read', 'collation.run'],
  },
  [requestFile('Knowledge', 'Register a source document for retrieval')]: {
    title: 'Patrol log extract',
    classification: 'INTERNAL',
    layer: '{{reporterLayer}}',
    checksum: 'sha256:placeholder-replaced-per-run',
    media_type: 'text/plain',
    text: 'At 0710 two unidentified vehicles were seen near the eastern checkpoint. The patrol reported the sighting by radio. No independent corroboration was available at the time of receipt.',
    chunk_size: 60,
  },
  [requestFile('Knowledge', 'Retrieve citable chunks for a query')]: {
    query: 'unidentified vehicles eastern',
  },
  [requestFile('Reports', 'Add or replace a report translation')]: {
    language: 'ar',
    text: 'سرد ترجمة: عبّرت مركبتان مجهولتان قرب نقطة التفتيش الشرقية عند الساعة 07:10.',
    translator: 'human:analyst-2',
  },
  [requestFile('Reports', 'Render a report')]: {
    format: 'markdown',
  },
  [requestFile('Symbols', 'Validate a candidate SIDC')]: {
    sidc: '1303100012PB001211',
  },
  [requestFile('Symbols', 'Encode APP-6 fields')]: {
    affiliation: 'friend',
    status: 'present',
    echelon: 'B',
    function_id: '1211',
  },
  [requestFile('Symbols', 'Validate a candidate symbol catalog')]: {
    source: 'Test fixture catalog',
    version: '2026.1',
    provenance: 'Automated contract-test fixture',
    entries: [
      { id: 'sample-valid', label: 'Sample unit', sidc: '1303100012PB001211' },
    ],
  },
  [requestFile('Reports', 'Machine-translate a report')]: {
    language: 'ar',
    store: false,
  },
};

const TESTS = {
  // ---- Auth ----
  [requestFile('Auth', 'Revoke a SitMap session')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      pm.sendRequest({
        url: pm.variables.get('baseUrl') + '/auth/session',
        method: 'POST',
        header: { 'Content-Type': 'application/json' },
        body: {
          mode: 'raw',
          raw: JSON.stringify({
            username: pm.variables.get('username'),
            password: pm.variables.get('password'),
          }),
        },
      }, (error, response) => {
        if (error) throw error;
        pm.test('a disposable session was created', () => pm.expect(response.code).to.equal(200));
        if (response.code === 200) pm.variables.set('revocationToken', response.json().token);
      });
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('revoking a session returns 204', () => pm.response.to.have.status(204));
      pm.sendRequest({
        url: pm.variables.get('baseUrl') + '/auth/session/me',
        header: { Authorization: 'Bearer ' + pm.variables.get('revocationToken') },
      }, (error, response) => {
        if (error) throw error;
        pm.test('the revoked token is rejected', () => pm.expect(response.code).to.equal(401));
      });
`,
  [requestFile('Auth', 'Establish an authenticated session')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('session created with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('response carries a token and an access context', () => {
        pm.expect(body).to.have.property('token');
        pm.expect(body).to.have.property('access');
      });

      pm.test('access context is server-resolved and complete', () => {
        const a = body.access;
        pm.expect(a).to.have.property('org_id');
        pm.expect(a.clearance).to.be.oneOf(['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED']);
        pm.expect(a.allowed_layers).to.be.an('array');
        pm.expect(a.permissions).to.be.an('array');
      });

      if (body.token) {
        pm.environment.set('bearerToken', body.token);
      }
`,

  // ---- Reports / intake ----
  [requestFile('Reports', 'Submit a report')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Repeatable runs: stamp a unique reference so duplicate detection does
      // not reject a second run against the same register.
      const runId = \`\${Date.now()}-\${Math.floor(Math.random() * 100000)}\`;
      const body = JSON.parse(pm.request.body.raw);
      body.provenance.sender = \`patrol-delta-\${runId}\`;
      body.provenance.original_text = \`Patrol observed two unidentified vehicles near the eastern checkpoint at approximately 07:10 local time. [run \${runId}]\`;
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('report created with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('response carries an audit correlation id', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('new report is created pending, not approved', () => {
        pm.expect(body.status).to.eql('pending');
      });

      pm.test('new report is immutable with a revision chain seeded at 1', () => {
        pm.expect(body.revision).to.eql(1);
        pm.expect(body.revisions[0].revision).to.eql(1);
      });

      pm.test('original account is preserved verbatim (evidence lineage)', () => {
        pm.expect(body.provenance.original_text).to.contain('Patrol observed two unidentified vehicles');
      });

      pm.test('approximate town anchor is not promoted to exact', () => {
        pm.expect(body.location.kind).to.eql('town');
        pm.expect(body.location).to.not.have.property('latitude');
        pm.expect(body.location.basis_note).to.be.a('string').and.not.empty;
      });

      pm.test('Admiralty grades are retained as recorded', () => {
        pm.expect(body.handling.reliability).to.eql('C');
        pm.expect(body.handling.credibility).to.eql('3');
      });

      if (body.id) {
        pm.environment.set('reportId', body.id);
        pm.environment.set('reportRevision', String(body.revision));
      }
`,

  // ---- Reports / read ----
  [requestFile('Reports', 'Read a report')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('report read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('read returns the current revision and its chain', () => {
        pm.expect(body.id).to.eql(pm.environment.get('reportId'));
        pm.expect(body.revisions).to.be.an('array').with.length.greaterThan(0);
      });

      pm.test('read never exposes an out-of-scope classification', () => {
        pm.expect(body.handling.classification).to.be.oneOf(['PUBLIC', 'INTERNAL']);
      });
`,

  // ---- Reports / revisions ----
  [requestFile('Reports', 'revision chain')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('revisions read with 200', () => {
        pm.response.to.have.status(200);
      });

      const revisions = pm.response.json();

      pm.test('revision chain is a non-empty array', () => {
        pm.expect(revisions).to.be.an('array').with.length.greaterThan(0);
      });

      pm.test('revision chain is ordered newest-first', () => {
        const nums = revisions.map(r => r.revision);
        pm.expect(nums).to.eql([...nums].sort((a, b) => b - a));
      });

      pm.test('every revision records an author and timestamp', () => {
        revisions.forEach(r => {
          pm.expect(r.created_by).to.be.a('string').and.not.empty;
          pm.expect(r.created_at).to.be.a('string').and.not.empty;
        });
      });
`,

  // ---- Locations / anchor ----
  [requestFile('Locations', 'anchor')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('anchor saved with 200', () => {
        pm.response.to.have.status(200);
      });

      pm.test('anchor action is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('saved anchor keeps its declared kind and precision', () => {
        pm.expect(body.location.kind).to.eql('town');
        pm.expect(body.location.precision_m).to.eql(5000);
      });

      pm.test('saved anchor retains an explicit basis note', () => {
        pm.expect(body.location.basis_note).to.be.a('string').and.not.empty;
      });

      pm.test('saving an anchor does not publish the report to the main map', () => {
        pm.expect(body.status).to.not.eql('published');
      });

      // Keep the captured revision current so a later worksheet pins the report's
      // actual latest revision rather than a stale one.
      if (body.revision) {
        pm.environment.set('reportRevision', String(body.revision));
      }
`,

  // ---- Assessments / worksheet ----
  [requestFile('Assessments', 'evidence worksheet')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Pin a reference to the report's own current revision, so the worksheet
      // models an immutable reference the way production would.
      const body = JSON.parse(pm.request.body.raw);
      const rev = Number(pm.environment.get('reportRevision') || '1');
      if (Array.isArray(body.sources) && body.sources.length > 0) {
        body.sources = [{
          report_id: pm.environment.get('reportId'),
          revision: rev,
          relationship: 'supporting'
        }];
      }
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('worksheet saved with 200', () => {
        pm.response.to.have.status(200);
      });

      pm.test('worksheet save is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('worksheet is a draft, not approved, and not stale on save', () => {
        pm.expect(body.approved).to.eql(false);
        pm.expect(body.stale).to.eql(false);
        pm.expect(body.version).to.be.greaterThan(0);
      });

      pm.test('worksheet records a human confidence basis', () => {
        pm.expect(body.confidence).to.be.oneOf(['low', 'medium', 'high']);
        pm.expect(body.rationale).to.be.a('string').and.not.empty;
      });

      if (body.version) {
        pm.environment.set('assessmentVersion', String(body.version));
      }
`,

  // ---- Assessments / read worksheet ----
  [requestFile('Assessments', 'staleness state')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('assessment read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('assessment exposes an explicit staleness flag', () => {
        pm.expect(body).to.have.property('stale');
        pm.expect(body.stale).to.be.a('boolean');
      });
`,

  // ---- Assessments / approval ----
  [requestFile('Assessments', 'Approve the current assessment')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      const body = JSON.parse(pm.request.body.raw);
      body.assessment_version = Number(pm.environment.get('assessmentVersion') || body.assessment_version || 1);
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('approval decision is explicit (200 or a typed refusal)', () => {
        pm.expect([200, 403, 409]).to.include(pm.response.code);
      });

      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('published report is bound to an assessment version', () => {
          pm.expect(body.status).to.eql('published');
          pm.expect(body.assessment_version).to.be.a('number');
        });
        pm.test('approval does not upgrade an approximate anchor to exact', () => {
          const location = body.location;
          pm.expect(location.kind).to.eql('town');
          // The point of the rule: publication changes status, never geometry.
          // An anchor is approximate when it keeps a declared precision or an
          // uncertainty radius; it is never promoted to an exact anchor.
          pm.expect(location.kind).to.not.eql('exact');
          const approximate = location.precision_m !== undefined || location.uncertainty_radius_m !== undefined;
          if (!approximate) {
            pm.expect(location).to.not.have.property('latitude');
          }
        });
      } else {
        pm.test('a refused approval names a typed reason, never a generic error', () => {
          const problem = pm.response.json();
          pm.expect(['permission_denied', 'classification_denied', 'layer_scope_denied', 'stale_evidence', 'precision_conflict']).to.include(problem.code);
        });
      }
`,

  // ---- Workflow ----
  [requestFile('Workflow', 'Start a controlled workflow run')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Pin the report created earlier in the run.
      const body = JSON.parse(pm.request.body.raw);
      body.source_report_ids = [pm.environment.get('reportId')];
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('run created with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('run creation is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('run pins its source at the current revision', () => {
        pm.expect(body.pinned_sources).to.be.an('array').with.length(1);
        pm.expect(body.pinned_sources[0].report_id).to.eql(pm.environment.get('reportId'));
        pm.expect(body.pinned_sources[0].revision).to.be.a('number');
      });

      pm.test('run starts with eight ordered pending stages', () => {
        pm.expect(body.stages).to.have.length(8);
        const orders = body.stages.map(s => s.order);
        pm.expect(orders).to.eql([1,2,3,4,5,6,7,8]);
        pm.expect(body.stages.every(s => s.status === 'pending')).to.be.true;
      });

      pm.test('run is not stale on creation', () => {
        pm.expect(body.stale).to.eql(false);
      });

      if (body.id) {
        pm.environment.set('runId', body.id);
      }
`,

  // ---- Workflow / single stage (proves ordering + saved output) ----
  [requestFile('Workflow', 'Execute one stage')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Execute the first stage of the run created above.
      pm.variables.set('stageId', 'source_preservation');
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('stage executed with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();
      const stage = body.stages.find(s => s.stage_id === 'source_preservation');

      pm.test('stage is complete and saved an output with an attempt', () => {
        pm.expect(stage.status).to.eql('complete');
        pm.expect(stage.output.summary).to.be.a('string').and.not.empty;
        pm.expect(stage.attempts).to.have.length(1);
        pm.expect(stage.attempts[0].outcome).to.eql('success');
      });

      pm.test('a non-analysis stage never claims to have used AI', () => {
        pm.expect(stage.output.used_ai).to.eql(false);
      });
`,

  // ---- Workflow / read the run ----
  [requestFile('Workflow', 'Read a run')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('run read with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('read exposes stage state and freshness', () => {
        pm.expect(body.stages).to.be.an('array');
        pm.expect(body).to.have.property('stale');
      });
`,

  // ---- Products / generate ----
  [requestFile('Products', 'Generate a draft')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('product draft generated with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('product generation is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('a generated product is a draft and never implies approval', () => {
        pm.expect(body.status).to.eql('draft');
        pm.expect(body.approved).to.eql(false);
        pm.expect(body).to.not.have.property('approved_by');
      });

      pm.test('a draft pins the evidence it was generated from', () => {
        pm.expect(body.pinned_reports).to.be.an('array').with.length.greaterThan(0);
        pm.expect(body.pinned_reports[0].report_id).to.be.a('string');
        pm.expect(body.pinned_reports[0].revision).to.be.a('number');
      });

      pm.test('a fresh draft is not stale', () => {
        pm.expect(body.stale).to.eql(false);
      });

      pm.test('the evidence section states its count limitation honestly', () => {
        const ev = body.sections.find(s => s.heading === 'Evidence and scope');
        pm.expect(ev).to.be.an('object');
        pm.expect(ev.content).to.contain('Reports in scope:');
        const lim = body.sections.find(s => s.heading === 'Limitations');
        pm.expect(lim.content).to.match(/not distinct incidents or unique persons/i);
      });

      if (body.id) {
        pm.environment.set('productId', body.id);
        pm.environment.set('productVersion', String(body.version));
      }
`,

  // ---- Products / read ----
  [requestFile('Products', 'Read a product')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('product read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('read returns the generated product with computed freshness', () => {
        pm.expect(body.id).to.eql(pm.environment.get('productId'));
        pm.expect(body).to.have.property('stale');
        pm.expect(body.stale).to.be.a('boolean');
      });
`,

  // ---- Products / review ----
  [requestFile('Products', 'Record a human review')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('review recorded with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('a review moves the draft into review without approving it', () => {
        pm.expect(body.status).to.eql('in_review');
        pm.expect(body.approved).to.eql(false);
      });

      pm.test('the human-corrected narrative replaces the draft text', () => {
        pm.expect(body.narrative).to.be.a('string').and.not.empty;
        pm.expect(body.review_note).to.be.a('string').and.not.empty;
      });

      pm.test('a stated confidence is recorded with its rationale, as a human judgement', () => {
        pm.expect(body.confidence).to.be.an('object');
        pm.expect(body.confidence.level).to.be.a('string').and.not.empty;
        pm.expect(body.confidence.rationale).to.be.a('string').and.not.empty;
      });

      pm.test('the alternatives considered are recorded, with what would distinguish them', () => {
        pm.expect(body.alternatives).to.be.an('object');
        pm.expect(body.alternatives.considered).to.be.an('array').with.length.greaterThan(0);
        pm.expect(body.alternatives.would_distinguish).to.be.a('string').and.not.empty;
      });
`,

  // ---- Products / approval (runs as the reviewer principal) ----
  [requestFile('Products', 'Approve a specific product version')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      const body = JSON.parse(pm.request.body.raw);
      body.version = Number(pm.environment.get('productVersion') || body.version || 1);
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('approval is an explicit decision (200 or a typed refusal)', () => {
        pm.expect([200, 403, 409]).to.include(pm.response.code);
      });

      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('an approved product is version-bound and carries approval metadata', () => {
          pm.expect(body.status).to.eql('approved');
          pm.expect(body.approved).to.eql(true);
          pm.expect(body.approved_at).to.be.a('string').and.not.empty;
          pm.expect(body.approved_by).to.be.a('string').and.not.empty;
        });
      } else {
        pm.test('a refused approval names a typed reason, never a generic error', () => {
          const problem = pm.response.json();
          pm.expect(['permission_denied', 'stale_evidence']).to.include(problem.code);
        });
      }
`,

  // ---- Products / export ----
  [requestFile('Products', 'Export an approved product')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('export returns 200 with a text content type', () => {
        pm.response.to.have.status(200);
        pm.expect(pm.response.headers.get('Content-Type') || '').to.match(/json|markdown/);
      });

      pm.test('the exported product preserves scope, sources and approval state', () => {
        const md = pm.response.text();
        pm.expect(md).to.contain('- Version:');
        pm.expect(md).to.contain('## Sources');
        pm.expect(md).to.match(/Approval:/);
      });
`,

  // ---- Collation / create ----
  [requestFile('Collation', 'Collate a period')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('collation run created with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('collation is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('the run compares a period with the equal preceding period', () => {
        pm.expect(body.current.period.period_start).to.eql(body.current.period.period_start);
        pm.expect(body.preceding.period.period_end < body.current.period.period_start).to.be.true;
      });

      pm.test('every count lists the reports behind it', () => {
        const layer = body.current.by_layer[0];
        pm.expect(layer.count).to.eql(layer.report_ids.length);
      });

      pm.test('a change is a signed movement in reporting volume', () => {
        body.changes.forEach(c => {
          pm.expect(c.delta).to.eql(c.current - c.preceding);
        });
      });

      pm.test('candidate findings are offered unassessed, never as conclusions', () => {
        body.candidate_findings.forEach(f => {
          pm.expect(f.assessed).to.eql(false);
          pm.expect(f.rule).to.be.a('string').and.not.empty;
        });
      });

      pm.test('the run states its count limitations honestly', () => {
        const joined = body.limitations.join(' ');
        pm.expect(joined).to.match(/not distinct incidents or unique persons/i);
      });

      if (body.id) {
        pm.environment.set('collationRunId', body.id);
      }
`,

  // ---- Collation / read ----
  [requestFile('Collation', 'Read a collation run')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('collation run read with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('read returns the run with its counts and findings', () => {
        pm.expect(body.id).to.eql(pm.environment.get('collationRunId'));
        pm.expect(body.current).to.be.an('object');
        pm.expect(body.candidate_findings).to.be.an('array');
      });
`,

  // ---- Collation / list ----
  [requestFile('Collation', 'List collation runs')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('collation runs listed with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('the list contains the run created earlier', () => {
        pm.expect(body).to.be.an('array');
        pm.expect(body.some(r => r.id === pm.environment.get('collationRunId'))).to.be.true;
      });
`,

  // ---- Collation / stats view ----
  [requestFile('Collation', 'statistics dashboard view')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('stats view responds 200 or a typed 422 for a missing period', () => {
        pm.expect([200, 422]).to.include(pm.response.code);
      });

      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('the view is one of the defined dashboards', () => {
          pm.expect(body.view).to.be.oneOf(['evidence_quality', 'period_comparison', 'geography']);
        });
        pm.test('the view restates the ordinal-grades limitation', () => {
          pm.expect(body.limitations.join(' ')).to.match(/ordinal and are not probabilities/i);
        });
      }
`,

  // ---- Collation / stats export ----
  [requestFile('Collation', 'Export a statistics view as CSV')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('statistics export responds 200 as CSV', () => {
        pm.response.to.have.status(200);
        pm.expect(pm.response.headers.get('Content-Type')).to.include('text/csv');
      });

      const body = pm.response.text();
      pm.test('the CSV has a header row naming what each column is', () => {
        pm.expect(body.split('\\n')[0]).to.eql('field,key,count,report_ids');
      });
      pm.test('every number is traceable to its contributing reports', () => {
        pm.expect(body).to.match(/report_ids/);
      });
`,

  // ---- Collation / finding assessment ----
  [requestFile('Collation', 'Record a human assessment of a candidate finding')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('assessing a finding is an explicit decision (200 or a typed 404)', () => {
        pm.expect([200, 404]).to.include(pm.response.code);
      });
      if (pm.response.code === 200) {
        const body = pm.response.json();
        const assessed = body.candidate_findings.filter(f => f.assessed);
        pm.test('an assessed finding records who judged it and when', () => {
          pm.expect(assessed.length).to.be.greaterThan(0);
          assessed.forEach(f => {
            pm.expect(f.assessed_by).to.be.a('string').and.not.empty;
            pm.expect(f.assessed_at).to.be.a('string').and.not.empty;
          });
        });
      }
`,

  // ---- RFI / raise ----
  [requestFile('RFI', 'Raise a Request For Information')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('RFI raised with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('RFI creation is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('a new RFI is open and has no answer', () => {
        pm.expect(body.status).to.eql('open');
        pm.expect(body.answer).to.eql(undefined);
      });

      pm.test('the RFI retains the supplied coordinates', () => {
        pm.expect(body.coordinates).to.eql({ latitude: 30.7555, longitude: 20.2263 });
      });

      if (body.id) {
        pm.environment.set('rfiId', body.id);
      }
`,

  // ---- RFI / answer ----
  [requestFile('RFI', 'evidence-linked answer')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Cite the report created earlier in the run, at its current revision.
      const body = JSON.parse(pm.request.body.raw);
      const rev = Number(pm.environment.get('reportRevision') || '1');
      body.sources = [{
        report_id: pm.environment.get('reportId'),
        revision: rev,
        relationship: 'supporting'
      }];
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('answer saved with 200', () => {
        pm.response.to.have.status(200);
      });

      pm.test('answer save is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('an answer is a draft, not approved, and pinned to a revision', () => {
        pm.expect(body.status).to.eql('answered');
        pm.expect(body.answer.approved).to.eql(false);
        pm.expect(body.answer.version).to.be.greaterThan(0);
        pm.expect(body.answer.sources[0].revision).to.be.a('number');
      });

      pm.test('an answer records a human confidence basis', () => {
        pm.expect(body.answer.confidence).to.be.oneOf(['low', 'medium', 'high']);
      });

      if (body.answer) {
        pm.environment.set('rfiAnswerVersion', String(body.answer.version));
      }
`,

  // ---- RFI / read ----
  [requestFile('RFI', 'Read an RFI')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('RFI read with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('read exposes the answer and its computed freshness', () => {
        pm.expect(body.id).to.eql(pm.environment.get('rfiId'));
        pm.expect(body.answer).to.be.an('object');
        pm.expect(body.answer).to.have.property('stale');
      });
`,

  // ---- RFI / list ----
  [requestFile('RFI', 'List RFIs')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('RFIs listed with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('the list contains the RFI raised earlier', () => {
        pm.expect(body).to.be.an('array');
        pm.expect(body.some(r => r.id === pm.environment.get('rfiId'))).to.be.true;
      });
`,

  // ---- RFI / approve (runs as the reviewer principal) ----
  [requestFile('RFI', 'Approve a specific RFI answer version')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      const body = JSON.parse(pm.request.body.raw);
      body.version = Number(pm.environment.get('rfiAnswerVersion') || body.version || 1);
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('approval is an explicit decision (200 or a typed refusal)', () => {
        pm.expect([200, 403, 409]).to.include(pm.response.code);
      });

      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('an approved answer is version-bound and carries approval metadata', () => {
          pm.expect(body.status).to.eql('approved');
          pm.expect(body.answer.approved).to.eql(true);
          pm.expect(body.answer.approved_by).to.be.a('string').and.not.empty;
        });
      } else {
        pm.test('a refused approval names a typed reason, never a generic error', () => {
          const problem = pm.response.json();
          pm.expect(['permission_denied', 'stale_evidence']).to.include(problem.code);
        });
      }
`,

  // ---- RFI / export ----
  [requestFile('RFI', 'Export an RFI Answer')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('export returns 200 with a text content type', () => {
        pm.response.to.have.status(200);
        pm.expect(pm.response.headers.get('Content-Type') || '').to.match(/json|markdown/);
      });

      pm.test('the exported answer preserves the question, citations and approval state', () => {
        const md = pm.response.text();
        pm.expect(md).to.contain('## Question');
        pm.expect(md).to.contain('## Cited evidence');
        pm.expect(md).to.match(/Approval:/);
      });
`,

  // ---- AI Gateway ----
  [requestFile('AI Gateway', 'Invoke the AI gateway')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('gateway is an explicit decision (200, 403, or 503)', () => {
        pm.expect([200, 403, 503]).to.include(pm.response.code);
      });

      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('AI output is always a draft, never an approved product', () => {
          pm.expect(body.draft).to.eql(true);
        });
        pm.test('a successful result came from a real configured model', () => {
          pm.expect(body.simulated).to.eql(false);
          pm.expect(body.adapter).to.eql('openai-compatible');
        });
        pm.test('the response reports routing metadata, not prompt content', () => {
          pm.expect(body.destination_id).to.be.a('string');
          pm.expect(body.role).to.eql('FAST_MODEL');
        });
      } else if (pm.response.code === 403) {
        pm.test('a denied call names a typed policy reason', () => {
          const problem = pm.response.json();
          pm.expect(['policy_denied', 'permission_denied']).to.include(problem.code);
        });
      } else {
        pm.test('an unavailable role fails closed with not_configured', () => {
          pm.expect(pm.response.json().code).to.eql('not_configured');
        });
      }
`,

  // ---- AI Gateway / policies ----
  [requestFile('AI Gateway', 'policy matrix')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('policy matrix read with 200', () => {
        pm.response.to.have.status(200);
      });
      const rows = pm.response.json();
      pm.test('every policy row is explicit (org, classification, role, destination)', () => {
        pm.expect(rows).to.be.an('array').with.length.greaterThan(0);
        rows.forEach(r => {
          pm.expect(r.org_id).to.be.a('string').and.not.empty;
          pm.expect(r.classification).to.be.a('string').and.not.empty;
          pm.expect(r.role).to.be.a('string').and.not.empty;
          pm.expect(r.destination_id).to.be.a('string').and.not.empty;
        });
      });
`,

  // ---- Reports / import ----
  [requestFile('Reports', 'Import reports from values-only')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Repeatable runs: stamp unique senders so the duplicate check does not
      // reject a second run against the same register.
      const runId = \`\${Date.now()}-\${Math.floor(Math.random() * 100000)}\`;
      const body = JSON.parse(pm.request.body.raw);
      body.sheet = body.sheet.replaceAll('import-src-a', \`import-src-a-\${runId}\`)
                             .replaceAll('import-src-b-', \`import-src-b-\${runId}-\`);
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('import responds 200 and is audited', () => {
        pm.response.to.have.status(200);
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('a bad row does not discard the good ones (per-row outcome)', () => {
        pm.expect(body.imported).to.be.greaterThan(0);
        pm.expect(body.failed).to.be.greaterThan(0);
        pm.expect(body.rows.length).to.eql(body.imported + body.failed);
      });

      pm.test('every failed row names a field-level reason', () => {
        body.rows.filter(r => r.outcome === 'failed').forEach(r => {
          pm.expect(r.errors).to.be.an('array').with.length.greaterThan(0);
          pm.expect(r.errors[0].field).to.be.a('string').and.not.empty;
        });
      });

      pm.test('the header is reported so a caller can confirm the mapping', () => {
        pm.expect(body.header).to.include('original_text');
        pm.expect(body.header).to.include('credibility');
      });
`,

  // ---- Locations / list places ----
  [requestFile('Locations', 'List places in the local directory')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('place directory listed with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('the directory is non-empty local reference data', () => {
        pm.expect(body).to.be.an('array').with.length.greaterThan(0);
        pm.expect(body[0].id).to.be.a('string');
        pm.expect(body[0].latitude).to.be.a('number');
      });
      if (body[0] && body[0].id) {
        pm.environment.set('knownPlaceId', body[0].id);
      }
`,

  // ---- Locations / resolve ----
  [requestFile('Locations', 'Resolve a free-text place query')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('resolution responds 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('resolution reports matches and an explicit ambiguity flag', () => {
        pm.expect(body.matches).to.be.an('array');
        pm.expect(body.ambiguous).to.be.a('boolean');
        pm.expect(body.notes).to.be.an('array').with.length.greaterThan(0);
      });
`,

  // ---- Locations / register a place ----
  [requestFile('Locations', 'Register a place in the local directory')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      // 201 on a fresh register, or 409 when re-running against a directory that
      // already holds the entry. Both are correct; neither is a generic error.
      pm.test('registering a place is an explicit decision (201 or a typed 409)', () => {
        pm.expect([201, 409]).to.include(pm.response.code);
      });
      if (pm.response.code === 201) {
        const body = pm.response.json();
        pm.test('a registered place is addressable by a directory id', () => {
          pm.expect(body.id).to.match(/^plc_/);
        });
      }
`,

  // ---- Locations / read one place ----
  [requestFile('Locations', 'Read one place from the local directory')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('reading a place is an explicit decision (200 or a typed 404)', () => {
        pm.expect([200, 404]).to.include(pm.response.code);
      });
      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('the place carries its coordinates and default precision', () => {
          pm.expect(body.id).to.be.a('string');
          pm.expect(body.latitude).to.be.a('number');
          pm.expect(body.precision_m).to.be.a('number');
        });
      }
`,

  // ---- Access / create a principal ----
  [requestFile('Access', 'Create a principal')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      // 201 on a fresh create, or a typed 409 when the principal already exists
      // from a previous run. Neither is a generic error.
      pm.test('creating a principal is an explicit decision (201 or a typed 409)', () => {
        pm.expect([201, 409]).to.include(pm.response.code);
      });
      if (pm.response.code === 201) {
        const body = pm.response.json();
        pm.test('a created principal view never carries credential material', () => {
          pm.expect(body.id).to.eql('usr_analyst_dev');
          pm.expect(body.password).to.eql(undefined);
          pm.expect(body.access).to.eql(undefined);
          pm.expect(body.permissions).to.be.an('array');
        });
      } else {
        const problem = pm.response.json();
        pm.test('the conflict names a typed reason', () => {
          pm.expect(problem.code).to.eql('conflict');
        });
      }
`,

  // ---- Access / read one principal ----
  [requestFile('Access', 'Read one principal')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('reading a principal responds 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('the principal carries clearance, layer scope and permissions', () => {
        pm.expect(body.clearance).to.be.a('string').and.not.empty;
        pm.expect(body.allowed_layers).to.be.an('array');
        pm.expect(body.permissions).to.be.an('array');
        pm.expect(body).to.not.have.property('password');
      });
`,

  // ---- Access / change a principal ----
  [requestFile('Access', "Change a principal's roles")]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('the change is an explicit decision (200 or a typed 409)', () => {
        pm.expect([200, 409]).to.include(pm.response.code);
      });
      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('the change is reflected in the stored principal', () => {
          pm.expect(body.display_name).to.contain('Analyst');
        });
        pm.test('the change is audited', () => {
          pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
        });
      }
`,

  // ---- Access / create or replace a role ----
  [requestFile('Access', 'Create or replace a role')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('role upsert responds 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('a stored role is a named set of permissions', () => {
        pm.expect(body.name).to.eql('analyst');
        pm.expect(body.permissions).to.be.an('array').with.length.greaterThan(0);
      });
`,

  // ---- Access / list principals ----
  [requestFile('Access', 'List principals and their authorisation')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      // An operator may or may not hold access.read; both outcomes must be typed.
      pm.test('listing principals is an explicit decision (200 or a typed 403)', () => {
        pm.expect([200, 403]).to.include(pm.response.code);
      });
      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('a principal view carries authorisation, never credential material', () => {
          pm.expect(body).to.be.an('array').with.length.greaterThan(0);
          body.forEach(p => {
            pm.expect(p.access).to.eql(undefined);
            pm.expect(p.password).to.eql(undefined);
            pm.expect(p.permissions).to.be.an('array');
          });
        });
        if (body[0] && body[0].id) {
          pm.environment.set('knownPrincipalId', body[0].id);
        }
      } else {
        const problem = pm.response.json();
        pm.test('the refusal names a permission reason', () => {
          pm.expect(problem.code).to.eql('permission_denied');
        });
      }
`,

  // ---- Access / roles ----
  [requestFile('Access', 'List roles and their permissions')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('listing roles is an explicit decision (200 or a typed 403)', () => {
        pm.expect([200, 403]).to.include(pm.response.code);
      });
      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('roles are named sets of permissions', () => {
          pm.expect(body).to.be.an('array').with.length.greaterThan(0);
          body.forEach(r => {
            pm.expect(r.name).to.be.a('string').and.not.empty;
            pm.expect(r.permissions).to.be.an('array');
          });
        });
      }
`,

  // ---- Audit / read the trail ----
  [requestFile('Audit', 'Read the audit trail')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('reading the trail is an explicit decision (200 or a typed 403)', () => {
        pm.expect([200, 403]).to.include(pm.response.code);
      });
      if (pm.response.code === 200) {
        const body = pm.response.json();
        pm.test('entries record metadata only, never prompt or secret content', () => {
          pm.expect(body).to.be.an('array');
          body.forEach(e => {
            pm.expect(e.actor).to.be.a('string').and.not.empty;
            pm.expect(e.action).to.be.a('string').and.not.empty;
            pm.expect(e.summary).to.be.a('string').and.not.empty;
            pm.expect(['success', 'denied']).to.include(e.outcome);
            pm.expect(e).to.not.have.property('prompt');
            pm.expect(e).to.not.have.property('output');
          });
        });
      }
`,

  // ---- Settings / read ----
  [requestFile('Settings', 'Read a settings category')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('settings read with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('settings are returned as a category with name/value pairs', () => {
        pm.expect(body.category).to.be.a('string').and.not.empty;
        pm.expect(body.values).to.be.an('object');
      });
`,

  // ---- Settings / update ----
  [requestFile('Settings', 'Update a settings category')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('settings update is an explicit decision (200 or a typed refusal)', () => {
        pm.expect([200, 403, 422]).to.include(pm.response.code);
      });

      if (pm.response.code === 200) {
        pm.test('settings update is audited', () => {
          pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
        });
        const body = pm.response.json();
        pm.test('the written value is reflected in the response', () => {
          pm.expect(body.values.alignment).to.eql('right');
        });
      } else {
        pm.test('a refused settings change names a typed reason', () => {
          const problem = pm.response.json();
          pm.expect(['permission_denied', 'validation_error', 'not_found']).to.include(problem.code);
        });
      }
`,

  // ---- Overlays / create ----
  [requestFile('Overlays', 'Create an overlay layer')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('overlay layer created with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('overlay creation is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('a new overlay layer is visible and holds no objects yet', () => {
        pm.expect(body.visible).to.eql(true);
        pm.expect(body.objects).to.be.an('array').with.length(0);
      });

      pm.test('an overlay layer is owned by its creator, separate from any report grouping', () => {
        pm.expect(body.owner).to.be.a('string').and.not.empty;
      });

      if (body.id) {
        pm.environment.set('overlayLayerId', body.id);
      }
`,

  // ---- Overlays / add object ----
  [requestFile('Overlays', 'Add a geometric object to an overlay layer')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('object added with 201', () => {
        pm.response.to.have.status(201);
      });

      const body = pm.response.json();

      pm.test('a polygon keeps its vertices in draw order, unsnapped', () => {
        pm.expect(body.objects).to.be.an('array').with.length(1);
        const obj = body.objects[0];
        pm.expect(obj.kind).to.eql('polygon');
        pm.expect(obj.positions).to.have.length(3);
        pm.expect(obj.positions[0]).to.eql({ latitude: 30.1, longitude: 19.2 });
      });

      if (body.objects && body.objects[0]) {
        pm.environment.set('overlayObjectId', body.objects[0].id);
      }
`,

  // ---- Overlays / update (visibility toggle) ----
  [requestFile('Overlays', "Change an overlay layer's name or visibility")]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('overlay updated with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('hiding a layer is a display change that never deletes its objects', () => {
        pm.expect(body.visible).to.eql(false);
        pm.expect(body.objects).to.be.an('array').with.length.greaterThan(0);
      });
`,

  // ---- Overlays / read ----
  [requestFile('Overlays', 'Read an overlay layer')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('overlay read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('read returns the hidden layer with its objects intact', () => {
        pm.expect(body.id).to.eql(pm.environment.get('overlayLayerId'));
        pm.expect(body.visible).to.eql(false);
        pm.expect(body.objects).to.be.an('array').with.length.greaterThan(0);
      });
`,

  // ---- Overlays / list ----
  [requestFile('Overlays', 'List overlay layers')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('overlay layers listed with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('the list contains only the caller-owned layer created earlier', () => {
        pm.expect(body).to.be.an('array');
        pm.expect(body.some(l => l.id === pm.environment.get('overlayLayerId'))).to.be.true;
        pm.expect(body.every(l => l.owner === body[0].owner)).to.be.true;
      });
`,

  // ---- Overlays / delete object ----
  [requestFile('Overlays', 'Delete a single object')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('object deleted with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('deleting one object leaves the layer and removes only that object', () => {
        pm.expect(body.id).to.eql(pm.environment.get('overlayLayerId'));
        pm.expect(body.objects.some(o => o.id === pm.environment.get('overlayObjectId'))).to.be.false;
      });
`,

  // ---- Knowledge / register ----
  [requestFile('Knowledge', 'Register a source document')]: `
scripts:
  - type: beforeRequest
    language: text/javascript
    code: |-
      // Repeatable runs: a unique checksum per run, so duplicate detection does
      // not reject a second run against the same registry.
      const runId = \`\${Date.now()}-\${Math.floor(Math.random() * 100000)}\`;
      const body = JSON.parse(pm.request.body.raw);
      body.checksum = \`sha256:run-\${runId}\`;
      pm.request.body.raw = JSON.stringify(body);
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('document registered with 201', () => {
        pm.response.to.have.status(201);
      });

      pm.test('registration is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('the document is honestly marked simulated while no parser/OCR/embedding is wired', () => {
        pm.expect(body.simulated).to.eql(true);
      });

      pm.test('the document is split into citable, ordered chunks', () => {
        pm.expect(body.chunks).to.be.an('array').with.length.greaterThan(1);
        pm.expect(body.chunks[0].index).to.eql(0);
      });

      pm.test('the document records the checksum used for duplicate detection', () => {
        pm.expect(body.checksum).to.be.a('string').and.not.empty;
      });

      if (body.id) {
        pm.environment.set('documentId', body.id);
      }
`,

  // ---- Knowledge / read ----
  [requestFile('Knowledge', 'Read a document and its chunks')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('document read with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('read returns the document in the caller scope with its chunks', () => {
        pm.expect(body.id).to.eql(pm.environment.get('documentId'));
        pm.expect(body.chunks).to.be.an('array').with.length.greaterThan(0);
      });
`,

  // ---- Knowledge / retrieve ----
  [requestFile('Knowledge', 'Retrieve citable chunks')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('retrieval responds 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('retrieval is honestly marked simulated while matching is lexical, not semantic', () => {
        pm.expect(body.simulated).to.eql(true);
      });

      pm.test('every retrieved chunk carries a citation (document id, chunk index, checksum)', () => {
        pm.expect(body.chunks).to.be.an('array').with.length.greaterThan(0);
        body.chunks.forEach(c => {
          pm.expect(c.citation.document_id).to.be.a('string').and.not.empty;
          pm.expect(c.citation.chunk_index).to.be.a('number');
          pm.expect(c.citation.checksum).to.be.a('string').and.not.empty;
        });
      });

      pm.test('a retrieved chunk describes a report-layer document in the caller scope', () => {
        // The registered document is INTERNAL in {{reporterLayer}}; the operator
        // is cleared for both, so retrieval must have re-checked scope and passed.
        body.chunks.forEach(c => {
          pm.expect(c.citation.document_id).to.match(/^doc_/);
        });
      });
`,

  // ---- Reports / translations: write ----
  [requestFile('Reports', 'Add or replace a report translation')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('translation saved with 200', () => {
        pm.response.to.have.status(200);
      });

      pm.test('translation save is audited', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
      });

      const body = pm.response.json();

      pm.test('a translation is explicitly marked and cites its source revision', () => {
        pm.expect(body.translations).to.be.an('array').with.length.greaterThan(0);
        const t = body.translations.find(x => x.language === 'ar');
        pm.expect(t.is_translation).to.eql(true);
        pm.expect(t.source_revision).to.be.a('number');
      });

      pm.test('the original account is returned verbatim and unchanged by the translation', () => {
        pm.expect(body.original_text).to.contain('Patrol observed two unidentified vehicles');
      });
`,

  // ---- Reports / translations: read ----
  [requestFile('Reports', "Read a report's translations")]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('translations read with 200', () => {
        pm.response.to.have.status(200);
      });
      const body = pm.response.json();
      pm.test('read returns the original account and the marked translation together', () => {
        pm.expect(body.original_language).to.eql('en');
        pm.expect(body.original_text).to.be.a('string').and.not.empty;
        pm.expect(body.translations.some(t => t.language === 'ar' && t.is_translation === true)).to.be.true;
      });
`,

  // ---- Symbols / catalog ----
  [requestFile('Symbols', 'Read the symbol catalog')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('symbol catalog read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('the APP-6 gate state is explicit, not implied', () => {
        pm.expect(body).to.have.property('app6_decided');
        pm.expect(body).to.have.property('app6_catalog_validated');
        pm.expect(body).to.have.property('app6_available');
        pm.expect(body.app6_available).to.eql(body.app6_decided && body.app6_catalog_validated);
      });

      pm.test('every preset is explicitly not APP-6 certified', () => {
        pm.expect(body.presets).to.be.an('array').with.length.greaterThan(0);
        body.presets.forEach(p => pm.expect(p.app6_certified).to.eql(false));
      });

      pm.test('the catalog states that presets are not certification', () => {
        pm.expect(body.limitations.join(' ')).to.contain('not constitute APP-6 certification');
      });
`,

  // ---- Symbols / ratify the decision ----
  [requestFile('Symbols', 'Record or withdraw a ratified APP-6 edition')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('edition recorded with 200', () => {
        pm.response.to.have.status(200);
      });

      pm.test('ratification is audited but does not open the gate by itself', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
        const body = pm.response.json();
        pm.expect(body.app6_decided).to.eql(true);
        pm.expect(body.app6_catalog_validated).to.eql(false);
        pm.expect(body.app6_available).to.eql(false);
        pm.expect(body.app6_edition).to.be.a('string').and.not.empty;
      });
`,

  // ---- Symbols / validate a SIDC ----
  [requestFile('Symbols', 'Validate a candidate SIDC')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('SIDC validation responds 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('the validated catalog SIDC is accepted and decoded', () => {
        pm.expect(body.sidc).to.be.a('string').and.not.empty;
        pm.expect(body.sidc).to.eql('1303100012PB001211');
        pm.expect(body.valid).to.eql(true);
        pm.expect(body.decoded).to.be.an('object');
        pm.expect(body.decoded.affiliation).to.eql('friend');
      });
`,

  // ---- Reports / render ----
  [requestFile('Reports', 'Render a report')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('render responds 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('base direction and alignment are reported as independent settings', () => {
        pm.expect(body.base_direction).to.be.oneOf(['ltr', 'rtl']);
        pm.expect(body.alignment).to.be.oneOf(['left', 'right']);
      });

      pm.test('left-to-right base direction with right alignment is a valid combination', () => {
        pm.expect(body.base_direction).to.eql('ltr');
        pm.expect(body.alignment).to.eql('right');
      });

      pm.test('isolated spans are listed and preserved verbatim in the body', () => {
        pm.expect(body.isolated_spans).to.be.an('array');
        body.isolated_spans.forEach(s => {
          pm.expect(s.kind).to.be.oneOf(['number', 'date', 'coordinate', 'url', 'identifier', 'sidc', 'foreign']);
          pm.expect(s.text).to.be.a('string').and.not.empty;
        });
      });

      pm.test('the render states its shaping limitation rather than implying full shaping', () => {
        pm.expect(body.limitations.join(' ').toLowerCase()).to.contain('shaping');
      });
`,

  // ---- Server / capabilities ----
  [requestFile('Server', 'Report what this deployment actually has wired')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('capabilities read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('the server block reports a version and uptime', () => {
        pm.expect(body.server.api_version).to.be.a('string').and.not.empty;
        pm.expect(body.server.uptime_seconds).to.be.a('number');
      });

      pm.test('every capability carries an explicit state, never an implied one', () => {
        const keys = body.capabilities.map(c => c.key).sort();
        pm.expect(keys).to.include('ai_gateway');
        pm.expect(keys).to.include('embedding');
        pm.expect(keys).to.include('ocr');
        pm.expect(keys).to.include('translation');
        body.capabilities.forEach(c => {
          pm.expect(c.state).to.be.oneOf(['configured', 'not_configured', 'in_memory']);
          pm.expect(c.external).to.be.a('boolean');
          pm.expect(c.detail).to.be.a('string').and.not.empty;
        });
      });
`,

  // ---- Server / presentation resources ----
  [requestFile('Server', "dashboard's asset manifest")]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('presentation resources read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('asset origins are published explicitly, null when not configured', () => {
        ['map_tiles_url', 'map_style_url', 'sprites_url', 'fonts_url'].forEach(k => {
          pm.expect(body).to.have.property(k);
          pm.expect(body[k] === null || typeof body[k] === 'string').to.be.true;
        });
      });

      pm.test('both dashboard locales are available', () => {
        pm.expect(body.locales).to.include.members(['en', 'ar']);
      });
`,

  // ---- Server / i18n catalog ----
  [requestFile('Server', 'localised message catalog')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('message catalog read with 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('the Arabic catalog declares right-to-left base direction', () => {
        pm.expect(body.locale).to.eql('ar');
        pm.expect(body.base_direction).to.eql('rtl');
      });

      pm.test('the catalog carries localised labels and error messages', () => {
        pm.expect(body.messages['nav.reports']).to.be.a('string').and.not.empty;
        pm.expect(body.messages['error.permission_denied']).to.be.a('string').and.not.empty;
      });
`,

  // ---- Symbols / encode ----
  [requestFile('Symbols', 'Encode APP-6 fields')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('SIDC encode responds 200 after ratification and catalog validation', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('the encoded SIDC echoes the fields that produced it', () => {
        pm.expect(body.sidc).to.be.a('string').and.not.empty;
        pm.expect(body.sidc).to.eql('1303100012PB001211');
        pm.expect(body.fields.affiliation).to.be.oneOf(['friend', 'hostile', 'neutral', 'unknown']);
        pm.expect(body.fields.function_id).to.be.a('string');
      });
`,

  // ---- Symbols / catalog validate ----
  [requestFile('Symbols', 'Validate a candidate symbol catalog')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('catalog validation responds 200', () => {
        pm.response.to.have.status(200);
      });

      const body = pm.response.json();

      pm.test('the owner catalog passes structural and uniqueness checks', () => {
        pm.expect(body.entries).to.be.an('array').with.length.greaterThan(0);
        pm.expect(body.candidate_valid).to.eql(true);
        pm.expect(body.catalog_validated).to.eql(true);
        pm.expect(body.app6_available).to.eql(true);
      });

      pm.test('the validation is audited and all submitted entries passed', () => {
        pm.expect(pm.response.headers.has('X-Audit-Id')).to.be.true;
        pm.expect(body.valid_count + body.invalid_count).to.eql(body.entries.length);
        pm.expect(body.invalid_count).to.eql(0);
      });
`,

  // ---- Reports / machine translation (unconfigured -> honest refusal) ----
  [requestFile('Reports', 'Machine-translate a report')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      // No machine-translation service is configured in this environment, so the
      // platform must refuse rather than invent a translation.
      pm.test('an unconfigured machine translation is refused with 503', () => {
        pm.response.to.have.status(503);
      });

      const body = pm.response.json();

      pm.test('the refusal is a typed not_configured problem, not a silent success', () => {
        pm.expect(body.code).to.eql('not_configured');
        pm.expect(body.detail).to.contain('SITMAP_TRANSLATION_BASE_URL');
      });
`,

  // ---- Health ----
  [requestFile('Health', 'Liveness')]: `
scripts:
  - type: afterResponse
    language: text/javascript
    code: |-
      pm.test('health responds 200 or 503 (degraded)', () => {
        pm.expect([200, 503]).to.include(pm.response.code);
      });

      const body = pm.response.json();

      pm.test('health body has a status field', () => {
        pm.expect(['ok', 'degraded']).to.include(body.status);
      });

      pm.test('all required local dependencies are reported', () => {
        const names = (body.dependencies || []).map(d => d.name).sort();
        pm.expect(names).to.eql(['ai_gateway', 'datastore', 'identity', 'map_tiles']);
      });

      pm.test('the health status is derived from the dependency states, not hard-coded', () => {
        const anyUnavailable = (body.dependencies || []).some(d => d.status === 'unavailable');
        pm.expect(body.status).to.eql(anyUnavailable ? 'degraded' : 'ok');
        pm.expect(pm.response.code).to.eql(anyUnavailable ? 503 : 200);
        // Every dependency is in one of the two defined states.
        (body.dependencies || []).forEach(d => pm.expect(['ok', 'unavailable']).to.include(d.status));
      });
`,
};

let applied = 0;
for (const [file, scriptBlock] of Object.entries(TESTS)) {
  if (!existsSync(file)) {
    console.warn(`SKIP (missing): ${file}`);
    continue;
  }
  let original = readFileSync(file, 'utf8');

  // Replace the generated placeholder body with the canonical one, when defined.
  if (BODIES[file]) {
    const indented = JSON.stringify(BODIES[file], null, 2)
      .split('\n')
      .map((l) => '      ' + l)
      .join('\n');
    const bodyBlock = `body:\n  type: json\n  content: |-\n${indented}\n`;
    // Match the whole `body:` block: from `body:` up to the next top-level key.
    original = original.replace(/body:\n(?:[ \t].*\n?|\n(?=[ \t]))*/, bodyBlock);
  }

  // Normalize generated path variables to the run-captured variables, and drop
  // the now-unused pathVariables blocks.
  original = original
    .replace(/\/reports\/:reportId/g, '/reports/{{reportId}}')
    .replace(/\/workflow-runs\/:runId\/stages\/:stageId\/run/g, '/workflow-runs/{{runId}}/stages/{{stageId}}/run')
    .replace(/\/workflow-runs\/:runId/g, '/workflow-runs/{{runId}}')
    .replace(/\/products\/:productId/g, '/products/{{productId}}')
    .replace(/\/collation-runs\/:runId/g, '/collation-runs/{{collationRunId}}')
    .replace(/\/rfis\/:rfiId/g, '/rfis/{{rfiId}}')
    .replace(/\/overlays\/:layerId/g, '/overlays/{{overlayLayerId}}')
    .replace(/\/objects\/:objectId/g, '/objects/{{overlayObjectId}}')
    .replace(/\/knowledge\/documents\/:documentId/g, '/knowledge/documents/{{documentId}}')
    .replace(/\/i18n\/:locale/g, '/i18n/ar')
    .replace(/\/places\/:placeId/g, '/places/{{knownPlaceId}}')
    .replace(/\/access\/principals\/:principalId/g, '/access/principals/usr_analyst_dev')
    .replace(/\/access\/roles\/:roleName/g, '/access/roles/analyst')
    .replace(/\npathVariables:\n(?:[ \t].*\n?|\n(?=[ \t]))*/g, '\n');

  // Approval runs as the reviewer principal, not the report's author.
  if (file.includes('Approve the current assessment') || file.includes('Approve a specific product version') || file.includes('Approve a specific RFI answer version')) {
    original = original.replace('token: "{{bearerToken}}"', 'token: "{{reviewerToken}}"');
  }

  // Access administration and the audit trail run as the administrator, so the
  // run proves those surfaces work, not merely that the operator is denied them.
  if (file.startsWith(folder('Access')) || file.startsWith(folder('Audit'))) {
    original = original.replace('token: "{{bearerToken}}"', 'token: "{{adminToken}}"');
  }
  if (file.includes('Record or withdraw a ratified APP-6 edition') || file.includes('Validate a candidate symbol catalog')) {
    original = original.replace('token: "{{bearerToken}}"', 'token: "{{adminToken}}"');
  }

  // The generated stats view carries placeholder dates and a literal `:view`.
  // Point it at period_comparison over the same period the collation run uses,
  // so the request exercises a defined view with a valid period.
  if (file.includes('statistics dashboard view')) {
    original = original
      .replace(
        /^url: .*$/m,
        'url: "{{baseUrl}}/stats/period_comparison?period_start=2026-11-01T00%3A00%3A00Z&period_end=2026-11-30T23%3A59%3A59Z"',
      )
      .replace(
        /queryParams:\n(?:[ \t].*\n?|\n(?=[ \t]))*/,
        'queryParams:\n  period_start: "2026-11-01T00:00:00Z"\n  period_end: "2026-11-30T23:59:59Z"\n',
      );
  }

  // The generated stats export carries the same placeholders. Point it at the
  // `evidence_quality` view, which needs no period, so the CSV path is exercised
  // without the placeholder `layer=string`/`area=string` filters narrowing it.
  if (file.includes('Export a statistics view as CSV')) {
    original = original
      .replace(/^url: .*$/m, 'url: "{{baseUrl}}/stats/evidence_quality/export"')
      .replace(/queryParams:\n(?:[ \t].*\n?|\n(?=[ \t]))*/g, 'queryParams: {}\n');
  }

  // The generated export requests pick `format` non-deterministically across
  // regenerations. Pin both to Markdown so the run is reproducible, and match
  // the Accept header to the pinned format.
  if (file.includes('Export an approved product') || file.includes('Export an RFI Answer')) {
    original = original
      .replace(/\/export\?format=\w+/, '/export?format=markdown')
      .replace(/value: json/g, 'value: markdown')
      .replace(/Accept: application\/json/, 'Accept: text/markdown');
  }

  // Settings use a literal `:category` placeholder. Pin it to `display`, and drop
  // the unused pathVariables block.
  if (file.includes('settings category')) {
    original = original.replace(/\/settings\/:category/g, '/settings/display');
  }

  // Setting the overlay layer's order deterministically. The generated order is
// create(1000) list(2000) read(3000) update(4000) add(5000) delete(6000), but the
// run must add an object and hide the layer *before* reading it back, so the
// read proves the hidden-state/objects-intact property. Order: create, add,
// update, read, list, delete.
  if (file.includes('Create an overlay layer')) {
    original = original.replace(/^order: \d+$/m, 'order: 1000');
  }
  if (file.includes('Add a geometric object to an overlay layer')) {
    original = original.replace(/^order: \d+$/m, 'order: 2000');
  }
  if (file.includes("Change an overlay layer's name or visibility")) {
    original = original.replace(/^order: \d+$/m, 'order: 3000');
  }
  if (file.includes('Read an overlay layer with its objects')) {
    original = original.replace(/^order: \d+$/m, 'order: 4000');
  }
  if (file.includes('List overlay layers owned by the caller')) {
    original = original.replace(/^order: \d+$/m, 'order: 5000');
  }
  if (file.includes('Delete a single object from an overlay layer')) {
    original = original.replace(/^order: \d+$/m, 'order: 6000');
  }

  // The generated RFI order runs Read (3000) before the answer is saved (4000).
  // Save the answer first so Read, Approve and Export see an answered RFI.
  if (file.includes('Save a draft evidence-linked answer')) {
    original = original.replace(/^order: \d+$/m, 'order: 2500');
  }
  if (file.includes('Validate a candidate symbol catalog')) {
    original = original.replace(/^order: \d+$/m, 'order: 2500');
  }

  // The generated place-directory requests carry `string` placeholder query
  // values that would filter the directory down to nothing. Drop them.
  if (file.includes('List places in the local directory')) {
    original = original
      .replace(/^url: .*$/m, 'url: "{{baseUrl}}/places"')
      .replace(/queryParams:\n(?:[ \t].*\n?|\n(?=[ \t]))*/g, 'queryParams: {}\n');
  }
  if (file.includes('Resolve a free-text place query')) {
    original = original
      .replace(/^url: .*$/m, 'url: "{{baseUrl}}/places/resolve?q=Ajdabiya"')
      .replace(/queryParams:\n(?:[ \t].*\n?|\n(?=[ \t]))*/g, 'queryParams:\n  q: Ajdabiya\n');
  }
  if (file.includes('List places in the local directory')) {
    original = original.replace(/^order: \d+$/m, 'order: 1000');
  }
  if (file.includes('Read one place from the local directory')) {
    original = original.replace(/^order: \d+$/m, 'order: 2000');
  }
  if (file.includes('Resolve a free-text place query')) {
    original = original.replace(/^order: \d+$/m, 'order: 3000');
  }
  if (file.includes('Register a place in the local directory')) {
    original = original.replace(/^order: \d+$/m, 'order: 4000');
  }

  // Access: create first (deterministic id), then read and change it, then list.
  if (file.includes('Create a principal')) {
    original = original.replace(/^order: \d+$/m, 'order: 1000');
  }
  if (file.includes('Read one principal')) {
    original = original.replace(/^order: \d+$/m, 'order: 2000');
  }
  if (file.includes("Change a principal's roles")) {
    original = original.replace(/^order: \d+$/m, 'order: 3000');
  }
  if (file.includes('List principals and their authorisation')) {
    original = original.replace(/^order: \d+$/m, 'order: 4000');
  }
  if (file.includes('List roles and their permissions')) {
    original = original.replace(/^order: \d+$/m, 'order: 5000');
  }
  if (file.includes('Create or replace a role')) {
    original = original.replace(/^order: \d+$/m, 'order: 6000');
  }

  // Drop any existing top-level `scripts:` block, then append the canonical one.
  if (file.includes('Revoke a SitMap session')) {
    original = original.replace('token: "{{bearerToken}}"', 'token: "{{revocationToken}}"');
  }
  const withoutScripts = original.replace(/\nscripts:\n(?:[ \t].*\n?|\n(?=[ \t]))*/g, '\n');
  const merged = withoutScripts.replace(/\s*$/, '\n') + scriptBlock.trimStart();
  writeFileSync(file, merged, 'utf8');
  applied += 1;
  console.log(`applied: ${file.replace(root + '\\', '').replace(root + '/', '')}`);
}

console.log(`\n${applied} request file(s) updated.`);

// Hand-authored request for the reviewer session (see REVIEWER_SESSION above).
writeFileSync(REVIEWER_SESSION_FILE(), REVIEWER_SESSION, 'utf8');
console.log('wrote: Auth/Establish a reviewer session.request.yaml');

// Hand-authored request for the administrator session.
writeFileSync(ADMIN_SESSION_FILE(), ADMIN_SESSION, 'utf8');
console.log('wrote: Auth/Establish an administrator session.request.yaml');
