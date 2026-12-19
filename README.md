# SitMap — Greenfield Rebuild

Situation-awareness and incident-analysis platform. The defining property is
**evidentiary separation**: original evidence, analytical drafts, and human
approval records remain distinct.

This repository follows the programme plan in
`SitMap_Program_Implementation_Plan.docx`. The current state covers the
**evidence-lineage spine** and the **assessment gate**:

- Identity & Access (WS-03)
- Report Register intake (WS-04)
- Assessment worksheet, staleness detection and the publication gate (WS-06)
- Controlled workflow engine (WS-07): pinned sources, eight ordered stages,
  saved outputs, retryability, freshness
- Intelligence products (WS-08): five product types, human review, version-bound
  approval and Markdown/JSON export
- Dedicated formats (WS-08): the Intelligence Assessment Report, Incident Report
  and RFI Answer as first-class product kinds reusing the same draft → review →
  approve → export lifecycle, each carrying a required question and its distinctive
  sections (assessment, chronology, answer), alongside stated confidence and the
  alternatives considered — never invented by the platform
- Collation & statistics (WS-07): period vs. equal preceding period, contributing
  records, candidate findings, and evidence-quality dashboards; a shared filter
  (`layer/criticality/status/classification/from/to/area`), a geography view that
  attributes reports to places and counts the unplaced separately, and a CSV
  export that carries the contributing report ids
- Finding assessment (WS-07): a candidate finding is assessed through its own
  route, recording who judged it and when — the platform offers candidates but
  never states a conclusion
- RFI workspace (WS-08): a question, an evidence-linked answer, version-bound
  approval and the RFI Answer export format
- AI gateway (WS-10): Gateway → Policy → Router → Adapters, logical model roles,
  fail-closed policy, and safe audit metadata
- Spreadsheet import (WS-04): values-only rows, validated per row with recovery
- Overlay layers (WS-05 surface): user drawing/annotation containers with
  polygons, labels and **symbol objects**; one visibility flag per layer, hiding
  never destructive, and a SIDC symbol cannot be minted until a ratified APP-6
  decision and a validated catalog are both present
- Knowledge & retrieval (WS-11 boundary): document registry with checksum,
  citable chunks, and retrieval that re-checks scope; parsing/OCR/embedding
  honestly marked `simulated`
- Place directory & location resolution (WS-04): a local gazetteer read and
  extended through the API; resolution is conservative — ambiguity is reported as
  ambiguity, an unmatched query returns nothing rather than a fabricated nearest
  guess, and an anchor may be resolved from a directory entry, recording which one
- Uncertainty areas (WS-04): a located town anchor with a declared precision *is*
  the uncertainty-area case; an `uncertainty_radius_m` requires a centre and a
  basis, so a radius with no centre is refused rather than guessed at
- Audit trail (WS-03): privileged actions and typed denials are recorded with
  stable reason codes and metadata only — never prompt or output content
- Users & roles surface (WS-03): an administrator reads and changes principals,
  roles and permissions through the API; a change takes effect on the principal's
  next call, and a deactivated principal is indistinguishable from an invalid one
- Bilingual data model (WS-09): per-report translations, marked as translations,
  bound to the revision they were made from, original account unchanged
- Report rendering (WS-09 D6): LTR base direction + right alignment as
  **independent** settings, with bidi runs isolated inline and the spans listed
- Symbol catalog (WS-05): presets stay available and explicitly uncertified;
  APP-6 requires a recorded ratification plus a non-empty validated catalog with
  source/version/provenance, and encoding/decoding is limited to catalog entries
- AI adapter seam (WS-10): each logical role has its own OpenAI-compatible
  endpoint and model; a missing or unreachable destination fails closed
  (`503 not_configured`) with no stub or cross-role fallback
- Embedding seam (WS-11): retrieval uses a configured embedding service (cosine
  similarity, `strategy: embedding`) or honest lexical matching (`strategy: lexical`)
- OCR seam (WS-11): an image-only document submission is extracted by a configured
  OCR service, or refused (`503`) — never guessed at
- Machine translation (WS-09): a configured service produces text marked
  `machine:*`; unconfigured, the call is refused rather than invented
- Server capabilities: `GET /server/capabilities` reports truthfully what this
  deployment has wired — each service configured, not configured, or in memory
- Presentation: `GET /i18n/{locale}` message catalog (en/ar) and
  `GET /presentation/resources` asset manifest for the dashboard
- Dashboard SPA (WS-09/G6): a no-build browser app served at `/` — reports with
  independent LTR/right rendering, a map of anchors and owned overlays, products,
  RFIs, dashboards, settings and the capability report, in English and Arabic
- Settings: category configuration whose field availability depends on permissions

## Discipline: contract first

Work here follows the three-phase process in
`postman/skills/api-builder/SKILL.md`:

1. **Design the contract** — OpenAPI 3 in `postman/specs/`, linted, then a
   Postman collection generated from it with tests.
2. **Make code satisfy the contract** — implement so the running service matches
   the spec.
3. **Publish** — only on explicit consent, and only once a workspace is bound.

Code never moves ahead of the contract. A change is not done until the spec
changes and its lint passes.

## Owner-server identity and HTTPS (ADR-02)

The production Compose profile runs Keycloak with PostgreSQL persistence and
places both the API and Keycloak behind Caddy TLS termination. The API and
Keycloak HTTP ports are private to the Compose network; only HTTPS port 443 is
published. Production mode requires OIDC and HTTPS, and local password accounts
are disabled.

Compose assigns Caddy a fixed private IP for the API's proxy trust check.
If its subnet overlaps your network, set both `SITMAP_PRIVATE_SUBNET` and
`SITMAP_PROXY_IP` in `.env`. For standalone deployments, set
`SITMAP_TRUSTED_PROXY_IP` to the exact source IP of the TLS proxy and configure
the proxy to overwrite `X-Forwarded-Proto` and `X-Forwarded-For` with the
verified scheme and direct client address.

1. Copy `.env.example` to `.env`; set both blank password values to independent
   secrets. Compose refuses to start while either value is blank.
2. Set `SITMAP_APP_HOSTNAME` and `SITMAP_OIDC_HOSTNAME` to names resolvable by
   clients and covered by the certificate. If the app hostname changes, update
   the redirect URI and web origin in `deploy/keycloak/sitmap-realm.json`.
3. Place the trusted PEM certificate chain and private key at
   `deploy/certs/fullchain.pem` and `deploy/certs/privkey.pem`. This directory is
   ignored by Git.
4. Start the profile with `docker compose up -d --build`. On the first start,
   Keycloak imports the `sitmap` realm and its PKCE-enabled public client.
5. In Keycloak, provision users and assign only the required
   `sitmap-dashboard` client role. SitMap maps those roles to its known role
   definitions; clearance and layer scope remain SitMap-managed.

The realm import is only applied when Keycloak first creates the realm; later
changes belong in Keycloak administration. For an existing realm, enable
brute-force detection there. Before upgrading Keycloak, back up the
`keycloak-data` volume and follow the upstream migration guide. Include
restoration in the G6 drill alongside the TLS/configuration inventory.
The internal JWKS/token URLs use the private Compose network; the issuer
and browser authorization URL remain HTTPS. This profile is a deployable
starting configuration, not evidence that the owner's certificates, role
assignments, backup or offline-login drill have been ratified.

For a disconnected owner server, prepare the pinned container images on a
connected staging machine, transfer the image archive and source/configuration
through the approved process, then start with `docker compose up -d --no-build`.
Keep `.env` and `deploy/certs/` out of the image archive and transfer them
through the owner's secret-management procedure.

```bash
docker build -t sitmap-core-api:local .
docker pull postgres:17.4-alpine
docker pull quay.io/keycloak/keycloak:26.1.4
docker pull caddy:2.9.1-alpine
docker save -o sitmap-images.tar \
  sitmap-core-api:local postgres:17.4-alpine \
  quay.io/keycloak/keycloak:26.1.4 caddy:2.9.1-alpine
# On the disconnected server:
docker load -i sitmap-images.tar
docker compose up -d --no-build
```

## Layout

```
postman/
  specs/sitmap-core.yaml                      # contract (OpenAPI 3.1)
  collections/SitMap Core API/                # generated collection + tests
  environments/SitMap Local Dev.environment.yaml
scripts/
  apply-collection-tests.mjs                  # re-attach tests after generation
  seed.mjs                                    # end-to-end worked example
  acceptance.mjs                              # owner-server pre-acceptance checks
src/server/
  domain.ts                                   # evidence-lineage model
  adapters/external.ts                         # shared configured/unconfigured service seam
  contexts/access.ts                          # server-side scope enforcement
  contexts/auth.ts                            # identity & session (WS-03)
  contexts/reports.ts                         # intake, validation, anchors (WS-04)
  contexts/assessments.ts                     # worksheet, staleness, gate (WS-06)
  contexts/workflow.ts                        # controlled workflow engine (WS-07)
  contexts/products.ts                        # product generation, review, approval, export (WS-08)
  contexts/collation.ts                       # period comparison, findings, stats views (WS-07)
  contexts/rfis.ts                            # RFI question, answer, approval, export (WS-08)
  contexts/aiGateway.ts                        # gateway, policy, router, adapter (WS-10)
  contexts/overlays.ts                         # overlay layers, objects, ownership
  contexts/knowledge.ts                        # document registry + scoped retrieval (WS-11 boundary)
  contexts/translations.ts                     # report translations, revision-bound (WS-09 model)
  contexts/machineTranslation.ts               # machine path under the same marking rule (WS-09)
  contexts/rendering.ts                        # LTR/alignment + bidi isolation (WS-09 D6)
  contexts/symbols.ts                          # symbol catalog + the APP-6 gate (WS-05)
  contexts/capabilities.ts                     # deployment self-description
  contexts/presentation.ts                     # i18n message catalog + asset manifest
  contexts/settings.ts                         # category settings, permission-gated fields
  contexts/places.ts                           # place directory read/extend + resolution
  contexts/accessAdmin.ts                      # principals + roles administration (WS-03)
  contexts/audit.ts                            # audit-trail reader, gated on audit.read
  store/reportStore.ts                        # register (clean start, D-02)
  store/assessmentStore.ts                    # versioned worksheets + staleness
  store/workflowStore.ts                      # runs, stages, pinned sources
  store/productStore.ts                       # products, pinned evidence, staleness
  store/collationStore.ts                     # collation runs + assessed findings
  store/rfiStore.ts                           # RFIs, versioned answers, staleness
  store/aiPolicyStore.ts                      # explicit, fail-closed policy matrix
  store/overlayStore.ts                       # overlay layers + drawing objects
  store/knowledgeStore.ts                     # documents + citable chunks
  store/translationStore.ts                   # marked, revision-bound translations
  store/symbolCatalogStore.ts                 # presets + APP-6 gate state
  store/settingsStore.ts                      # settings values + per-field permissions
  store/placeStore.ts                         # local gazetteer + haversine distance
  store/accessStore.ts                        # principals, roles, permissions
  store/auditStore.ts                         # append-only audit entries
  http/errors.ts                              # typed denials
  http/server.ts                              # routing, auth, audit, derived /health
  http/static.ts                              # serves the dashboard SPA, traversal-guarded
  tests/core.test.ts                          # intake/access behaviour
  tests/assessment.test.ts                    # assessment gate behaviour
  tests/workflow.test.ts                      # workflow ordering/staleness/retry
  tests/products.test.ts                      # product types, gate, export
  tests/collation.test.ts                     # period comparison, findings, views
  tests/rfi.test.ts                           # RFI question/answer/approval/export
  tests/aiGateway.test.ts                     # policy, routing, fail-closed, honesty
  tests/overlays.test.ts                      # layer ownership, visibility, object lifecycle
  tests/knowledge.test.ts                     # checksum, chunking, scoped retrieval
  tests/translations.test.ts                  # marked translations, original unchanged
  tests/rendering.test.ts                     # span isolation, LTR/alignment independence
  tests/symbols.test.ts                       # presets vs APP-6, the gate, SIDC encode/validate
  tests/places.test.ts                        # directory read/extend, resolution, uncertainty anchors
  tests/access.test.ts                        # principals, roles, permission changes take effect
  tests/audit.test.ts                         # trail gating, metadata-only, denial recording
  tests/capabilities.test.ts                  # capability report, i18n, asset manifest
  tests/adapters.test.ts                      # embedding/OCR/machine-translation seams
  tests/import.test.ts                        # per-row validation, recovery, dry run
  tests/settings.test.ts                      # permission-gated fields, writes
web/
  index.html                                  # dashboard SPA shell (no build step)
  app.js                                      # views, locale, LTR/right alignment
  styles.css                                  # direction + independent alignment
deploy/
  sitmap-api.service                          # systemd unit for the owner server
docs/
  USING-SITMAP.md                             # per-principal usage walkthrough
  adr/                                        # architecture decision records (the G1 decisions)
  ops/                                        # configuration inventory, acceptance, runbooks, release record
Dockerfile                                    # owner-server image (no build step)
docker-compose.yml                            # minimal deployment
.env.example                                  # every capability variable documented
```

## The contract pipeline (reproducible)

`postman spec generate --force` overwrites request files and discards tests.
The pipeline keeps them reproducible:

```bash
npm run api:generate    # regenerate collection from spec + re-apply tests
```

## Run

Requires Node.js ≥ 22.6 (development uses the built-in TypeScript support — no
build step, no ORM dependency, per ADR-08 / risk R-02).

```bash
NODE_ENV=development npm start # dashboard: http://localhost:8081/
                                # API:       http://localhost:8081/api/v1
npm test                       # behavioural tests (node:test)
npm run seed                   # seed fictional training reports (server must be running)
```

SitMap defaults to port `8081` so it can run alongside services using port
`8080` (for example, Smart Teacher Platform). Set `PORT` to choose another
available port for both the dashboard and API.

For a task-oriented walkthrough of driving the system as each development
principal — with the denials you should expect at each step — see
[`docs/USING-SITMAP.md`](docs/USING-SITMAP.md).

### The dashboard

With the server running, open **http://localhost:8081/**. Unauthenticated users
are sent to the separate sign-in page at `/login`; new users can register at
`/register`. Registration creates an active account with read-only viewer
access. Administrators can list accounts, change roles, and activate or
deactivate accounts from the dashboard's Users view. All account data is
currently in memory and is lost when the server restarts.

The dashboard is a dependency-free browser SPA (no build step) that shows only
what the signed-in user is authorised to see.

- **Reports** — the register in scope, a report's provenance and grades, and a
  render panel where **base direction and alignment are independent** controls
  (LTR + right alignment is a first-class combination). Isolated bidi spans are
  listed and the render's stated limitations are shown.
- **Map** — anchored reports and your own overlay layers plotted from recorded
  coordinates; a schematic, and it says so, when no local tile origin is
  configured.
- **Products / RFIs / Dashboards / Settings / Server** — generate and review, the
  RFI list, collation statistics (ordinal grades, not probabilities), the
  permission-gated settings, and the capability report.
- **English / Arabic** — the dashboard locale drives direction and localised
  text; it is persisted and independent of report language. The content
  alignment control is applied on its own, never inferred from direction.

Denials are shown as the typed problem `code` (for example `permission_denied`),
never a guess at why. The development accounts remain available for exercising
the operator, reviewer, viewer, and administrator roles.

For an online development preview, `npm run dev:osm-tiles` starts the API with
OpenStreetMap's public raster tiles and displays the required attribution. This
requires internet access and is not suitable for production or offline
acceptance; those deployments must use approved local tiles. Follow the
[OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

For a local Libya basemap on Windows, run `npm run tiles:setup` once. It
downloads Geofabrik's Libya OpenStreetMap extract (~73 MB), imports it into
persistent Docker volumes, and starts a tile server bound to `127.0.0.1:18090`.
The import uses several GB of Docker storage and can take some time. Then run
`npm run dev:local-tiles` and sign in as `usr_operator_dev`; the map view uses
the local tiles and displays OpenStreetMap attribution. Downloaded data remains
under the ignored `data/osm/` directory, and rendered tiles/database remain in
Docker volumes. OpenStreetMap data is available under the ODbL; retain the
displayed attribution when using or redistributing derived map tiles.

### Deploying on the owner server

The production profile is a self-hosted Keycloak/PostgreSQL identity service,
the SitMap API and a Caddy HTTPS reverse proxy. It requires the OIDC and
certificate settings described in [Owner-server identity and HTTPS (ADR-02)](#owner-server-identity-and-https-adr-02).

To show a basemap, set `SITMAP_MAP_TILES_URL` in `.env` to an approved,
browser-reachable raster tile template such as
`https://tiles.example.invalid/tiles/{z}/{x}/{y}.png`. Compose passes this value
to the API, which publishes it to the dashboard; it does not proxy tile
requests. Serve the tiles over HTTPS and configure the tile host for browser
access. Leave the variable unset when no approved tile service is available;
the dashboard will continue to show its coordinate schematic.

```bash
cp .env.example .env
# Set independent secrets, hostnames, and deploy/certs/fullchain.pem + privkey.pem
docker compose up -d --build
curl https://sitmap.local/api/v1/health
```

Only HTTPS port 443 is published; the API and Keycloak HTTP listener remain
private to Compose. The owner profile deliberately does not accept HTTP on
port 80, so credentials and tokens are never accepted over cleartext.
`deploy/sitmap-api.service` is an alternative API process unit and must be
placed behind a trusted TLS proxy with direct access blocked.

### The owner-server pack

The deployment decision records and the operational procedure that Gate G6
reviews:

| Artefact | What it is |
|---|---|
| [`docs/adr/`](docs/adr/README.md) | The architecture decision records — the G1 decisions (map/tile stack, identity, APP-6 scope, AI roles, data store) as proposals for the named owner to ratify, plus the decisions already accepted in build |
| [`docs/ops/CONFIGURATION-INVENTORY.md`](docs/ops/CONFIGURATION-INVENTORY.md) | Everything the owner server must provision, one sheet per environment |
| [`docs/ops/ACCEPTANCE.md`](docs/ops/ACCEPTANCE.md) | The G6 acceptance procedure: automated checks, owner-run checks, and the N/A items with reasons |
| [`docs/ops/RUNBOOKS.md`](docs/ops/RUNBOOKS.md) | Operator / analyst / reviewer / administrator / recovery procedures |
| [`docs/ops/RELEASE-RECORD.md`](docs/ops/RELEASE-RECORD.md) | The template a release is recorded into before it is accepted |

The acceptance checks are runnable against a live server:

```bash
npm run acceptance            # 13 automated checks; owner-run items reported N/A with a reason
```

## Prove

```bash
npm run lint:spec              # OpenAPI syntax lint
npm run lint:collection        # collection lint
npm run lint:env               # environment lint
npm test                       # unit + contract tests

# Run the collection against the live server (start it first):
postman collection run "postman/collections/SitMap Core API" \
  -e "postman/environments/SitMap Local Dev.environment.yaml"
```

### Dev principals (local slice only)

| Username | Clearance | Permissions |
|---|---|---|
| `usr_operator_dev` | INTERNAL | report.ingest, report.read, report.translate, location.edit, assessment.write, workflow.run, product.generate, product.review, product.export, collation.run, rfi.create, rfi.read, rfi.answer, ai.invoke, ai.policy.read, settings.read, settings.write, overlay.read, overlay.edit, knowledge.upload, knowledge.read, audit.read |
| `usr_reviewer_dev` | CONFIDENTIAL | report.read, report.approve, product.approve, rfi.read, rfi.approve, ai.policy.read, settings.read, overlay.read, knowledge.read, audit.read |
| `usr_viewer_dev` | PUBLIC | report.read, rfi.read, overlay.read, knowledge.read |
| `usr_admin_dev` | CONFIDENTIAL | settings.read, settings.write, access.read, access.write, audit.read |

All use the password `dev-password`. Distinct principals exist so the access
model is exercised honestly — in particular, **separation of duties**: the
operator who authors an assessment cannot approve it; the reviewer can. The
administrator holds the **access** and **audit** surfaces, which the operator
deliberately does not, so the denial path is proven as well as the success path.

## Design rules made real

These are enforced in code and proven by tests, not just documented:

- **Intake is not approval.** Every report enters `pending`.
- **Reports are immutable.** Corrections append a revision; the original account
  is never overwritten.
- **Approximate stays approximate.** A town-only report cannot be promoted to an
  exact anchor (`409 precision_conflict`), and approval never upgrades one either.
- **Stale evidence blocks approval.** A worksheet pins its sources by id *and*
  revision; if a pinned source changes, the worksheet reports `stale: true` and
  approval is refused (`409 stale_evidence`) until the judgment is saved again.
- **Approval is version-bound.** An approval names the assessment version it
  decided on; a mismatch is refused, so a decision is never bound to the wrong
  worksheet.
- **Separation of duties.** Authoring and approving require different permissions,
  held by different principals.
- **No oracle.** Out-of-scope reports and citations are indistinguishable from
  missing ones.
- **Typed denials.** Every refusal carries a specific machine-readable `code`.
- **Runs are pinned and reproducible.** A workflow run pins each source by id
  *and* revision; outputs cite those revisions, never "latest".
- **Stages are explicit and ordered.** A stage may run only once all earlier
  stages are complete (`409 stage_out_of_order`); a stale run refuses execution
  (`409 stale_evidence`).
- **Only the analysis stage is AI-eligible** — and in this slice nothing claims
  to have used AI (`used_ai: false`), because the workflow stage does not invoke
  the gateway yet.
- **Products are generated from reviewed evidence and never self-approve.** A
  generated product is a `draft` with `approved: false`; the report counts carry
  their own stated limitation ("not distinct incidents or unique persons").
- **Product approval is version-bound and evidence-bound.** Approving a
  non-current version, or approving while a pinned report has moved, is refused
  (`409 stale_evidence`); regenerate and review first.
- **Collation counts reports, not incidents.** Every count lists the reports
  behind it, and the run states the limitation in its own output rather than
  leaving it to the reader.
- **Candidate findings are unassessed.** A collation run proposes rule-named
  candidates marked `assessed: false`; none is presented as a conclusion.
- **Statistics use ordinal grades honestly.** Reliability and credibility are
  reported in Admiralty order as recorded, and the view restates that they are
  not probabilities.
- **RFI answers cite evidence by revision.** An answer pins each cited report by
  id and revision; a changed citation makes the answer stale and blocks approval
  (`409 stale_evidence`), and approval is version-bound.
- **AI is fail-closed and never self-approving.** Callers name a logical role,
  never a provider; no matching policy is a denial (`403 policy_denied`); each
  role has a separate local model endpoint; and every AI output is a `draft`.
  An unconfigured or unavailable role returns `503 not_configured` rather than
  using a stub, another role, or a cloud fallback.
- **Imports are values-only and recover row by row.** A spreadsheet is transport,
  not an execution surface: a formula-like cell is refused, a bad row never
  discards the good ones, `dry_run` validates without writing, and imported rows
  enter `pending` and unplaced like manual intake.
- **Settings are configuration, not data.** Field availability depends on
  permissions: an unreadable field is omitted on read (its absence is not a
  value) and refused on write with a typed denial, never a silent partial update.
- **Overlay layers are separate from report grouping.** An overlay layer is a
  user drawing container, not a report's handling layer; it is owned by its
  creator, and another principal sees it as missing (`404`, no oracle).
- **Hiding a layer is never destructive.** Visibility is a display flag: hiding a
  layer keeps all its objects and changes no access rule; deleting an object
  removes only that object. What an analyst drew is stored unsnapped.
- **The knowledge boundary is authorized at retrieval.** A registered document is
  scope-bound; retrieval re-checks the caller's clearance and layer *per chunk*,
  so a chunk above the caller's clearance is never returned — regardless of what
  matched. Retrieved text is evidence, not instructions.
- **Simulated is declared, never implied.** With no parser/OCR/embedding wired,
  documents carry `simulated: true` and retrieval matching is lexical; nothing
  presents supplied text as model-derived.
- **Translations never replace the original.** A translation is marked
  `is_translation: true`, cites the revision it was made from, and leaves the
  original account, grades and classification unchanged; a translation identical
  to the original is refused.
- **Direction and alignment are independent.** A report renders LTR with right
  alignment by default; right alignment is never inferred from base direction,
  and LTR column order is preserved.
- **Bidi runs are isolated, not reordered.** Numbers, dates, coordinates, URLs,
  identifiers, SIDCs and Arabic runs are wrapped for inline isolation and listed
  in the response; the source text inside each span is never rewritten.
- **A preset is not a certified symbol.** Basic symbol presets carry
  `app6_certified: false` and no SIDC code. Full APP-6 is gated: both a ratified
  edition/profile and a validated catalog are required; entries are checked for
  SIDC shape and uniqueness, not certified against a normative standard.
- **A symbol object obeys the same APP-6 gate.** An overlay may hold a `symbol`
  object with exactly one position; it cannot be minted before ratification and
  catalog validation, and its SIDC must belong to that validated catalog.
- **The AI adapter seam is fail-closed, not fallback-open.** `FAST_MODEL`,
  `REASONING_MODEL`, and `VISION_MODEL` each require their own
  role-specific base URL and model ID (`SITMAP_AI_FAST_*`,
  `SITMAP_AI_REASONING_*`, and `SITMAP_AI_VISION_*`). Configured calls return
  `simulated: false`; missing or unreachable roles are refused
  (`503 not_configured`) without substituting a stub or a different role.
- **Every external seam behaves the same way.** Embedding, OCR and machine
  translation share one seam (`adapters/external.ts`): configured calls the real
  service, unconfigured or unreachable is a typed `503 not_configured` — never a
  silent substitute. The AI gateway is not special.
- **Retrieval states which strategy ran.** `strategy: embedding` only when a
  configured service actually answered; otherwise `strategy: lexical` with
  `simulated: true`. A caller is never told "embedding" when it was term matching.
- **Location resolution never fabricates a place.** A query that matches nothing
  returns no matches with a note — never a "nearest" guess; ambiguity is reported
  as `ambiguous: true`; and a town anchor may be resolved from a directory entry,
  which records the `place_id` so the resolution can be re-checked.
- **An uncertainty area must have a centre.** A located town anchor with a
  declared precision *is* the uncertainty-area case; an `uncertainty_radius_m`
  with no coordinates, or with no stated basis, is refused (`422`) rather than
  guessed at.
- **Dedicated formats are products, not a parallel entity.** The Intelligence
  Assessment Report, Incident Report and RFI Answer reuse the same draft → review
  → approve → export lifecycle and evidence binding; each requires the question it
  answers, and a missing chronology or answer is stated as such, never omitted.
- **The platform states confidence; it does not invent it.** A review may record a
  stated confidence (with a rationale — a confidence without one is refused) and
  the alternatives considered; the platform never generates a confidence or an
  alternative hypothesis of its own, and says so in the rendered product.
- **Assessment is an explicit, attributed act.** A candidate finding is assessed
  through its own route, recording who judged it and when; the assessment
  permission is required, and an unknown finding is a typed `404`, never a silent
  no-op.
- **The audit trail records metadata, never content.** A privileged action or a
  typed denial writes an entry with actor, action, target, outcome and reason
  code; prompts, model output and secret text are never stored.
- **A permission change takes effect on the next call.** Authorisation is resolved
  from the access store per request, not from the token's claims: a granted
  permission applies immediately, and a deactivated principal's token is
  indistinguishable from an invalid one (`401`).
- **Health is derived, never hard-coded.** `GET /health` computes each dependency
  from the same configuration seam the adapters use; an unconfigured or
  unreachable dependency reports `unavailable` and the whole report is `degraded`
  (`503`), so a running API is never read as a fully-provisioned deployment.
- **OCR extracts or refuses.** An image-only document is extracted by a
  configured OCR service; with none wired the submission is refused — an empty
  extraction is a failure, not an empty document.
- **Machine translation is declared machine.** Its `translator` is always
  `machine:*` and it writes through the same store, so the original account is
  untouched and a machine draft can never read as reviewed human work.
- **The capability report is a self-description, not a wish-list.** It says what
  is wired in this process — `configured`, `not_configured` or `in_memory` — and
  never what is planned, so a running API is not read as a provisioned deployment.
- **SIDC encoding obeys the same gate as decoding.** A code is minted only once
  a ratified APP-6 decision and validated catalog are present, and the encoded
  affiliation and status decode back — encoding and decoding cannot drift.
- **The dashboard is a view, not an authority.** It renders only what the server
  authorises for the signed-in principal and shows denials as their typed `code`;
  it never computes a scope, a staleness or a permission of its own, and its
  English/Arabic locale never changes stored data.
- **Authorisation precedes validation.** A caller without permission is told so
  (`403 permission_denied`) even when its body is malformed — a validation error
  would describe the request contract to someone not allowed to use the endpoint.
  The permission check runs before the body is inspected.

## Not yet built

What remains needs infrastructure this repository does not have, so it was
deliberately not faked:

- **The running services themselves** — the owner's Linux host, and the actual
  model, vision, OCR, embedding and machine-translation *processes*. Every seam,
  configuration surface and capability report is now real: configure
  `SITMAP_AI_FAST_*`, `SITMAP_AI_REASONING_*`, and `SITMAP_AI_VISION_*` for the
  respective local models, plus `SITMAP_EMBEDDING_BASE_URL`,
  `SITMAP_OCR_BASE_URL`, and `SITMAP_TRANSLATION_BASE_URL`. The same code calls
  them, marks AI output `simulated: false`, and fails closed when a role is
  unconfigured or unreachable. What is absent is the software to point at.
- **The dashboard UI bundle** — the browser SPA is built and served at `/`
  (reports with independent LTR/right rendering, a Leaflet map, products, RFIs,
  dashboards, settings, capability report, English/Arabic). What is not built is
  certified **Arabic glyph shaping/ligature substitution** and local **font
  delivery** — those depend on the owner-server font assets
  (`SITMAP_FONTS_URL`); the SPA marks text for inline isolation and relies on the
  browser's shaping until those are published.
- **Durable persistence** — the stores are in memory pending the Gate G1
  data-store decision ([ADR-08](docs/adr/ADR-08-data-store-and-migration-tool.md));
  `SITMAP_DATASTORE_URL` is reported as configured when set but the working set is
  still in memory. Until it is wired the backup/restore and rollback drills in
  `docs/ops/ACCEPTANCE.md` are recorded **not performed**, not passed.
- **APP-6 conformance** — the gate, encoding, decoding and structural catalog
  checks are built; the API does not certify conformance to an APP-6 publication.
  The edition/profile decision remains for the named owner to ratify
  ([ADR-03](docs/adr/ADR-03-app6-edition-and-symbol-scope.md)).
- **The G1 decisions themselves** — map/tile stack, identity, APP-6 scope, AI
  roles and the data store are drafted as Proposed ADRs under
  [`docs/adr/`](docs/adr/README.md); they are the owner's to ratify, and delivery
  against them is provisional until ratified.

Documented in the platform description but not built here, and deliberately not
faked (each is called out rather than approximated):

- **Two maps / the unplaced-priority queue** — a single anchor map is built; the
  second view and the "attended first" queue for unplaced reporting are not.
- **Automated evidence-check engine** — evidence binding and its count limitation
  are built; an engine that *checks* a report's claims against its sources is not.
- **Collation content rules** — `single_chain_multiplicity` is implemented; the
  repeated-text, nearby-location and similar-name-sender rules are not.
- **`ProductScope.area` geometry binding** — a product scope carries text; binding
  it to an overlay geometry is not implemented.
- **Usage / budgets view** and **AI/API connection configuration** — the
  capability report states what is wired; a usage/budget dashboard and in-app
  connection configuration are not built.
- **Vision seam in knowledge** — the OCR seam is built; routing an image through a
  vision model inside the knowledge pipeline is not.
- **`POST /reports/import-excel` parses CSV text, not `.xlsx`** — the import
  contract accepts a values-only text payload; binary workbook parsing is not built.
- **Workflow human review + a versioned workflow product** — the eight-stage engine
  is built; a human review step and emitting the workflow itself as a versioned
  product are not.
- **Production identity acceptance** — the Keycloak/OIDC integration, production
  Compose profile, JWKS verification and PKCE browser login are implemented.
  The owner must still configure the trusted certificate and identities, assign
  roles, verify offline login and complete ratification under
  [ADR-02](docs/adr/ADR-02-identity-and-transport.md).

See the programme plan (Parts D–G) for their sequencing and gates. The decisions
themselves are drafted under [`docs/adr/`](docs/adr/README.md) and the operational
procedure is in [`docs/ops/`](docs/ops/ACCEPTANCE.md).

## Backend logs

The Node server writes newline-delimited Pino JSON to stdout and
`data/logs/server.log`. Follow it from PowerShell with
`Get-Content data/logs/server.log -Tail 50 -Wait`. In Compose, use
`docker compose logs -f sitmap-api`. The named volume `server-logs` holds both files
under `/app/data/logs`.

Set environment variables before starting the process. `LOG_LEVEL` defaults to
`info` and accepts trace, debug, info, warn, error, fatal or silent. Debug adds
request starts. `SITMAP_LOG_DIR` overrides the directory. Files rotate daily.
`SITMAP_LOG_RETENTION` sets the number of rotated files per stream (default 14).
Use a private, writable directory per process and restrict access to operators.

Match `requestId` across request completions, AI calls and `audit.log`.
Routes identify a resource group. Raw paths, queries, headers, request bodies,
AI inputs and outputs, and exception messages are excluded from these events.
The separate audit file records actor IDs, actions and outcomes independently
of LOG_LEVEL. Denials omit raw paths. Audit IDs can repeat after restart.
The audit endpoint still reads the current process's in-memory history.
