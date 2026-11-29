# SitMap — Greenfield Program Implementation Plan

**Program:** SitMap — Situation-Awareness & Incident-Analysis Platform (Rebuild)
**Document type:** Program design & delivery plan (Program Designer / Program Manager)
**Edition:** 1.0 — Program Plan Baseline
**Date:** 26 November 2026
**Status:** For steering-group approval — **D-01/D-02 ratified: greenfield clean-start rebuild (no migration)**
**Supersedes:** Incremental build on source baseline `f2cccd2` (treated as reference input only; production data **not** migrated — see D-02)

---

## 0. How to read this plan

This document designs the whole SitMap programme afresh. It assumes a **greenfield rebuild**: the existing build (referred to throughout the source description as baseline `f2cccd2`) is treated as *reference material and lessons-learned input only* — not as a code base to extend. Where the source document recorded unresolved production blockers (critical MapLibre and high Drizzle dependency findings, 12 Oct staging record with 406 passing tests), those become **design constraints and entry criteria**, not inherited debt.

The plan is organised as a stage-gated programme:

| Part | Content |
|---|---|
| A | Programme definition: vision, principles, scope |
| B | Solution architecture (target state) |
| C | API & data contracts |
| D | Operating model: workflow, governance, security, AI |
| E | Delivery plan: phases, WBS, milestones, gates |
| F | Programme management: RACI, risks, quality, cost, benefits |
| G | Assurance, compliance and acceptance |

A one-page **Decision Register** in Part F lists every choice this plan makes on the programme's behalf and who must ratify it.

---

# PART A — PROGRAMME DEFINITION

## A1. Vision

SitMap is a **self-hosted, browser-based situation-awareness and incident-analysis platform** that turns fragmented incoming information — field reports, internal system records, documents and images, and its own historical records — into a **traceable, human-approved situation picture** and a set of intelligence products.

The single non-negotiable property of the system is **evidentiary separation**:

> *Original evidence, analytical drafts, and human approval records remain permanently distinct.*

Every design decision in this plan is subordinate to that principle. A feature that improves speed or convenience but blurs the boundary between "what was reported", "what we think", and "what a human approved" is rejected or reworked.

## A2. Why the rebuild

The reference build proved the core workflow is viable but carried structural issues:

- **Dependency risk** — critical MapLibre and high Drizzle findings recorded as production blockers.
- **Feature truthfulness gap** — several capabilities were described as requested/proposed but risked being read as existing (APP-6 symbols, Arabic UI, RFI workspace, document ingestion).
- **Coupling** — the requested "layers as drawing overlays" model is conceptually different from existing "report-layer grouping", creating ambiguity that a rebuild can remove at the data-model level.

A greenfield build lets us: (1) choose dependencies deliberately, (2) make the CURRENT/TARGET distinction real in the code (not just in documentation), and (3) design the data model once, correctly, for evidence lineage.

## A3. Programme principles

| # | Principle | What it forces |
|---|---|---|
| P1 | **Evidence lineage is sacred** | Every derived object (assessment, product, RFI answer) links to source records by immutable ID + revision. No derived object can exist without traceable provenance. |
| P2 | **Nothing is approved by default** | Reports enter *pending*; the main map and products require explicit, versioned human approval. |
| P3 | **Approximate stays approximate** | Town anchors, uncertainty radii and unplaced reports are first-class, labelled, and can never be silently promoted to exact coordinates. |
| P4 | **AI proposes, humans dispose** | AI is a bounded service behind a gateway + policy + router. AI output is always a *draft*, never a product. |
| P5 | **Local-first, fail-closed** | Target runtime is the owner's Linux server with no cloud fallback. Missing service = clear failure, not silent external call. |
| P6 | **Least privilege by construction** | Access, classification and layer scope are enforced at every retrieval and AI boundary, not at the UI. |
| P7 | **Truthful status labelling** | Every user-facing capability carries a status: Available / Planned / Not implemented. The product itself never over-claims. |
| P8 | **Bilingual from the schema up** | Arabic/English and LTR/right-alignment are a data + rendering contract, not a skin. |
| P9 | **Reversible operations** | Updates, imports, workflow runs and rollbacks preserve newer operational data and prior versions. |

## A4. Goals & success measures

| Goal | Success measure (programme exit) |
|---|---|
| G1 Traceable situation picture | 100% of main-map entries resolve to an approved assessment with citations to original records |
| G2 Governed intake | Manual, map-selected and Excel-validated intake live; every report carries provenance and pending status |
| G3 Controlled analysis | Incident workflow with pinned source sets, saved stage outputs, human review, versioned product |
| G4 Honest uncertainty | Approximate locations, Admiralty grades and confidence reasons persisted and displayed distinctly |
| G5 Governed AI | Policy-gated AI with zero cloud fallback in local target; usage/audit metadata with no secret/prompt leakage |
| G6 Bilingual | Arabic + English dashboard and reports, LTR base + right alignment, verified on server-hosted fonts/tiles |
| G7 Operable deployment | Clean install, backup/restore test, verified release with passing acceptance and no critical dependency findings |
| G8 Trustworthy product surface | Every screen's status label matches reality (no proposed feature shown as available) |

## A5. Scope

**In scope (greenfield build):**

- Report register, intake paths (manual, map-selected, values-only Excel import with validation & recovery).
- Two map responsibilities: Analyst working map; main situation map behind approval gate.
- Layer model: user-created drawing/annotation overlays (multi-polygon, text, military symbols).
- Evidence assessment: Admiralty A–F / 1–6, criticality, classification, human confidence worksheet, stale-evidence detection.
- Collation & statistics dashboards (period vs. preceding equal period; evidence-quality views).
- Controlled incident workflow (8 stages, only analysis optionally AI) + human review + versioned product.
- Products: Daily SITREP, Weekly trends, Selected-area assessment, Early-warning bulletin, Intelligence gaps register; Markdown/JSON export.
- **Recommended dedicated formats** designed as first-class types in the rebuild: Intelligence Assessment Report, Incident Report, RFI Answer (with RFI workspace).
- Governance: roles, permissions, clearance, layer scope, custom roles, audit.
- AI service boundary: Gateway + policy + Router + adapters; local model roles (FAST/REASONING).
- Owner-server deployment: local models, processing software (parser/OCR/vision/translation/embeddings), local map tiles.
- Bilingual (Arabic/English) UI and report rendering, LTR/right-aligned.

**Out of scope (unless later change-controlled):**

- Automatic connectors to external operational/messaging systems (design placeholder only).
- Real-time streaming feeds.
- Mobile native apps (responsive web only).
- Public/cloud hosting; cloud AI fallback in the local target.
- **Data migration from baseline `f2cccd2` — decided (D-02): clean start. The rebuild begins with an empty operational data store; the baseline is reference material for requirements and lessons only, not a source of production records.**

> **Decided at G0 (D-02):** This is a greenfield, clean-start programme. No records, users, assessments or products from the baseline build will be migrated. If historical baseline data must be retained for legal/record-keeping reasons, it is preserved **outside** the new platform as a read-only archive and is not a delivery dependency.

## A6. Stakeholders & roles

| Stakeholder | Interest | Programme role |
|---|---|---|
| Owner / Sponsor | Owns the server, models, tiles, policy authority | Approves gates, funds, owns policy |
| Programme Manager (you) | Delivery, risk, budget, gate readiness | Accountable for plan |
| Product Owner / Intelligence lead | Workflow fidelity, analyst needs | Prioritises backlog, acceptance of workflows |
| Solution Architect | Architecture, contracts, dependency choices | Owns Parts B–D |
| Security & Compliance | Classification, residency, least privilege | Approves security gates |
| Analysts / Reviewers / Operators / Admins | Day-to-day users | Acceptance testing, UAT |
| Server/Platform Engineer | Linux deployment, backups, releases | Owns deployment workstream |
| AI/ML Engineer | Local models, OCR/vision, embeddings | Owns AI service workstream |

---

# PART B — SOLUTION ARCHITECTURE (TARGET STATE)

## B1. Architectural layering

```
┌──────────────────────────────────────────────────────────────┐
│  Frontend (browser SPA) — Analyst workspace, main Map,        │
│  Products, Dashboards, Settings. Arabic/English, LTR/right.   │
└───────────────▲──────────────────────────────────────────────┘
                │ trusted HTTPS, session + scope checks
┌───────────────┴──────────────────────────────────────────────┐
│  Backend API layer — authN/authZ, tenant/org isolation,       │
│  classification checks, report register, workflow, products.  │
└───────▲───────────────▲───────────────▲──────────────────────┘
        │               │               │
┌───────┴─────┐ ┌───────┴──────┐ ┌──────┴──────────────────────┐
│ Core domain │ │ Geo service  │ │ Workflow & collation engine │
│ services    │ │ (tiles,      │ │ (stages, pinned sources,    │
│ (evidence,  │ │  layers,     │ │  stage outputs, freshness)  │
│  grading)   │ │  anchors)    │ │                              │
└───────┬─────┘ └───────┬──────┘ └──────┬──────────────────────┘
        │               │               │
        └───────────────┴───────┬───────┘
                                │
┌───────────────────────────────┴──────────────────────────────┐
│  AI Service Boundary: Gateway → Policy → Router → Adapters    │
│  (OpenAI-compatible / Anthropic / local) — logical roles      │
│  FAST_MODEL, REASONING_MODEL. No implicit fallback.           │
└───────────────────────────────┬──────────────────────────────┘
                                │
┌───────────────────────────────┴──────────────────────────────┐
│  Local infrastructure (owner Linux server): models, parsers,  │
│  OCR/vision, translation, embeddings, map tiles/styles/fonts, │
│  operational data stores, backups.                            │
└──────────────────────────────────────────────────────────────┘
```

**Design rule:** access and classification checks execute **server-side at every boundary** — API, retrieval, AI gateway, export. The UI reflects permissions but never *is* the permission.

## B2. Bounded contexts (services)

| Context | Responsibility | Owns data |
|---|---|---|
| **Identity & Access** | Sign-in, membership, roles, permissions, clearance, layer scope | users, roles, permissions, scopes |
| **Report Register** | Intake, provenance, grading, classification, pending state | reports, report_revisions, provenance |
| **Geo & Locations** | Place directory, town anchors, precision/uncertainty, map view prefs, layers & overlay objects | places, anchors, layers, overlay_objects, map_prefs |
| **Assessment** | Evidence worksheet, confidence, supporting/conflicting links, staleness | assessments, evidence_links, confidence_records |
| **Workflow Engine** | Stage definitions, pinned source sets, attempts, stage outputs, freshness | workflow_runs, stages, stage_outputs, attempts |
| **Collation & Statistics** | Period comparison, candidate findings, dashboards, contributing records | collation_runs, findings, stats_views |
| **Products** | Product types, generation, review, versioned approval, export | products, product_versions, approvals, exports |
| **AI Gateway** | Policy enforcement, routing, adapters, usage/audit | ai_policy, ai_calls, usage_metrics |
| **Knowledge & Retrieval** *(planned)* | Upload, checksum, parse/OCR, chunking, embedding, citations | documents, chunks, embeddings, extraction_meta |
| **Audit & Governance** | Config-change history, safe audit metadata, approval ledger | audit_events, approvals_ledger |

## B3. Key architectural decisions (ADRs)

| ADR | Decision | Rationale | Consequence |
|---|---|---|---|
| ADR-01 | **Map engine chosen at gate G1 via spike** (MapLibre + server tiles, or equivalent) | Baseline had critical MapLibre findings; greenfield must verify licence, offline tiles, glyphs/sprites | Gate G1 cannot close until spike passes |
| ADR-02 | **Immutable evidence, mutable derived objects** | Supports P1; enables versioning & rollback | Storage cost; requires revision model |
| ADR-03 | **Everything versioned, approvals bind to a version hash** | Prevents silent replacement of validated assessments | All product/assessment entities need version IDs |
| ADR-04 | **AI behind policy+router; fail-closed** | Compliance & residency | Some prompts unavailable until policy permits |
| ADR-05 | **Layers as overlay containers** (distinct from report-layer grouping) | Removes baseline ambiguity | Two-layer mental model must be documented for users |
| ADR-06 | **Local model roles, not model names, in business logic** | Model swap without code change | Router config is the only place model IDs live |
| ADR-07 | **Bilingual at schema level** (i18n keys + direction/alignment flags on report entities) | P8; avoids retrofit | Slightly more schema upfront |
| ADR-08 | **Postgres-family relational store** (pending dependency review) | Baseline Drizzle findings; greenfield re-picks ORM/migration tool | Drive dependency review into Gate G1 |

## B4. Non-functional requirements

| Attribute | Target |
|---|---|
| Deployment | Owner Linux server; local models/tiles/processing; works with external internet disabled after identity/deps configured |
| Availability | Single-server target; graceful degradation; clear failure states |
| Security | Server-side authZ; secrets server-held; no secrets/prompts in logs, screenshots, reports, audit |
| Privacy/residency | Local/private processing in target; RESTRICTED cloud only with explicit authorization |
| Auditability | Every approval and config change recorded with actor, time, object, version |
| Performance | Interactive map & register at defined pilot data volumes; AI calls async with progress states |
| Accessibility/i18n | Arabic shaping + Unicode bidi inside LTR paragraphs; inline isolation for IDs/coords/SIDC |
| Recoverability | Backup/restore tested; app rollback preserves newer operational data |

---

# PART C — API & DATA CONTRACTS

## C1. Contract-first delivery

Per the api-engineer practice, the intended contract is established **before** implementation so an intended change is distinguishable from a regression, and so one source of truth can generate spec, mocks, tests, and SDKs.

Deliverable: a **Postman collection** per bounded context that *runs*, kept in local files (`postman/`) for diff/review/reuse in Git and CI. From that single source the CLI produces OpenAPI, a mock, and a performance suite.

## C2. Core resource model (evidence lineage spine)

```
Report (immutable revision chain)
 ├─ provenance (source_category, original_text, sender, event_time, receipt_time,
 │              system_ref | filename/page)
 ├─ grading (reliability A–F, credibility 1–6, criticality, classification)
 ├─ location (anchor_kind: exact|town|unplaced, coords?, precision, uncertainty_radius?,
 │            basis_note)
 └─ status (pending|in_review|assessed|published)

Assessment (derived, versioned)
 ├─ refs → Report revisions (supporting | conflicting)
 ├─ confidence (level, rationale, alternatives, gaps, independence_basis, freshness)
 └─ links → WorkflowRun, Product

WorkflowRun (pinned source set, stage outputs, attempts, freshness state)
 └─ Product (type, version, review notes, approval{actor,time,version_hash}, export)
```

**Invariant:** a derived object's `refs` are to **immutable revisions**, never to "current".

## C3. API surface (representative, contract-first)

| Domain | Endpoint (indicative) | Notes |
|---|---|---|
| Auth | `POST /auth/session` | Identity service integration |
| Reports | `POST /reports` | Manual intake; returns pending record |
| Reports | `POST /reports/import-excel` | Validates, maps, returns per-row outcome |
| Reports | `GET /reports/{id}` / `GET /reports/{id}/revisions` | Provenance + revision chain |
| Locations | `POST /reports/{id}/anchor` | Town/exact with precision + basis (audited) |
| Assessments | `POST /reports/{id}/assessment` | Draft; requires evidence links |
| Workflow | `POST /workflow-runs` , `POST /workflow-runs/{id}/stages/{stage}/run` | Pins sources; async |
| Products | `POST /products` , `POST /products/{id}/approve` , `GET /products/{id}/export?format=md|json` | Version-bound approval |
| RFI | `POST /rfis` , `POST /rfis/{id}/answer` , `POST /rfis/{id}/approve` | Planned workspace |
| Collation | `POST /collation-runs` , `GET /stats/{view}` | Period vs. equal preceding period |
| AI Gateway | `POST /ai/gateway/invoke` (internal) | Policy + router; never public |
| Settings | `GET/PUT /settings/{category}` | Field availability depends on permissions |

## C4. Contract quality rules

- Every mutation returns the affected **version/revision** and an audit correlation ID.
- Denials are explicit and typed (permission / classification / policy / staleness) — never a generic error.
- Exports and AI responses carry citation arrays; the API never returns a derived claim without its source refs.
- Contracts name **logical AI roles**, never provider/model IDs.

## C5. Validation strategy

| Layer | Method |
|---|---|
| Contract | Collection assertions per endpoint (auth, shape, invariants) |
| Behaviour at risk | Imports, approval gate, staleness, AI-denial paths get dedicated tests |
| Simulation | Run dependent services against mocks (e.g. AI gateway, identity) using api-simulation |
| Performance | `postman performance run` on register/import/map endpoints |
| Live | Pilot UAT against owner server |

Contract, tests and mocks live in local files so changes diff in Git and can run in CI (see ci-integration at implementation stage).

---

# PART D — OPERATING MODEL

## D1. The end-to-end workflow (target)

1. **Intake** — Operator records field account / authorized system extract / transcribed document text, or imports validated Excel rows. All enter `pending`.
2. **Location** — Analyst resolves to exact, town-anchor (approx, labelled) or unplaced. Never silently precise.
3. **Assessment** — Analyst builds evidence worksheet: grades, supporting/conflicting links, confidence + rationale, alternatives, gaps, independence basis.
4. **Controlled workflow (optional)** — Pinned source run, 8 stages; only *analysis* may use AI. Stage outputs saved; temporary failures retryable.
5. **Human review** — Analyst corrects; staleness re-checked; reviewer approves the specific version.
6. **Publication** — Source reports gate to the main map; workflow products get their own versioned approval.
7. **Products & collation** — SITREP/trends/area/warning/gaps + dedicated formats; dashboards summarise accessible scope with drill-down to evidence.
8. **Governance** — Roles, clearance, layer scope, AI policy, audit throughout.

## D2. Two maps, one gate

- **Analyst map:** working view; pending/unplaced/priority queue; provisional anchors; uncertainty areas.
- **Main map:** only assessed, located, human-approved reporting.
- **Gate:** publication requires authorized approval + assessment + note + coordinates + location confirmation. Approval never converts approx → exact.

## D3. Layer model (resolved)

Two distinct concepts, clearly named in UI and schema:

- **Report-layer grouping** — organisational grouping of reports (existing concept).
- **Overlay layer** — user-created drawing/annotation container holding *multiple* polygons, text labels, and military symbols; one checkbox controls all owned objects; hiding never deletes or changes permissions.

Full APP-6 military symbols: **target**, gated on agreeing the APP-6 edition/profile, validating catalog, SIDC coding, affiliations, status, echelon and modifiers. Basic presets ≠ APP-6 certification.

## D4. Governance & security model

| Control | Rule |
|---|---|
| Roles | Administrator, Operator, Analyst, Reviewer, Viewer; custom roles; least privilege |
| Access | Membership + permissions + clearance + layer scope, enforced server-side |
| Classification | PUBLIC / INTERNAL / CONFIDENTIAL / RESTRICTED, separate from credibility |
| AI policy | Policy must permit org, classification, provider, model, endpoint; no matching policy = denial; RESTRICTED cloud needs explicit authorization |
| Secrets | Server-held; never in reports, spreadsheets, screenshots, logs, audit notes |
| Audit | Configuration changes, approvals, AI usage metadata (actor/task/provider/role/routing/latency/usage) — no prompt or secret content |

## D5. AI service boundary

- Gateway → Policy → Router → Adapters; adapters for OpenAI-compatible, Anthropic, and local services.
- Business logic references **logical roles** (FAST_MODEL, REASONING_MODEL); Router maps to authorized configured destinations and **never widens permission via fallback**.
- Text-only model ≠ vision/OCR. Image analysis needs an explicitly approved vision-capable model.
- Knowledge retrieval: provider-independent authorization; tenant/classification/citations preserved; retrieved text treated as **evidence, not instructions**.

## D6. Bilingual & report presentation

- Dashboard: Arabic/English selector; localised navigation, labels, filters, validation, charts, Settings; persisted without changing scope/data.
- Reports: **LTR base direction + right alignment** as *independent* settings; LTR table-column order preserved; Arabic shaping + bidi inside LTR paragraph with inline isolation for names/numbers/dates/coords/URLs/source IDs/SIDC.
- Report language selectable independently of dashboard language; translations marked; grades/classification/source unchanged.
- Fonts, glyphs, sprites, map styles served locally; acceptance on real server.

---

# PART E — DELIVERY PLAN

## E1. Phase model (stage-gated)

| Phase | Name | Objective | Exit gate |
|---|---|---|---|
| P0 | Mobilisation & Discovery | Confirm scope, stakeholders, environment inventory, dependency strategy | **G0** Plan approved, environment inventory signed |
| P1 | Foundation & Architecture | Contracts, data model, dependencies spike, CI, security baseline | **G1** Architecture + dependency findings cleared; contract baseline published |
| P2 | Core Evidence Platform | Register, intake (manual/map/Excel), grading, location, two maps, layers | **G2** Traceable intake → approved publication demonstrable |
| P3 | Analysis & Workflow | Assessment worksheet, staleness, controlled workflow, collation, stats | **G3** Controlled workflow + human review + dashboards accepted |
| P4 | Products & Bilingual | Five existing products, three dedicated formats, RFI, Arabic/English, exports | **G4** Products approved & bilingual acceptance passed |
| P5 | AI & Knowledge | Gateway/policy/router, local model roles, knowledge retrieval (upload/OCR/vision) | **G5** Governed AI + retrieval live, zero cloud fallback |
| P6 | Owner-Server Deployment | Local models/tiles/processing, backup/restore, verified release, acceptance | **G6** Server acceptance + release record |
| P7 | Pilot & Handover | Pilot with real users, tuning, training, operational handover | **G7** Production go-live approval |

## E2. Workstreams (WBS level 2)

| WS | Workstream | Primary phases |
|---|---|---|
| WS-01 | Programme management & governance | all |
| WS-02 | Architecture & contracts (Postman/OpenAPI, mocks) | P1–P4 |
| WS-03 | Identity, access & audit | P1–P2 |
| WS-04 | Report register & intake (+Excel validation/recovery) | P2 |
| WS-05 | Geo, layers & symbol catalog | P2, P5 |
| WS-06 | Assessment & evidence worksheet | P3 |
| WS-07 | Workflow engine & collation/stats | P3 |
| WS-08 | Products & dedicated formats & RFI | P4 |
| WS-09 | Bilingual & report rendering | P4 |
| WS-10 | AI gateway, policy, router, local models | P5 |
| WS-11 | Knowledge & retrieval (upload/OCR/vision/embeddings) | P5 |
| WS-12 | Owner-server deployment & ops | P6 |
| WS-13 | QA, security & assurance | all |
| WS-14 | Training, pilot & handover | P7 |

## E3. Indicative schedule (weekly, relative)

| Phase | Weeks (indicative) | Parallel notes |
|---|---|---|
| P0 | 1–3 | Inventory + stakeholder alignment |
| P1 | 4–9 | Dependency spike runs in parallel with contract baseline |
| P2 | 10–19 | Geo/layers parallel with intake |
| P3 | 20–29 | Workflow parallel with collation/stats |
| P4 | 30–39 | Bilingual parallel with products |
| P5 | 40–49 | Model + knowledge tracks parallel |
| P6 | 50–55 | Deployment hardening + acceptance |
| P7 | 56–62 | Pilot + handover |
| **Total** | **~62 weeks (≈14 months)** | Assumes a 6–9 person core team |

> Schedule is a planning baseline. Gate G1 dependency findings and the APP-6 edition decision (D-05) are the two most likely schedule movers.

## E4. Milestones (as gates)

| Gate | Date (indicative) | Criterion |
|---|---|---|
| G0 Plan approved | Week 3 | This document ratified; environment inventory complete |
| G1 Architecture frozen | Week 9 | Contracts baseline published; **critical dependency findings cleared**; ADR-01/ADR-08 closed |
| G2 Evidence platform | Week 19 | Pending→approved traceability demonstrated end-to-end |
| G3 Analysis accepted | Week 29 | Staleness + workflow + dashboards pass UAT |
| G4 Products & bilingual | Week 39 | Approval-bound products + bilingual acceptance |
| G5 Governed AI | Week 49 | Policy denial + no-fallback validated; retrieval citations verified |
| G6 Deployment | Week 55 | Clean install, backup/restore, verified release |
| G7 Go-live | Week 62 | Production acceptance signed |

---

# PART F — PROGRAMME MANAGEMENT

## F1. RACI (condensed)

| Activity | PM | Architect | Product Owner | Security | Engineer | Analyst |
|---|---|---|---|---|---|---|
| Plan & gates | A/R | C | C | C | C | I |
| Architecture & contracts | C | A/R | C | C | C | I |
| Intake / register | C | C | A | C | R | R |
| Assessment & workflow | C | C | A | C | R | A/R |
| Products & bilingual | C | R | A | C | R | R |
| AI gateway & policy | C | A | C | A | R | I |
| Deployment & ops | A | C | I | C | R | I |
| Assurance | A | C | C | A/R | C | C |

*(A=accountable, R=responsible, C=consulted, I=informed)*

## F2. Cadence & controls

- **Weekly:** delivery standup; blocker log; risk review (living register).
- **Fortnightly:** architecture/contract review; dependency hygiene review.
- **Per gate:** formal gate review with evidence pack (tests, acceptance, dependency scan, security sign-off).
- **Change control:** scope/schedule/cost changes via Change Request; any change touching evidence integrity or approvals requires Security + Product Owner.

## F3. Risk register (top)

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| R-01 | Map engine/tile stack fails offline-tile or licence test | Med | High | Dependency spike at G1; ADR-01; fallback shortlist | Architect |
| R-02 | ORM/migration dependency findings (Drizzle-class) recur | Med | High | Greenfield dependency review gate; pin & scan | Architect |
| R-03 | APP-6 edition/profile undecided → symbol scope creep | High | Med | Mandate decision at G1; phase full APP-6 after basics | Product Owner |
| R-04 | Local model quality insufficient (analysis/vision/OCR) | Med | High | Early model quality validation on real server; capability declaration | AI Engineer |
| R-05 | Bilingual/bidi defects in exports | Med | Med | Dedicated acceptance with mixed-script tests; server fonts | Engineer |
| R-06 | AI policy gaps block needed prompts | Med | Med | Policy matrix designed at G1; denial-path testing | Security |
| R-07 | ~~No production data migration path from baseline~~ **Closed by D-02 (clean start)**; residual risk is that historical baseline records are needed for audit/legal after go-live | Low | Med | Preserve baseline as read-only external archive; no migration dependency in delivery | PM |
| R-08 | Scope creep from "requested/proposed" features | High | Med | Truthful status labelling (P7); change control | PM |
| R-09 | Secrets/prompt leakage into logs/audit/screenshots | Low | High | Secret hygiene tests; audit content rules | Security |
| R-10 | Deployment rollback loses newer operational data | Low | High | Backup/restore + rollback drills at G6 | Engineer |

## F4. Quality & definition of done

**Per feature DoD:** contract updated & published → tests (contract + behaviour-at-risk) pass → security/classification check → status label correct (Available/Planned) → Arabic/English + LTR/right rendering verified → audit events emitted → export includes citations & scope.

**Programme DoD:** all gates G0–G7 met; dependency scan clean of critical/high blockers; backup/restore proven; bilingual acceptance signed; AI no-fallback proven; audit ledger inspected.

## F5. Indicative budget (order-of-magnitude)

| Cost line | Basis | Indicative |
|---|---|---|
| Core team (6–9 FTE, ~14 months) | Blended rate | £0.9M–£1.6M |
| Owner-server hardware/models/tiles | Owner-provided | Owner-borne |
| Licensing (map/data/model) | Per owner policy | Owner-borne / TBD |
| Assurance (security test, penetration) | External | £60k–£120k |
| Contingency | 15–20% | as per risk |

> Figures are planning placeholders for the owner's cost model; currency/rates to be set at G0.

## F6. Benefits realisation

| Benefit | Measure | Baseline | Target |
|---|---|---|---|
| Traceability | % main-map entries with approved assessment + citations | n/a (greenfield) | 100% |
| Honest uncertainty | % approximate anchors correctly labelled | n/a | 100% |
| Governed AI | % AI calls with matching policy & no cloud fallback | n/a | 100% |
| Bilingual | Acceptance test pass rate | 0 | 100% |
| Operability | Backup/restore + rollback drill success | 0 | Pass |

## F7. Decision register (must be ratified)

| ID | Decision | Owner | Needed by |
|---|---|---|---|
| D-01 | Greenfield rebuild (this plan) vs. incremental — **DECIDED: greenfield** | Sponsor | G0 |
| D-02 | Migration vs. clean start from baseline — **DECIDED: clean start, no migration** | Sponsor + PM | G0 |
| D-03 | Map engine/tile stack (ADR-01) | Architect | G1 |
| D-04 | Data store + ORM/migration tool (ADR-08) | Architect | G1 |
| D-05 | APP-6 edition/profile & symbol scope | Product Owner + Sponsor | G1 |
| D-06 | AI logical roles & local model capability set | AI Engineer + Owner | G1 |
| D-07 | Budget, currency & contingency | Sponsor | G0 |
| D-08 | Authentication/identity service standard | Security + Architect | G1 |

---

# PART G — ASSURANCE, COMPLIANCE & ACCEPTANCE

## G1. Security assurance

- Threat model per bounded context; focus on evidence tampering, approval bypass, scope escalation, leak paths.
- Secret hygiene: automated scan for credentials in code, config, exports, audit records.
- Penetration test before G6; remediation tracked to closure.

## G2. Compliance & residency

- Classification handling matrix verified per environment.
- AI policy matrix: every (org × classification × provider × model × endpoint) combination explicit; unknown = deny.
- Local target tested with external internet disabled.

## G3. Dependency & supply-chain assurance

- Every dependency pinned; automated vulnerability scan at each gate.
- **Gate G1 and G6 must show zero critical and zero high production blockers** (directly addressing the baseline's MapLibre/Drizzle findings).

## G4. Acceptance criteria (programme)

| Area | Acceptance |
|---|---|
| Evidence integrity | Derived objects resolve to immutable revisions; approval bound to version |
| Approval gate | Main map + products only after authorized, versioned approval |
| Uncertainty | Approx/town/unplaced first-class; no silent precision promotion |
| AI governance | Denial paths correct; no fallback; no secret/prompt leakage |
| Bilingual | Arabic + English UI/report; LTR + right alignment independent; mixed-script safe |
| Deployment | Clean install; backup/restore; rollback preserving newer data; works offline |
| Truthfulness | Every capability labelled Available/Planned/Not implemented |

## G5. Handover

- Operator/analyst/reviewer/admin runbooks.
- Configuration inventory: model endpoints/IDs/capabilities, processing software versions, tile coverage/zoom/dataset versions, identity/HTTPS config.
- Release record: version, tests, backup/restore evidence, responsible operator, release decision.
- Training material with synthetic data only.

---

## Appendix 1 — Traceability to source description

| Source topic | Where addressed |
|---|---|
| Four source categories | A5, D1, WS-04, WS-11 |
| Two maps / approval gate | D2, E1 (G2) |
| Layers & APP-6 | D3, R-03, D-05 |
| Admiralty grades / confidence | C2, D1, Part C |
| Collation & statistics | WS-07, D1 |
| Controlled workflow (8 stages) | D1, WS-07 |
| Five products + three proposed | A5, WS-08 |
| RFI workspace | A5, WS-08 |
| Bilingual/LTR | D6, WS-09 |
| Owner-server deployment | A5, WS-12, Part G |
| AI gateway/policy/router | D5, WS-10 |
| Roles/permissions/governance | D4, WS-03 |
| Baseline blockers (MapLibre/Drizzle) | A2, G3, R-01/R-02 |

## Appendix 2 — Glossary

| Term | Meaning |
|---|---|
| Anchor | Stored location: exact, town (approx), or unplaced |
| Admiralty grades | Source reliability A–F and information credibility 1–6; F/6 = cannot be judged |
| Pinned source set | Immutable snapshot of report revisions used by a workflow run |
| Staleness | State where referenced evidence changed, invalidating a worksheet/product approval |
| Overlay layer | User-created drawing/annotation container (distinct from report-layer grouping) |
| Gateway/Policy/Router | AI boundary enforcing permitted destination and preventing fallback |

---

*End of plan. This document is a planning baseline; it neither installs services nor certifies deployment readiness. Ratification of the Decision Register (F7) at G0 authorises Phase P1.*