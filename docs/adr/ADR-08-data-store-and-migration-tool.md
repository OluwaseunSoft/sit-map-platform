# ADR-08 — Data store & migration tool

- **Status:** Proposed
- **Decision register:** D-04 (see also R-02)
- **Owner:** Architect
- **Gate:** G1
- **Date raised:** 2026-11-27
- **Ratified by / on:** _(empty until ratified)_

## Context

The rebuild's single non-negotiable property is **evidentiary separation**:
original evidence, analytical drafts and human approval records stay permanently
distinct (A1, P1). That means derived objects reference **immutable revisions**
and an approval is bound to the **version** it approved (G4). The store must make
those guarantees mechanical, not aspirational.

Two constraints shape the choice:

- The reference build recorded **high Drizzle findings as production blockers**
  (A2), and R-02 warns the ORM/migration findings could recur. G3 requires zero
  critical/high blockers at G1 and G6.
- **Reversible operations** are required (P9): updates, imports, workflow runs
  and rollbacks must **preserve newer operational data and prior versions**, and
  the G4/G6 acceptance includes **backup/restore** and **rollback preserving
  newer data**.

Today the stores are **in memory** — a deliberate placeholder pending this very
decision. Data is lost on restart, which is why the build seeds. The capability
report states `in_memory` truthfully rather than implying durability.

## Decision drivers

1. **Evidence integrity in the schema** — immutable revisions and version-bound
   approvals should be enforced by constraints, not only by application code.
2. **Dependency findings** — the migration/access layer must clear G3; the
   Drizzle-class finding must not reappear.
3. **Backup, restore & rollback** — must support point-in-time backup, restore,
   and a rollback that does **not** discard newer operational data (P9, G4).
4. **Offline operation** — the store runs on the owner server with no cloud
   (P5).
5. **Operability by a small team** — the owner's operators must be able to back
   up, restore and reason about the store.

## Options considered

### Option A — PostgreSQL + plain SQL migrations, repository layer in code (recommended)
- **Buys:** a real relational store with constraints and transactions that make
  immutability and version-binding enforceable; `pg_dump`/`pg_restore` and PITR
  give a well-understood backup/restore story; **no ORM dependency** to scan, so
  the R-02 class of finding does not recur; migrations are reviewable SQL.
- **Costs:** the team writes SQL and a thin repository layer instead of leaning
  on an ORM; schema changes need hand-written, reviewed migrations.

### Option B — SQLite (single file) + SQL
- **Buys:** the simplest possible offline store, a single file to back up, no
  service to run.
- **Costs:** weaker concurrency for multi-user operation, and rollback/point-in-
  time stories are more manual. Suitable for a single-owner pilot, not the
  delivery target.
- **Verdict:** acceptable pilot fallback; keep the repository layer so the swap
  to A is contained.

### Option C — PostgreSQL + Drizzle (or a comparable ORM)
- **Costs:** reintroduces exactly the dependency the plan flagged (A2, R-02).
- **Rejected** unless a future dependency review clears it with zero critical/high
  findings and a documented justification.

## Recommendation

**Adopt Option A: PostgreSQL with plain SQL migrations and a thin repository
layer, explicitly rejecting a heavyweight ORM for this programme. Keep SQLite as
a documented pilot fallback behind the same repository interface.**

The deciding factor is that the store must *enforce* the evidence model and
support reversible operations, and it must do so without re-importing the
dependency finding that motivated the rebuild.

## Consequences

- A **repository interface** is introduced with this decision so the current
  in-memory stores are one implementation among several; no context code reads a
  store a different way after the swap.
- The capability report flips `datastore` from `in_memory` to `configured` only
  when the durable store is actually wired — the seam already exists
  (`SITMAP_DATASTORE_URL`).
- **Immutability is enforced in the schema:** revisions are append-only; an
  approval row references the exact revision/version id; new writes never mutate
  a prior revision.
- **Backup/restore becomes a real drill** (G6): schedule + retention are owner
  policy; the drill is exercised and recorded in the release record.
- **Rollback preserving newer data** is designed, not assumed: the procedure
  restores prior *code/config*, not the database, so records written after the
  rollback point survive. This is stated as an acceptance item, not a claim
  (see `docs/ops/ACCEPTANCE.md`).
- The owner must provision PostgreSQL: version, data directory, backup location
  and retention go in the configuration inventory.

## Ratification

The Architect records: the chosen store and version; the migration tool and
policy; the repository-interface boundary; the dependency scan result (zero
critical/high); and the designed backup/restore and rollback procedures.

## References

- Plan: A1 (evidentiary separation), A2 (dependency/ORM risk), P1 (evidence
  lineage), P9 (reversible operations), E1 (G1), G3 (dependency assurance),
  G4 (deployment acceptance), G5 (release record), R-02.
- Build: in-memory stores under `src/server/store/`, `GET /server/capabilities`
  (reports `in_memory`), `SITMAP_DATASTORE_URL` seam in
  `src/server/adapters/external.ts`.
- Ops: `docs/ops/CONFIGURATION-INVENTORY.md`, `docs/ops/ACCEPTANCE.md`
  (backup/restore/rollback drills), `docs/ops/RELEASE-RECORD.md`.