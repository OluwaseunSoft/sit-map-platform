# ADR-03 — APP-6 edition/profile & symbol scope

- **Status:** Proposed
- **Decision register:** D-05 (see also R-03)
- **Owner:** Product Owner + Sponsor
- **Gate:** G1
- **Date raised:** 2026-11-27
- **Ratified by / on:** _(empty until ratified)_

## Context

The layer model (D3) calls for user-created overlay layers that hold polygons,
text and **military symbols**. Full APP-6 is explicitly gated: it requires
agreeing an **edition/profile**, validating a **catalog**, and supporting **SIDC**
coding with **affiliations, status, echelon and modifiers**. The plan is equally
explicit that **basic presets are not APP-6 certification**, and R-03 warns that
an undecided edition causes symbol scope creep.

The current build ships the mechanism for this boundary: a small preset catalog;
a **gate** that requires both a recorded ratification and a retained catalog
that passes structural SIDC-shape and uniqueness checks; and gated encoding and
decoding. This validation is not authoritative conformance testing against an
APP-6 standard, and opening the application gate is not a certification claim.
The decision remains Proposed until the named owner ratifies it.

## Decision drivers

1. **Certification is a claim** — "APP-6 compliant" must be true or absent
   (principle P7, G8). An invented symbol set labelled certified is the
   truthfulness gap the rebuild exists to remove (A2).
2. **Edition & profile must be named** — APP-6 has editions and national
   profiles; a SIDC is only meaningful against a specific one.
3. **Catalog validation is a prerequisite** — the catalog, its version and its
   provenance must be supplied and validated before the first real SIDC.
4. **Scope control** — R-03 rates undecided-edition scope creep as *high*
   likelihood; the decision must bound what "symbols" means for this programme.
5. **Presets must keep working** — operators need *something* to draw with now;
   holding APP-6 must not hold the overlay feature.

## Options considered

### Option A — Ship basic presets only; APP-6 Not implemented
- **Buys:** zero certification risk, immediate value, honest labelling.
- **Costs:** no standardised military symbology — a real limitation if the
  customer's doctrine requires APP-6 symbols.

### Option B — Full APP-6 now, on an assumed edition
- **Rejected:** certifying against an edition the owner did not choose is a false
  claim, and it is exactly what R-03 is about.

### Option C — Presets now, APP-6 gated on a ratified edition + validated catalog (recommended)
- **Buys:** operators draw today with presets; APP-6 opens the moment the edition
  and catalog are supplied and the catalog passes the implemented checks,
  through a mechanism already built and tested; status labels stay truthful in
  both states.
- **Costs:** a period during which APP-6 reads "Planned"; the owner must produce
  the edition decision and catalog before the application gate opens; the
  implementation's structural checks do not certify symbols.

## Recommendation

**Adopt Option C: keep basic presets as Available, and keep APP-6 as Planned
until the owner ratifies an edition/profile and supplies a catalog that passes
structural and uniqueness checks for the recorded decision. The application gate
opens on data, not on a code change; this is not APP-6 certification.**

The build enforces the application gate: encoding and decoding are refused while
it is closed, and overlay symbols must be present in the retained catalog. The
catalog and decision currently live in memory and are lost on restart. The
capability report states the symbol set's state rather than implying
certification.

## Consequences

- The **status label is load-bearing**: until ratification, every symbol surface
  reads Available (presets) / Planned (APP-6), and no artefact may say
  "APP-6 compliant".
- The owner must supply, and the programme must record: the **edition**
  (e.g. APP-6 version), the **profile** (national/coalition), the **catalog** and
  its version/provenance, and the **modifier set** in scope.
- Catalog validation becomes a **release gate step**: an empty catalog or one
  with malformed or duplicate entries does not open the application gate.
  Authoritative conformance validation remains an owner/release responsibility.
- Scope is bounded by the ratified edition — new symbol families are a change
  request, not an unbounded backlog (R-03 mitigation).
- Presets are never deleted when APP-6 opens; preset and SIDC-anchored objects
  coexist on the same overlay layer.

## Ratification

The Product Owner and Sponsor record: the edition and profile; the catalog source
and version; confirmation that catalog validation passes in a release; and the
explicit statement that basic presets are **not** a certification claim.

## References

- Plan: A2 (truthfulness gap), D3 (layer model & symbols), P7 (truthful status),
  E1 (G1), G4 (truthfulness acceptance), R-03, Appendix 1.
- Build: `src/server/store/symbolCatalogStore.ts` (presets, gate, `validateSidc`,
  `encodeSidc`, `validateCatalog`), `src/server/contexts/symbols.ts`,
  `POST /symbols/encode`, `POST /symbols/catalog/validate`,
  `src/server/tests/symbols.test.ts`, `GET /server/capabilities`.