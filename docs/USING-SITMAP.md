# Using SitMap as different users

This guide shows how to drive the local SitMap slice as each of the three
development principals, and how to seed a worked example first so there is
something to act on.

It reflects the running service in this repository. Where a rule is enforced
server-side, the guide says so and shows the denial you should get — the point is
that permissions are proven, not described.

## Contents

- [Before you start](#before-you-start)
- [The principals](#the-principals)
- [What each role can and cannot do](#what-each-role-can-and-cannot-do)
- [Seed a worked example](#seed-a-worked-example)
- [Using the dashboard (browser)](#using-the-dashboard-browser)
- [Walk through as the operator](#walk-through-as-the-operator)
- [Walk through as the reviewer](#walk-through-as-the-reviewer)
- [Walk through as the viewer](#walk-through-as-the-viewer)
- [Walk through as the administrator](#walk-through-as-the-administrator)
- [Permissions in action (the denials to expect)](#permissions-in-action-the-denials-to-expect)
- [Reset](#reset)
- [Running without curl](#running-without-curl)

> **Deployment:** see the README's "Deploying on the owner server" for
> `Dockerfile`, `docker-compose.yml`, `deploy/sitmap-api.service` and
> `.env.example`. Every model / OCR / embedding / translation service and every
> static asset origin is optional — unset means that capability is reported
> `not_configured` and the API stays up.

---

## Before you start

```bash
npm start      # dashboard: http://localhost:8081/
               # API:       http://localhost:8081/api/v1
npm test       # behavioural tests, no server needed
```

- Base URL: `http://localhost:8081/api/v1`
- SitMap uses port `8081` by default to avoid port `8080`, which may be used by
  Smart Teacher Platform. Set `PORT` to use another available port.
- Auth: `POST /auth/session` with a username and password returns a bearer token.
  `POST /auth/register` creates a least-privilege viewer account.
  Send it as `Authorization: Bearer <token>` on every other request.
- All four development principals use the password `dev-password`.
- Self-service accounts have PUBLIC clearance and read-only viewer permissions;
  an administrator can manage roles and account activation in the Users view.
- Data is **in memory**: everything is lost when the server restarts. There is no
  database yet (the data-store is a Gate G1 decision). This is why seeding exists.

Every mutating request returns an `X-Audit-Id` header, and failures return a JSON
problem with a machine-readable `code` (for example `permission_denied`). Read
the `code`, not the message.

## The principals

| Username | Display name | Clearance | Layer scope | Purpose |
|---|---|---|---|---|
| `usr_operator_dev` | Operator (Dev) | INTERNAL | `training-libya` | The analyst: intake, locate, assess, run the workflow, generate products, raise/answer RFIs, invoke AI, edit overlays, upload knowledge, translate, assess findings, register places. |
| `usr_reviewer_dev` | Reviewer (Dev) | CONFIDENTIAL | `training-libya` | The approver: approve assessments (publish reports), approve products and RFI answers. Reads, but does not author. |
| `usr_viewer_dev` | Viewer (Dev) | PUBLIC | `training-libya` | The consumer: reads published reporting and approved answers, plus PUBLIC knowledge. Writes nothing. |
| `usr_admin_dev` | Administrator (Dev) | CONFIDENTIAL | `training-libya` | The administrator: manage principals, roles and permissions, write settings, and read the audit trail. Nothing analytical. |

`org_id` is `org_training` for all four. The org is the same on purpose: the
interesting separation here is by **permission and clearance**, not by
organisation.

## What each role can and cannot do

| Capability | Operator | Reviewer | Viewer | Administrator |
|---|:--:|:--:|:--:|:--:|
| Read reports (in clearance and layer) | yes | yes | yes | yes |
| Intake reports / import spreadsheet | yes | no | no | no |
| Edit location anchor | yes | no | no | no |
| Read the place directory / resolve a place | yes | yes | yes | yes |
| Register a place | yes | no | no | no |
| Write assessment worksheet | yes | no | no | no |
| **Approve / publish a report** | **no** | yes | no | no |
| Start and run a workflow | yes | no | no | no |
| Generate / review a product | yes | no | no | no |
| **Approve a product** | **no** | yes | no | no |
| Export a product | yes | no | no | no |
| Run collation / read statistics | yes | no | no | no |
| Assess a candidate finding | yes | no | no | no |
| Raise / answer an RFI | yes | no | no | no |
| **Approve an RFI answer** | **no** | yes | no | no |
| Invoke the AI gateway | yes | no | no | no |
| Read the AI policy matrix | yes | yes | no | no |
| Read settings | yes | yes | no | yes |
| Write settings | yes | no | no | yes |
| Manage principals / roles | no | no | no | yes |
| Read the audit trail | yes | yes | no | yes |
| Create / edit overlay layers | yes | no | no | no |
| Read own overlay layers | yes | yes (own only) | yes (own only) | yes (own only) |
| Upload a knowledge document | yes | no | no | no |
| Retrieve knowledge | yes | yes | yes | yes |
| Add a report translation | yes | no | no | no |
| Read server capabilities | yes | yes | no | yes |
| Read i18n catalog / asset manifest | yes | yes | yes | yes |
| Encode / validate a SIDC | yes | yes | yes | yes |

The two bold rules are the **separation of duties**: the principal who authors an
assessment is not the principal who approves it. That is enforced by requiring
different permissions, held by different principals. The operator deliberately
does **not** hold the access-administration surface, so the access and audit
endpoints are exercised as the administrator (the success path) *and* as the
operator (the typed `403` denial path).

## Seed a worked example

With the server running, in a second terminal:

```bash
npm run seed
```

This drives the whole system once, acting as all four principals in turn, and
prints the identifiers it created. It also deliberately triggers the refusals you
should expect, so a successful seed run is itself evidence the rules hold.

It is safe to run more than once: each run stamps unique sender references, so it
adds fresh reports rather than colliding with the previous run.

At the end it prints something like:

```
  report A (published) : rep_000000000000000000000003
  report B (located)   : rep_000000000000000000000004
  workflow run         : run_000000000000000000000001
  collation run        : col_000000000000000000000002
  product              : prd_000000000000000000000002
  RFI                  : rfi_000000000000000000000002
  overlay layer        : ovl_000000000000000000000002
```

Use those ids in the walks below. If you have not seeded, the register is empty
and the read endpoints return empty arrays.

If you prefer to seed by hand — or want to understand each call — the walks below
are the same sequence, one request at a time.

## Using the dashboard (browser)

Everything below can also be driven from the browser. With the server running,
open **http://localhost:8081/**. Sign-in is at `/login` and account creation is
at `/register`. New accounts receive read-only viewer access; an administrator
can change their role or activation status in the Users view. Account data is
in memory and is lost when the server restarts.

1. **Sign in** — enter a development account name and password `dev-password`,
   or register an account. The header shows the signed-in principal and
   clearance.
2. **Reports** — the register in scope. Click a report to see its provenance,
   grades and revision. The **render** panel has `base_direction` and `alignment`
   as two independent controls: choose LTR with right alignment (the default) or
   LTR with left alignment and watch only alignment change. The isolated bidi
   spans are listed and the render's stated limitations are shown.
3. **Language** — the header language selector switches the dashboard between
   English and Arabic. The document direction follows the catalog (`rtl` for
   Arabic); the **alignment** control is separate and is never inferred from
   direction. Both are remembered across reloads and change no stored data.
4. **Map** — anchored reports (coloured by classification) and your own overlay
   layers, plotted from the coordinates the server holds. With no tile origin
   configured it says so and shows a schematic, not a basemap.
5. **Products / RFIs / Dashboards / Settings / Server** — generate and review
   products (approve appears only for the reviewer), the RFI list, collation
   statistics, the permission-gated settings, and the capability report.
6. **Users (administrator only)** — review accounts and change their roles or
   active status. A principal cannot deactivate itself.

Denials appear as the typed problem `code` — for example switching to the viewer
and opening **Server** shows `permission_denied`, and the **Settings** write
control is absent because the viewer lacks `settings.write`. The dashboard
computes no scope or permission itself; it is a view over the authorised API.

## Walk through as the operator

Every request below uses the operator token. Set it once:

```bash
# Get a token (repeat for each principal as needed)
curl -s -X POST http://localhost:8081/api/v1/auth/session \
  -H "Content-Type: application/json" \
  -d '{"username":"usr_operator_dev","password":"dev-password"}'
```

Copy the `token` value into `$OP` for the rest of this section.

### 1. Intake a report

```bash
curl -s -X POST http://localhost:8081/api/v1/reports \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{
    "provenance": {
      "source_category": "field_report",
      "original_text": "Patrol observed two unidentified vehicles near the eastern checkpoint at approximately 07:10 local time.",
      "sender": "patrol-delta-1",
      "event_time": "2026-11-20T07:10:00Z",
      "receipt_time": "2026-11-20T07:42:00Z"
    },
    "handling": {
      "layer": "training-libya",
      "criticality": "priority",
      "classification": "INTERNAL",
      "reliability": "C",
      "credibility": "3"
    },
    "location": {
      "kind": "town",
      "place_name": "Ajdabiya",
      "country": "Libya",
      "precision_m": 5000,
      "uncertainty_radius_m": 5000,
      "basis_note": "Town name only in the source; no coordinates given."
    }
  }'
```

Notes:

- The response status is `201` and `status` is `pending` — **intake is not
  approval**.
- `source_category` is one of `field_report`, `internal_system`,
  `document_image`, `sitmap_record`.
- `reliability` is one of `A`–`F`; `credibility` is one of `1`–`6` (Admiralty
  grades, stored as recorded).
- Submitting the same `sender` + `event_time` + `original_text` again returns
  `409 duplicate_report`. Change the sender or omit `event_time` to add another.

### 2. Locate a report (or prove you cannot over-claim)

A town-only source cannot be given an exact anchor:

```bash
curl -s -X PUT http://localhost:8081/api/v1/reports/$REPORT_ID/anchor \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "anchor": { "kind": "exact", "latitude": 30.755, "longitude": 20.226 },
        "basis_note": "Claimed exact from a town-only source." }'
# => 409 precision_conflict
```

A town anchor is accepted. A town anchor may be named by hand or resolved
from the local place directory, and a located town anchor with a declared
precision *is* the uncertainty-area case:

```bash
# Named by hand
curl -s -X PUT http://localhost:8081/api/v1/reports/$REPORT_ID/anchor \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "anchor": { "kind": "town", "place_name": "Ajdabiya", "country": "Libya",
                    "precision_m": 5000 },
        "basis_note": "Country context confirmed; town-level precision retained." }'

# Resolved from the directory — the entry is recorded so the resolution can be re-checked
curl -s -H "Authorization: Bearer $OP" "http://localhost:8081/api/v1/places/resolve?q=Benghazi"
# => { "query": "Benghazi", "matches": [ { "id": "plc_...", "name": "Benghazi", ... } ],
#      "ambiguous": false, "notes": [...] }

curl -s -X PUT http://localhost:8081/api/v1/reports/$REPORT_ID/anchor \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "anchor": { "kind": "town", "place_id": "plc_REPLACE_FROM_RESOLUTION",
                    "precision_m": 5000 },
        "basis_note": "Accepted the directory entry for the named town." }'
```

An `uncertainty_radius_m` requires a **centre** (latitude/longitude) and a
stated basis, so a radius with no centre is refused (`422`) rather than guessed
at. Resolution is conservative: a query that matches nothing returns no matches
with a note — never a "nearest" guess — and ambiguity is reported as
`ambiguous: true`. You can search the directory, read an entry, and (with
`location.edit`) register a new place:

```bash
curl -s -H "Authorization: Bearer $OP" "http://localhost:8081/api/v1/places"
curl -s -H "Authorization: Bearer $OP" "http://localhost:8081/api/v1/places/plc_REPLACE"
curl -s -X POST http://localhost:8081/api/v1/places \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "name": "Marj Oasis", "aliases": ["Al Marj Oasis"], "country": "Libya",
        "latitude": 32.5, "longitude": 20.83, "precision_m": 2000 }'
# A duplicate name in the same country is a typed 409 conflict.
```

### 3. Write the assessment worksheet

```bash
curl -s -X PUT http://localhost:8081/api/v1/reports/$REPORT_ID/assessment \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{
    "confidence": "medium",
    "rationale": "Consistent with the stated town context; no independent corroboration.",
    "alternatives": "Could be routine logistics movement.",
    "gaps": "No independent source; exact site unknown.",
    "independence_basis": "Single reporting chain.",
    "sources": [ { "report_id": "REPLACE_WITH_REPORT_ID", "revision": 1, "relationship": "supporting" } ]
  }'
```

The worksheet pins each cited source by **id and revision**. The `revision` must
match the report's current revision, or the save is refused. Note the returned
`version` — approval is bound to it.

Try to approve it yourself as the operator:

```bash
curl -s -X POST http://localhost:8081/api/v1/reports/$REPORT_ID/approval \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "note": "Self-approval attempt.", "location_confirmed": true, "assessment_version": 1 }'
# => 403 permission_denied  (the operator cannot publish; the reviewer must)
```

### 4. Run the controlled workflow

```bash
# Start a run that pins the report
curl -s -X POST http://localhost:8081/api/v1/workflow-runs \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "title": "Controlled incident workflow", "source_report_ids": ["REPLACE_WITH_REPORT_ID"] }'
```

The run starts with eight `pending` stages. They must run in order. The stage ids
are:

```
source_preservation, field_extraction, classification, entity_mentions,
reliability_credibility, location_review, correlation, analysis
```

Run them in order:

```bash
for STAGE in source_preservation field_extraction classification entity_mentions \
             reliability_credibility location_review correlation analysis; do
  curl -s -X POST http://localhost:8081/api/v1/workflow-runs/$RUN_ID/stages/$STAGE/run \
    -H "Authorization: Bearer $OP"
done
```

Running a stage out of order returns `409 stage_out_of_order`. Only the
`analysis` stage is AI-eligible, and in this slice every stage records
`used_ai: false` — nothing claims to have used AI, because the gateway is not
wired to a live model.

### 5. Collate a period and read statistics

```bash
curl -s -X POST http://localhost:8081/api/v1/collation-runs \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "period_start": "2026-11-01T00:00:00Z",
        "period_end": "2026-11-30T23:59:59Z",
        "layer": "training-libya" }'

curl -s -H "Authorization: Bearer $OP" \
  "http://localhost:8081/api/v1/stats/evidence_quality?layer=training-libya"
```

The collation compares the period against the equal preceding period, lists the
reports behind every count, and proposes **candidate findings marked
`assessed: false`** — none is a conclusion.

Statistics views are `evidence_quality`, `period_comparison` (needs
`period_start` and `period_end`) and `geography`. Every view accepts a shared
filter — `layer`, `criticality`, `status`, `classification`, `from`, `to`,
`area` — and every count carries the ids of the reports behind it. The geography
view attributes located reports to places and counts the **unplaced** separately
(it never silently drops them):

```bash
curl -s -H "Authorization: Bearer $OP" \
  "http://localhost:8081/api/v1/stats/geography"
# => { "view": "geography", "geography": { "cells": [...],
#         "unplaced_count": 3, "limitations": ["...counts reports, not incidents..."] } }

# Export a view as CSV, carrying the contributing report ids
curl -s -H "Authorization: Bearer $OP" \
  "http://localhost:8081/api/v1/stats/evidence_quality/export"
```

A candidate finding is assessed through its own route — the platform offers
candidates but never states a conclusion:

```bash
curl -s -X PUT \
  "http://localhost:8081/api/v1/collation-runs/$RUN_ID/findings/$FINDING_ID/assessment" \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "note": "Checked against the source list; not independent corroboration." }'
# => the finding now carries assessed: true, assessed_by and assessed_at
```

### 6. Generate a product, review it, and ask the reviewer to approve

```bash
# Generate a draft
curl -s -X POST http://localhost:8081/api/v1/products \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "type": "daily_sitrep",
        "scope": { "period_start": "2026-11-01T00:00:00Z",
                   "period_end": "2026-11-30T23:59:59Z",
                   "layer": "training-libya" } }'

# Record a human review (draft -> in_review), stating confidence and alternatives
curl -s -X PUT http://localhost:8081/api/v1/products/$PRODUCT_ID/review \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "note": "Reviewed against the original accounts.",
        "narrative": "Reviewed daily situation summary for the training layer.",
        "confidence": { "level": "medium",
                        "rationale": "Two accounts agree; neither is independently corroborated." },
        "alternatives": { "considered": ["A single event relayed by two senders."],
                          "would_distinguish": "An independent observation from a second sensor." } }'
```

Product types: `daily_sitrep`, `weekly_trends`, `selected_area_assessment`,
`early_warning_bulletin`, `intelligence_gaps_register`. A generated product is
always a `draft` with `approved: false`. Approval is the reviewer's (next
section). The operator can export it once approved:

```bash
curl -s -H "Authorization: Bearer $OP" \
  "http://localhost:8081/api/v1/products/$PRODUCT_ID/export?format=markdown"
```

**Dedicated formats.** Three further kinds reuse the same lifecycle: the
**Intelligence Assessment Report** (`intelligence_assessment_report`), the
**Incident Report** (`incident_report`) and the **RFI Answer**
(`rfi_answer`). Each is a product, not a parallel entity — same draft → review →
approve → export, same evidence binding — and each requires the `question` it
answers:

```bash
curl -s -X POST http://localhost:8081/api/v1/products \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "type": "incident_report",
        "question": "Incident at the eastern checkpoint, 24 November.",
        "scope": { "layer": "training-libya" },
        "timeline": [ { "at": "2026-11-24T07:10:00Z", "what": "Two vehicles observed." },
                      { "at": "2026-11-24T07:42:00Z", "what": "Report logged." } ],
        "location_strip": "Eastern checkpoint, Ajdabiya corridor" }'
# An omitted timeline is stated as such in the product, never silently dropped.
```

A confidence without a rationale is refused (`422 confidence.rationale`), and the
platform never invents a confidence or an alternative of its own — the rendered
product says so.

### 7. Raise and answer an RFI

```bash
# Raise
curl -s -X POST http://localhost:8081/api/v1/rfis \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "question": "What is the disposition of vehicles near the eastern checkpoint?",
        "priority": "priority" }'

# Answer, citing evidence by id and revision
curl -s -X POST http://localhost:8081/api/v1/rfis/$RFI_ID/answer \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "response": "The pinned account reports two unidentified vehicles; no corroboration in scope.",
        "confidence": "medium",
        "gaps": "No independent source.",
        "sources": [ { "report_id": "REPLACE_WITH_REPORT_ID", "revision": 1, "relationship": "supporting" } ] }'
```

RFI priorities are `routine`, `priority`, `urgent`. An answer is version-bound
and pins its citations; if a cited report moves, the answer goes `stale` and
approval is refused.

### 8. AI gateway, overlays, knowledge, translation

```bash
# AI: name a logical role, never a provider. Callers can only get a decision.
curl -s -X POST http://localhost:8081/api/v1/ai/gateway/invoke \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "role": "FAST_MODEL", "classification": "INTERNAL", "task": "analysis" }'
```

Roles: `FAST_MODEL`, `REASONING_MODEL`, `VISION_MODEL`. Policy is **fail-closed**:
no matching policy row is `403 policy_denied`. With no live model wired, the
result carries `draft: true` and `simulated: true`.

```bash
# Overlay layer (a drawing container, owned by you)
curl -s -X POST http://localhost:8081/api/v1/overlays \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "name": "Operational boundary" }'

curl -s -X POST http://localhost:8081/api/v1/overlays/$OVERLAY_ID/objects \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "kind": "polygon",
        "positions": [ { "latitude": 30.1, "longitude": 19.2 },
                       { "latitude": 30.3, "longitude": 19.2 },
                       { "latitude": 30.3, "longitude": 19.5 } ] }'

# A symbol object (kind "symbol"): exactly one position, gated on APP-6.
# Before the edition is agreed this is refused (422); see section 10.
curl -s -X POST http://localhost:8081/api/v1/overlays/$OVERLAY_ID/objects \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "kind": "symbol",
        "positions": [ { "latitude": 30.1, "longitude": 19.2 } ],
        "affiliation": "hostile", "function_id": "121100", "label": "Armour" }'

# Hide it — a display change that never deletes the objects
curl -s -X PATCH http://localhost:8081/api/v1/overlays/$OVERLAY_ID \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "visible": false }'
```

```bash
# Knowledge: register a document, then retrieve its citable chunks
curl -s -X POST http://localhost:8081/api/v1/knowledge/documents \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "title": "Patrol log extract",
        "classification": "INTERNAL",
        "layer": "training-libya",
        "checksum": "sha256:example-1",
        "text": "At 0710 two unidentified vehicles were seen near the eastern checkpoint.",
        "chunk_size": 60 }'

curl -s -X POST http://localhost:8081/api/v1/knowledge/retrieve \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "query": "unidentified vehicles eastern" }'
```

The checksum must be unique (`409 conflict` otherwise). Retrieval re-checks your
clearance and layer **per chunk**. Matching is lexical (every query term must
appear in the chunk), and the result is marked `simulated: true`.

```bash
# Translation: marked, bound to a revision, original unchanged
curl -s -X POST http://localhost:8081/api/v1/reports/$REPORT_ID/translations \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "language": "ar",
        "text": "عبّرت مركبتان مجهولتان قرب نقطة التفتيش الشرقية.",
        "translator": "human:analyst-2" }'
```

Languages are `en` and `ar`.

### 9. Render a report (LTR + right alignment, bidi isolation)

```bash
curl -s -X POST http://localhost:8081/api/v1/reports/$REPORT_ID/render \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "format": "markdown" }'
```

- Base direction and alignment are **independent** settings. The default is LTR
  with right alignment; right alignment is never inferred from direction. Ask for
  `{ "base_direction": "ltr", "alignment": "left" }` and you get exactly that.
- Bidi runs — numbers, dates, coordinates, URLs, source identifiers, SIDCs and
  Arabic runs — are wrapped for inline isolation (Unicode isolates in Markdown,
  `<bdi>` in HTML) and listed in `isolated_spans`. Source text inside a span is
  never rewritten.
- Render a translation with `{ "language": "ar" }`; the response sets
  `is_translation: true` and the original account is still read back unchanged.
- This is a text renderer, not a shaping engine — fonts and glyphs are served by
  the owner server. The response says so in `limitations`.

### 10. Symbol catalog and the APP-6 gate

```bash
# Read the catalog — basic presets, and the gate state
curl -s -H "Authorization: Bearer $OP" http://localhost:8081/api/v1/symbols/catalog

# A SIDC cannot be decoded while the gate is closed
curl -s -X POST http://localhost:8081/api/v1/symbols/validate-sidc \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "sidc": "10031000161211000000" }'
# => valid: false, reason: the APP-6 edition/profile has not been ratified

# Record the owner-ratified edition/profile; this alone leaves APP-6 unavailable
curl -s -X PUT http://localhost:8081/api/v1/symbols/app6-edition \
  -H "Content-Type: application/json" -H "Authorization: Bearer $AD" \
  -d '{ "edition": "APP-6 D",
        "profile": "Owner coalition profile",
        "ratified_by": "Product Owner and Sponsor",
        "ratified_on": "2026-12-01",
        "modifier_set": ["reinforced", "reduced"] }'

# Validate and record the owner-supplied catalog, including source/version/provenance
curl -s -X POST http://localhost:8081/api/v1/symbols/catalog/validate \
  -H "Content-Type: application/json" -H "Authorization: Bearer $AD" \
  -d '{ "source": "Owner-cleared APP-6 catalog",
        "version": "2026.1",
        "provenance": "Approved catalog package and checksum recorded in the release record",
        "entries": [{ "id": "armour-planned",
                      "label": "Armour (planned)",
                      "sidc": "1603100012AB001211" }] }'

# Only a SIDC in the validated catalog decodes
curl -s -X POST http://localhost:8081/api/v1/symbols/validate-sidc \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "sidc": "1603100012AB001211" }'
# => valid: true, decoded: { affiliation, status }
```

The APP-6 gate is the point. Basic presets carry `app6_certified: false` and no
SIDC code, so a preset can never be mistaken for a certified symbol. `app6_decided`
records ratification; `app6_available` stays false until a non-empty catalog
with source, version and provenance passes structural and uniqueness checks.
Only SIDCs included in that catalog can be encoded, decoded or used by overlay
symbols. These checks do not claim APP-6 certification. Use an administrator
token with `symbols.manage` for ratification and catalog validation. Pass
`{ "edition": null }` to withdraw ratification and close the gate; changing the
decision invalidates the previously validated catalog.

### 11. Activating the AI adapter (or the safe default)

By default the AI gateway uses a marked stub: every result carries
`simulated: true`. To point it at a real OpenAI-compatible endpoint, start the
server with:

```bash
SITMAP_AI_BASE_URL=http://your-model-host:8080/v1 npm start
# optionally: SITMAP_AI_API_KEY=...
```

With that set, `POST /ai/gateway/invoke` makes a real request and returns
`simulated: false` and the real token usage. If the configured endpoint is
unreachable, the call is refused with `503 not_configured` — it never silently
falls back to the stub, so a stub can never be mistaken for a real model because
the network blipped. The policy rules (fail-closed, no destination substitution,
vision requires a vision row) apply either way.

### 12. Activating embedding, OCR and machine translation

The AI gateway is not special: embedding retrieval, OCR ingestion and machine
translation share one seam and behave the same way — configured calls the real
service and marks output `simulated: false`; unconfigured or unreachable is a
typed `503 not_configured`, never a silent substitute.

```bash
# Semantic retrieval (cosine similarity) instead of lexical matching.
SITMAP_EMBEDDING_BASE_URL=http://your-embed-host:8080/v1 npm start
# OCR: an image-only document submission is extracted to text.
SITMAP_OCR_BASE_URL=http://your-ocr-host:9000 npm start
# Machine translation for reports.
SITMAP_TRANSLATION_BASE_URL=http://your-mt-host:5000 npm start
```

Each expects a small JSON contract:

| Service | Endpoint | Request | Response |
|---|---|---|---|
| Embedding | `POST /embeddings` | `{ "input": ["...", ...] }` | `{ "embeddings": [[...], ...] }` |
| OCR | `POST /ocr` | `{ "image_base64": "...", "media_type": "..." }` | `{ "text": "..." }` |
| Translation | `POST /translate` | `{ "text": "...", "source": "en", "target": "ar" }` | `{ "text": "...", "provider": "..." }` |

```bash
# Retrieval reports which strategy ran.
curl -s -X POST http://localhost:8081/api/v1/knowledge/retrieve \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "query": "eastern checkpoint" }'
# unconfigured => { "strategy": "lexical", "simulated": true, ... }
# configured   => { "strategy": "embedding", "simulated": false, chunks:[{..., "score": 0.87}] }

# Machine-translate a report (503 when no service is configured).
curl -s -X POST http://localhost:8081/api/v1/reports/$REPORT_ID/translations/machine \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "language": "ar", "store": true }'
```

A machine translation's `translator` is always `machine:*`, and `store: true`
writes it through the same store a human translation uses — the original account
stays untouched either way.

### 13. What is wired on this deployment

```bash
curl -s -H "Authorization: Bearer $OP" http://localhost:8081/api/v1/server/capabilities
```

This is the deployment's honest self-description. Each capability — `datastore`,
`ai_gateway`, `embedding`, `ocr`, `translation`, `map_tiles`, `map_style`,
`sprites`, `fonts` — reports `configured`, `not_configured` or `in_memory`, with
a sentence explaining what that means. No service is called to produce it; the
states reflect configuration only. It requires `settings.read`, so the operator
and reviewer can read it; the viewer gets `403`.

### 14. Dashboard localisation and assets (Arabic UI support)

The dashboard UI lives outside this repository, but the two things it fetches
from the server are real here:

```bash
# A localised message catalog; base_direction is a UI-shell hint.
curl -s -H "Authorization: Bearer $OP" http://localhost:8081/api/v1/i18n/ar
# => { "locale": "ar", "base_direction": "rtl", "messages": { "nav.reports": "التقارير", ... } }

curl -s -H "Authorization: Bearer $OP" http://localhost:8081/api/v1/i18n/en
# => { "locale": "en", "base_direction": "ltr", ... }

# The asset manifest: where the owner server publishes tiles, styles, sprites
# and Arabic-capable fonts (each null when not configured).
curl -s -H "Authorization: Bearer $OP" http://localhost:8081/api/v1/presentation/resources
```

The `en` and `ar` catalogs carry the same keys, so the UI never falls back
mid-screen. Dashboard locale is independent of report language: the catalog
localises UI labels and error text, while each report body carries its own base
direction and alignment (see §9). Any authenticated principal may read both —
a reader still needs the UI to render.

### 15. Encoding an APP-6 SIDC and validating a catalog

With the APP-6 gate open (see §10), you can encode a SIDC from its fields and
validate a candidate catalog. Encoding obeys the same application gate as
decoding and is refused unless both the ratified decision and validated catalog
are present; this does not certify conformance to an APP-6 publication.

```bash
# Encode: affiliation + status + echelon + function id -> SIDC
curl -s -X POST http://localhost:8081/api/v1/symbols/encode \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "affiliation": "hostile", "status": "planned", "echelon": "B", "function_id": "1211" }'
# => { "sidc": "1603100012AB001211", "fields": { ... } }

# The encoded code decodes back to what you put in — encode and decode cannot drift.
curl -s -X POST http://localhost:8081/api/v1/symbols/validate-sidc \
  -H "Content-Type: application/json" -H "Authorization: Bearer $OP" \
  -d '{ "sidc": "1603100012AB001211" }'

# Validate and retain a catalog candidate (admin only); structural checks are not certification.
curl -s -X POST http://localhost:8081/api/v1/symbols/catalog/validate \
  -H "Content-Type: application/json" -H "Authorization: Bearer $AD" \
  -d '{ "source": "Owner-cleared APP-6 catalog",
        "version": "2026.1",
        "provenance": "Release-recorded source and package checksum",
        "entries": [ { "id": "armour-planned",
                       "label": "Armour (planned)",
                       "sidc": "1603100012AB001211" } ] }'
```

The sample is illustrative only, not an authoritative catalog. The API checks
SIDC shape and uniqueness and retains passing entries; it does not verify
conformance to an APP-6 publication or certify the catalog.

## Walk through as the reviewer

Log in as the reviewer and set `$RV`:

```bash
curl -s -X POST http://localhost:8081/api/v1/auth/session \
  -H "Content-Type: application/json" \
  -d '{"username":"usr_reviewer_dev","password":"dev-password"}'
```

The reviewer's job is to approve — nothing else. The reviewer **cannot** intake,
assess, run a workflow, generate a product, or answer an RFI.

### Approve a report (publish it)

```bash
curl -s -X POST http://localhost:8081/api/v1/reports/$REPORT_ID/approval \
  -H "Content-Type: application/json" -H "Authorization: Bearer $RV" \
  -d '{ "note": "Reviewed against the original account and town-level basis.",
        "location_confirmed": true,
        "assessment_version": 1 }'
```

Rules the gate enforces (each is a typed `409`):

- The report must have an assessment.
- `assessment_version` must be the current worksheet version.
- The worksheet must not be `stale` (a pinned source must not have moved).
- The report must be located (not `unplaced`).
- Approval never upgrades a town anchor to exact.

### Approve a product

```bash
curl -s -X POST http://localhost:8081/api/v1/products/$PRODUCT_ID/approve \
  -H "Content-Type: application/json" -H "Authorization: Bearer $RV" \
  -d '{ "version": 1, "note": "Approved for briefing after review." }'
```

`version` must be the current product version, and the product must not be stale.

### Approve an RFI answer

```bash
curl -s -X POST http://localhost:8081/api/v1/rfis/$RFI_ID/approve \
  -H "Content-Type: application/json" -H "Authorization: Bearer $RV" \
  -d '{ "version": 1, "note": "Supported by the cited report at its stated revision." }'
```

The reviewer can also read the AI policy matrix (`GET /ai/policies`) and read
settings, but cannot change anything.

## Walk through as the viewer

Log in as the viewer and set `$VW`:

```bash
curl -s -X POST http://localhost:8081/api/v1/auth/session \
  -H "Content-Type: application/json" \
  -d '{"username":"usr_viewer_dev","password":"dev-password"}'
```

The viewer reads. It has `PUBLIC` clearance, so it sees only `PUBLIC` reporting
and knowledge — published `INTERNAL` reports are invisible to it.

```bash
# Published reports visible to the viewer
curl -s -H "Authorization: Bearer $VW" http://localhost:8081/api/v1/reports

# Read one report (404 if above the viewer's clearance or outside its layer)
curl -s -H "Authorization: Bearer $VW" http://localhost:8081/api/v1/reports/$REPORT_ID

# Approved RFIs, and an approved RFI answer as Markdown
curl -s -H "Authorization: Bearer $VW" http://localhost:8081/api/v1/rfis
curl -s -H "Authorization: Bearer $VW" http://localhost:8081/api/v1/rfis/$RFI_ID/export?format=markdown

# Knowledge retrieval — the viewer's scope is re-checked per chunk
curl -s -X POST http://localhost:8081/api/v1/knowledge/retrieve \
  -H "Content-Type: application/json" -H "Authorization: Bearer $VW" \
  -d '{ "query": "unidentified vehicles eastern" }'
```

Two properties worth noticing as the viewer:

- **No oracle.** A report the viewer is not cleared for returns `404`, exactly as
  a missing id would. The viewer cannot tell "forbidden" from "absent".
- **Retrieval is scoped.** The INTERNAL document the operator registered does not
  appear in the viewer's retrieval results, because scope is re-checked at the
  retrieval boundary, not at the UI.

## Walk through as the administrator

Log in as the administrator and set `$AD`:

```bash
curl -s -X POST http://localhost:8081/api/v1/auth/session \
  -H "Content-Type: application/json" \
  -d '{"username":"usr_admin_dev","password":"dev-password"}'
```

The administrator holds the **access** and **audit** surfaces, which the operator
deliberately does not, so administration changes take effect on the principal's
next call — authorisation is resolved from the access store per request, not from
the token's claims.

```bash
# List principals and roles (never credential material)
curl -s -H "Authorization: Bearer $AD" http://localhost:8081/api/v1/access/principals
curl -s -H "Authorization: Bearer $AD" http://localhost:8081/api/v1/access/roles

# Create a principal (unknown permission or role is refused, naming the field)
curl -s -X POST http://localhost:8081/api/v1/access/principals \
  -H "Content-Type: application/json" -H "Authorization: Bearer $AD" \
  -d '{ "id": "usr_triage", "display_name": "Triage", "roles": ["analyst"],
        "clearance": "INTERNAL", "allowed_layers": ["training-libya"],
        "permissions": ["report.read", "collation.run"] }'

# Change permissions — the subject's existing token picks them up on its next call
curl -s -X PUT http://localhost:8081/api/v1/access/principals/usr_triage \
  -H "Content-Type: application/json" -H "Authorization: Bearer $AD" \
  -d '{ "permissions": ["report.read", "collation.run", "audit.read"] }'

# A role can be created or replaced; its permissions are validated
curl -s -X PUT http://localhost:8081/api/v1/access/roles/triage \
  -H "Content-Type: application/json" -H "Authorization: Bearer $AD" \
  -d '{ "description": "Triage role.", "permissions": ["report.read", "collation.run"] }'

# Read the audit trail (metadata only — never prompt or output content)
curl -s -H "Authorization: Bearer $AD" "http://localhost:8081/api/v1/audit?action=access."
```

Two safeguards worth noticing:

- **A deactivated principal is indistinguishable from an invalid one.** Setting
  `active: false` makes that principal's existing token return `401
  unauthenticated`, exactly as a bad credential would.
- **An administrator cannot deactivate its own principal** — that is a typed
  `409 conflict`, so the last administrator cannot lock everyone out.

## Permissions in action (the denials to expect)

These are the refusals that prove the model. Each is a typed problem, not a
generic error. Run them as the stated principal:

| As | Request | Expected |
|---|---|---|
| operator | `POST /reports/{id}/approval` (own work) | `403 permission_denied` |
| operator | `POST /products/{id}/approve` | `403 permission_denied` |
| operator | `POST /rfis/{id}/approve` | `403 permission_denied` |
| operator | `PUT /reports/{id}/anchor` with `kind: exact` and no source coordinates | `409 precision_conflict` |
| operator | `POST /reports/{id}/approval` for an unplaced report | `409 precision_conflict` |
| operator | `POST /reports/{id}/approval` with a stale worksheet | `409 stale_evidence` |
| operator | `POST /workflow-runs/{id}/stages/analysis/run` before earlier stages | `409 stage_out_of_order` |
| operator | `POST /ai/gateway/invoke` with a role/classification that has no policy row | `403 policy_denied` |
| operator | `POST /knowledge/documents` with a checksum already registered | `409 conflict` |
| operator | intake duplicating `sender` + `event_time` + `original_text` | `409 duplicate_report` |
| reviewer | `POST /reports` (intake) | `403 permission_denied` |
| reviewer | `GET /overlays/{operatorLayerId}` | `404 not_found` (no oracle) |
| viewer | `POST /reports` (intake) | `403 permission_denied` |
| viewer | `GET /reports/{internalReportId}` | `404 not_found` (out of clearance) |
| viewer | `POST /knowledge/retrieve` for an INTERNAL doc | `200` with `chunks: []` |
| viewer | `GET /server/capabilities` | `403 permission_denied` |
| operator | `POST /reports/{id}/translations/machine` (no service configured) | `503 not_configured` |
| operator | `POST /knowledge/documents` with only an image (no OCR configured) | `503 not_configured` |
| operator | `GET /access/principals` (no `access.read`) | `403 permission_denied` |
| operator | `PUT /access/roles/{name}` (no `access.write`) | `403 permission_denied` |
| viewer | `GET /audit` (no `audit.read`) | `403 permission_denied` |
| operator | `PUT /reports/{id}/anchor` with an `uncertainty_radius_m` and no centre | `422 validation_error` |
| operator | `PUT /reports/{id}/anchor` naming a `place_id` outside the directory | `422 validation_error` |
| operator | `POST /places` with a name already registered in the same country | `409 conflict` |
| operator | `POST /products` of a dedicated format with no `question` | `422 validation_error` |
| operator | `PUT /products/{id}/review` with a confidence and no rationale | `422 validation_error` |
| operator | `POST /overlays/{id}/objects` with `kind: symbol` while APP-6 is closed | `422 validation_error` |
| operator | `PUT /collation-runs/{runId}/findings/{findingId}/assessment` for an unknown finding | `404 not_found` |

## Reset

There is no persistence yet. To start clean:

```bash
# Stop the server (Ctrl-C in its terminal), then start it again:
npm start
npm run seed   # optional: re-create the worked example
```

## Running without curl

The same calls exist as a runnable Postman collection with assertions:

```bash
# With the server running:
postman collection run "postman/collections/SitMap Core API" \
  -e "postman/environments/SitMap Local Dev.environment.yaml"
```

The collection runs as the operator for most requests and switches to a
reviewer session (captured by the "Establish a reviewer session" request) for the
three approval steps, so it exercises the same separation of duties this guide
describes. To inspect a request without running it, open the request file under
`postman/collections/SitMap Core API/<Folder>/`.

Or use the browser: with the server running, open **http://localhost:8081/** and
sign in (see [Using the dashboard](#using-the-dashboard-browser)).

For the design rationale behind any rule above, see `README.md` ("Design rules
made real") and the programme plan (`SitMap_Program_Implementation_Plan.docx`).

## Operating the deployment

This guide is about *using* SitMap. Running and accepting it on the owner server
is covered by the owner-server pack:

- **Why a thing is the way it is** — [`docs/adr/`](adr/README.md), the architecture
  decision records, including the G1 decisions awaiting ratification.
- **What the owner server must provision** —
  [`docs/ops/CONFIGURATION-INVENTORY.md`](ops/CONFIGURATION-INVENTORY.md).
- **How acceptance is performed** — [`docs/ops/ACCEPTANCE.md`](ops/ACCEPTANCE.md),
  with the automated checks runnable via `npm run acceptance`.
- **Day-two procedures** — [`docs/ops/RUNBOOKS.md`](ops/RUNBOOKS.md).
- **Recording a release** — [`docs/ops/RELEASE-RECORD.md`](ops/RELEASE-RECORD.md).
