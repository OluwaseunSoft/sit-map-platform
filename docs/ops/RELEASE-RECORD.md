# Release record

Copy this file to `docs/ops/releases/<version>-<date>.md` when recording a
release, and fill every field. A release cannot be accepted with blanks in the
rows its outcome depends on; where something is genuinely not applicable, write
the reason (never a silent pass).

---

## Release

| Field | Value |
|---|---|
| Release name / version | |
| Date | |
| Artefact digest (image / source tag) | |
| Environment (pilot / production) | |
| Responsible operator | |
| Prepared by | |

## What is in this release (truthful labelling)

List the release contents by status — this is the product surface the release
claims (plan P7/G8). Do **not** list a Planned or Not-implemented item as if it
shipped.

| Capability | Status (Available / Planned / Not implemented) | Notes |
|---|---|---|
| Report register & intake | | |
| Evidence assessment & staleness | | |
| Controlled workflow (8 stages) | | |
| Products & RFI workspace | | |
| Collation & statistics | | |
| Bilingual (en/ar, LTR + right) | | |
| Dashboard SPA | | |
| AI gateway / policy / router | | |
| Knowledge & retrieval (upload/OCR/embeddings) | | |
| APP-6 symbols | | not before ADR-03 |
| Durable persistence | | not before ADR-08 |
| Local map tiles / fonts | | per configuration inventory |

## Evidence

| Evidence | Reference / result |
|---|---|
| Unit/contract tests (`npm test`) | e.g. `160 passed, 0 failed` |
| Static/contract lint (`npm run verify`) | spec / collection / env: clean |
| API collection run | e.g. `58 requests, 165 assertions, 0 failed` |
| Automated acceptance (`npm run acceptance`) | PASS / FAIL — paste summary |
| Clean install (§2.1) | performed / not performed — evidence |
| Backup / restore (§2.2) | performed / N/A — reason |
| Rollback preserving newer data (§2.3) | performed / N/A — reason |
| Works offline (§2.4) | performed / not performed — evidence |
| AI governance review (§2.5) | performed / evidence |
| Security sign-off / pen test (§2.6) | reference to report |

## Configuration

| Item | Reference |
|---|---|
| Configuration inventory | `docs/ops/CONFIGURATION-INVENTORY.md` @ this environment |
| ADRs closed for this release | e.g. ADR-01, ADR-02, ADR-04, ADR-08 |
| ADRs still open (constrain this release) | e.g. ADR-03 (APP-6), ADR-08 (durability) |
| Dependency scan result | critical: __ , high: __ (must be 0) |

## Known limitations

Carry forward every honest "Not implemented" from the README, plus anything found
during acceptance. A limitation recorded is acceptable; one hidden is not.

- …

## Decision

| Field | Value |
|---|---|
| Outcome | Accepted / Rejected / Accepted with remediation |
| Approved by | |
| Rollback plan | code/config rollback preserving newer data (§2.3) |
| Remediation items opened | |
