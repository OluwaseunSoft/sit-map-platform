# ADR-05 — Evidence lineage & immutability

- **Status:** Accepted (in build)
- **Decision register:** —
- **Owner:** Architect
- **Gate:** G0 (constraint already ratified by the plan's principles)
- **Date raised:** 2026-11-27
- **Ratified by / on:** _the plan's principle P1; recorded here for the log_

## Context

The programme's single non-negotiable property is **evidentiary separation**:
"what was reported", "what we think" and "what a human approved" stay permanently
distinct (A1). Principle P1 makes lineage sacred: every derived object —
assessment, product, RFI answer — links to source records by **immutable ID +
revision**, and no derived object may exist without traceable provenance.

## Decision drivers

1. A derived object must resolve to the exact source revision it was built on.
2. An approval must bind to a **version**, so later edits make the approval
   visibly **stale** rather than silently wrong.
3. Original evidence must be immutable; corrections are new revisions, never
   in-place edits.

## Decision

**Every derived object stores immutable references (id + revision/version) to its
sources; approvals bind to the version they approved; source evidence is
append-only; staleness is always *computed* from the references, never stored as
a caller-settable flag.**

## Consequences

- Staleness is a **computed** property surfaced on worksheets, products and RFI
  answers, with the reasons — never a field a caller can set.
- Editing evidence that a worksheet or product depends on makes that object stale
  automatically; re-approval is required.
- The schema (ADR-08) enforces append-only revisions and version-bound approvals.
- No endpoint accepts "approved" or "fresh" as an input flag.

## References

- Plan: A1, P1 (evidence lineage), P2 (nothing approved by default), P9
  (reversible), D1, G4 (evidence integrity acceptance).
- Build: `src/server/domain.ts` (`ReportRevision`, `assessment_version`,
  `stale`/`stale_reasons`), `src/server/contexts/` (assessment, products, rfi,
  workflow), tests asserting computed staleness.