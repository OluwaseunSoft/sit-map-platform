# ADR-04 — AI logical roles & local model capability set

- **Status:** Proposed
- **Decision register:** D-06 (see also R-04, R-06)
- **Owner:** AI Engineer + Owner
- **Gate:** G1
- **Date raised:** 2026-11-27
- **Ratified by / on:** _(empty until ratified)_

## Context

The AI boundary (D5) is **Gateway → Policy → Router → Adapters**. Business logic
refers to **logical roles** — `FAST_MODEL`, `REASONING_MODEL` — and the Router
maps those to *authorised configured destinations* and **never widens permission
via fallback**. Two further rules bound the decision:

- **Text-only model ≠ vision/OCR.** Image analysis requires an explicitly
  approved vision-capable model.
- **Local-first, fail-closed** (P5): the delivery target runs on the owner server
  with **no cloud fallback**; a missing service is a clear failure, not a silent
  external call.

The build already implements the seam honestly: configured services are called
for real; unconfigured or unreachable ones raise a typed `503 not_configured`;
retrieval reports the strategy that actually ran (`embedding` only when a
configured service answered, otherwise `lexical` with `simulated: true`). What is
undecided is **which roles exist, which model serves each, and what each model is
certified able to do** — the model capability set.

## Decision drivers

1. **Role clarity** — the same platform needs a fast model for cheap drafting and
   a reasoning model for analysis; conflating them hides cost and quality.
2. **Capability truthfulness** — a model is approved for the modalities it is
   *validated* for (text vs vision vs embedding vs OCR). Image analysis against a
   text-only model is forbidden (D5).
3. **Offline & no fallback** — every role resolves to a locally hosted endpoint;
   no role may silently route to a cloud provider (P5, R-06).
4. **Governance** — every (org × classification × provider × model × endpoint)
   combination must be an explicit policy row; unknown = deny (G2, D4).
5. **Quality evidence** — R-04 rates local model quality as a high-impact risk;
   roles must be chosen with validation on the real server, not on faith.

## Options considered

### Option A — Single general-purpose model for every role
- **Buys:** simplest to run and govern; one endpoint to configure.
- **Costs:** no separation of fast vs reasoning quality/cost, and it tempts using
  a text model where vision or OCR is required — a D5 violation.

### Option B — Per-role local models on OpenAI-compatible endpoints (recommended)
- **Buys:** `FAST_MODEL` and `REASONING_MODEL` can differ in size and hardware
  profile; `VISION_MODEL`, embedding and OCR are declared separately, so a role
  can never be satisfied by a model that was not validated for its modality. One
  adapter shape (OpenAI-compatible) keeps the Router small and offline.
- **Costs:** more endpoints to run and inventory; the owner must size hardware
  per role and validate each.

### Option C — Cloud provider per role with policy gating
- **Rejected for the local target on P5:** requires internet and reintroduces the
  fallback risk. Permitted only where an explicit policy row authorises it and
  the deployment is not the offline target.

## Recommendation

**Adopt Option B: define the roles as `FAST_MODEL` and `REASONING_MODEL` for
text, plus distinct `VISION_MODEL`, embedding and OCR capabilities, each served
by a named, locally hosted, OpenAI-compatible endpoint and each validated for its
modality on the owner's hardware.**

The roles are the interface; the model IDs behind them are configuration. A role
with no configured endpoint fails with `503 not_configured`; it never borrows
another role's model.

## Consequences

- The **configuration inventory** must name, per role: endpoint, model ID,
  modality/capability, hardware, and validation result
  (`docs/ops/CONFIGURATION-INVENTORY.md`).
- The **policy matrix** must carry a row for every permitted
  (org × classification × provider × model × endpoint); absence is a denial. The
  build's `GET /ai/policies` and the gateway already enforce this.
- **No cloud fallback** in the local target is an acceptance test (G5, G2): with
  the internet disabled, every role either answers locally or fails closed.
- Embedding and OCR are **capabilities, not roles**: retrieval must keep
  reporting the strategy that ran, and ingestion must keep refusing an
  image-only document when OCR is unconfigured (the build already does both).
- Model quality validation on the real server becomes a **P5 gate activity**
  (R-04 mitigation); a role that fails validation is re-scoped, not silently
  downgraded.
- Changing a model behind a role is a configuration change, recorded and audited,
  not a code change.

## Ratification

The AI Engineer and the Owner record: the role list; the chosen model per role
with modality; the policy matrix rows; the hardware sizing; and the evidence that
each role was validated on the owner server **with the internet disabled**.

## References

- Plan: D5 (AI service boundary), D4 (AI policy & secrets), P4 (AI proposes,
  humans dispose), P5 (local-first, fail-closed), E1 (G1), G2, G4 (AI governance
  acceptance), G5, R-04, R-06.
- Build: `src/server/adapters/external.ts` (shared seam),
  `src/server/contexts/aiGateway.ts`, `knowledge.ts` (embedding + OCR seams),
  `machineTranslation.ts`, `capabilities.ts`, `GET /ai/policies`,
  `GET /server/capabilities`, `src/server/tests/adapters.test.ts`.
- Ops: `docs/ops/CONFIGURATION-INVENTORY.md`, `docs/ops/ACCEPTANCE.md`
  (offline/no-fallback check).