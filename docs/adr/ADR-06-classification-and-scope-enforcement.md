# ADR-06 — Classification, clearance & layer-scope enforcement

- **Status:** Accepted (in build)
- **Decision register:** —
- **Owner:** Security
- **Gate:** G0 (constraint already ratified by the plan's principles)
- **Date raised:** 2026-11-27
- **Ratified by / on:** _the plan's principle P6; recorded here for the log_

## Context

Governance (D4) binds **membership + permissions + clearance + layer scope** and
requires it be **enforced server-side**. Principle P6 makes least privilege a
construction property: access, classification and layer scope are enforced at
every retrieval and AI boundary — never at the UI. A viewer that is simply not
shown a button is not a control.

## Decision drivers

1. Scope must be resolved by the **server** from the principal, not asserted by
   the caller or inferred by the client.
2. Denials must be **typed and honest**, without leaking existence: an object
   above the caller's clearance returns `404 not_found` (no oracle), while an
   action the caller may not perform returns `403 permission_denied`.
3. Overlay layers are **owner-scoped per principal** — one principal's layers are
   invisible to another, and this is a scope rule, not a UI filter.

## Decision

**The server resolves every principal's permissions, classification clearance and
layer scope and enforces them on each retrieval and every AI boundary. Denials
are typed: out-of-clearance/out-of-scope reads are `404` (no existence oracle);
disallowed actions are `403`. Overlay layers are owner-scoped per principal.**

## Consequences

- The dashboard (and any client) is a **view over an authorised API**: it renders
  what the server returns and shows denials as their `code`. It computes no scope
  of its own.
- Running the same request as operator, reviewer and viewer produces genuinely
  different, typed results — the basis of the usage guide's denial table.
- AI retrieval is scope-checked at the boundary, so a cleared caller and a
  not-cleared caller get different (or empty) retrieval, never a leak.
- Adding a permission means adding it to the enforcement point, not to a screen.

## References

- Plan: D4 (governance & security), P6 (least privilege by construction), D1, G2
  (classification handling), G4 (AI governance acceptance).
- Build: `src/server/contexts/access.ts` (requirePermission, scope checks),
  `src/server/contexts/auth.ts` (principals with `AccessContext`),
  `src/server/http/errors.ts` (typed denials), `knowledge.ts` (retrieval scope),
  `docs/USING-SITMAP.md` (per-principal denial table).