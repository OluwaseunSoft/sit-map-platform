# ADR-07 — Fail-closed external service boundary

- **Status:** Accepted (in build)
- **Decision register:** —
- **Owner:** Architect
- **Gate:** G0 (constraint already ratified by the plan's principles)
- **Date raised:** 2026-11-27
- **Ratified by / on:** _the plan's principle P5; recorded here for the log_

## Context

The delivery target is the owner's Linux server **with no cloud fallback**
(P5): a missing service is a clear failure, not a silent external call. Several
capabilities depend on services the platform does not itself provide — AI
inference, embeddings, OCR, machine translation. The reference build's
"feature truthfulness gap" (A2) is a warning: a capability that *looks* like it
works because a stub answered quietly is worse than one that honestly fails.

## Decision drivers

1. **No silent substitute** — if a capability is not configured, its result must
   not be faked.
2. **One seam** — every such service is wired the same way, so the behaviour is
   uniform and testable.
3. **Truthful reporting** — a caller must be told which strategy actually ran;
   "embedding" is never reported when term matching happened.
4. **Offline-first** — configured services are the owner's local endpoints; there
   is no implicit provider.

## Decision

**All infrastructure-backed capabilities share one seam. A configured service is
called for real. An unconfigured or unreachable service raises a typed
`503 not_configured` — never a silent stub. Retrieval reports the strategy that
actually ran (`embedding` only when a configured service answered; otherwise
`lexical` with `simulated: true`). OCR refusal on an image-only document is a
failure, not an empty document. Machine translation is always labelled
`machine:*`.**

## Consequences

- The capability report (`GET /server/capabilities`) is a **self-description**:
  it lists each capability's real state (`configured` / `not_configured` /
  `in_memory`) and never a wish.
- The acceptance pack tests the fail-closed path explicitly (G5, G2): with no
  service configured, the call fails typed; with the internet disabled, nothing
  reaches out.
- Adding a new external capability means adding it to the seam and to the
  capability report, not inventing a new failure mode.

## References

- Plan: A2 (truthfulness gap), P5 (local-first, fail-closed), D5 (AI boundary),
  G2, G4, G5, R-06 (no cloud fallback).
- Build: `src/server/adapters/external.ts` (`readConfig`, `postJson`,
  `SERVICE_ENV`, `ASSET_ENV`), `aiGateway.ts`, `knowledge.ts`,
  `machineTranslation.ts`, `capabilities.ts`, `errors.ts` (`notConfigured`, code
  `not_configured`), `src/server/tests/adapters.test.ts`.