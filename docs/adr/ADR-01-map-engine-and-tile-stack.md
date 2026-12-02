# ADR-01 — Map engine & tile stack

- **Status:** Proposed
- **Decision register:** D-03 (see also R-01)
- **Owner:** Architect
- **Gate:** G1
- **Date raised:** 2026-11-27
- **Ratified by / on:** _(empty until ratified)_

## Context

SitMap needs **two** map responsibilities, and the plan keeps them distinct
(D2):

- the **Analyst map** — a working view with pending/unplaced/priority items and
  provisional anchors; and
- the **main map** — only assessed, located, human-approved reporting.

Both must work on the owner's Linux server **with external internet disabled**
(principle P5). The reference build recorded a **critical MapLibre finding** as a
production blocker (A2, R-01), and G3 requires zero critical and zero high
production dependency blockers at G1 and G6. This ADR exists so that the map
stack is chosen deliberately, and so the licence and offline-tile questions are
answered *before* P2 builds on it.

The dashboard already ships a dependency-free **schematic** (SVG) view that plots
recorded anchors and owned overlays. That is a truthful fallback, not a basemap,
and it is what the deployment shows when no tile origin is configured — see
`GET /presentation/resources`. This ADR is about the real basemap engine; the
schematic is the graceful degradation, not the decision.

## Decision drivers

1. **Offline capability** — must render from locally served tiles and a locally
   served style with the internet disabled.
2. **Licence clarity** — the engine, the style, the fonts/sprite assets and the
   tile dataset must each be licence-cleared for the owner's use; "it works if
   you are online" is not acceptable.
3. **Dependency weight & findings** — the chosen engine's transitive dependency
   tree must clear G3 (zero critical/high blockers). The MapLibre finding must be
   explained, not repeated.
4. **Two-map fit** — one engine serving both the analyst and main map, so the
   publication gate is enforced in data, not duplicated per map.
5. **RTL & Arabic** — labels and the surrounding UI must survive a right-aligned
   LTR base with mixed-script content (D6).

## Options considered

### Option A — MapLibre GL JS + locally hosted vector tiles and style
- **Buys:** modern vector rendering, good label placement, strong RTL support,
  and a style spec that can be served entirely from the owner server.
- **Costs:** WebGL dependency, a heavier client, and the very finding the
  reference build flagged. Making it acceptable means pinning a version, running
  the dependency scan, and proving the licence chain for style + tiles + glyphs
  + sprites.
- **Risk:** a licence or offline-tile failure surfaces *after* P2 has built on
  it — exactly R-01.

### Option B — Leaflet + locally hosted raster tiles (recommended)
- **Buys:** very small, no WebGL, decades of offline deployment experience,
  trivial to serve raster tiles and a self-contained style from the owner server.
  Licence surface is small and well understood (Leaflet is BSD-2-Clause; raster
  tiles are covered by the owner's dataset licence).
- **Costs:** raster tiles at high zoom cost disk and bandwidth; vector styling
  (data-driven colour by classification) needs an overlay layer rather than
  style expressions.
- **Fit:** the classification-coloured report layer and the overlay polygons are
  already simple GeoJSON-style data — a Leaflet overlay draws them directly.

### Option C — OpenLayers
- **Buys:** the most capable offline vector story, no vendor lock-in, mature.
- **Costs:** the largest client bundle of the three and the steepest
  integration; disproportionate for two maps whose differentiating logic lives
  server-side behind the approval gate.

### Option D — Keep only the schematic (no basemap)
- **Buys:** zero dependencies, works everywhere, already shipped.
- **Costs:** no terrain, roads or place context — unacceptable for real
  situational awareness. This is the fallback, not the answer.

## Recommendation

**Adopt Option B: Leaflet with raster tiles, styles, fonts and sprites all served
by the owner server, and keep the existing schematic as the documented
degradation when no tile origin is configured.**

Rationale: it is the option that most directly answers R-01 (licence + offline),
keeps the G3 dependency surface small, and fits the two-map model because the
publication gate stays a server rule while the client only draws what it is
given. If the G1 spike shows the owner's tile dataset is vector-only, revisit
Option A with the licence chain evidenced first.

## Consequences

- The owner must provide a **local tile dataset** and a **style**, and state
  **coverage, min/max zoom and dataset version** in the configuration inventory
  (`docs/ops/CONFIGURATION-INVENTORY.md`). Tiles are served from the owner
  server, not a CDN.
- `SITMAP_MAP_TILES_URL` / `SITMAP_MAP_STYLE_URL` / `SITMAP_SPRITES_URL` /
  `SITMAP_FONTS_URL` become the seam; when unset, the dashboard says so and shows
  the schematic.
- Classification-coloured reporting is drawn as a Leaflet overlay layer, not a
  style expression — a small client-side code path, tested against the same
  contract the schematic uses.
- No online basemap provider is used in the local target; using one would breach
  P5.
- Client bundle size becomes a thing to track at G6.

## Ratification

The Architect confirms the engine and the tile/licence chain, and the G1
dependency spike records: chosen engine and pinned version; dependency scan
result (critical/high counts, must be zero); evidence that the style, glyphs,
sprites and tile dataset are each licence-cleared and offline-capable.

## References

- Plan: A2 (dependency risk), D2 (two maps, one gate), D6 (bilingual/RTL),
  E1 (G1), G3 (dependency assurance), R-01, Appendix 1.
- Build: `GET /presentation/resources`, `src/server/contexts/presentation.ts`,
  dashboard `viewMap` in `web/app.js`, locally vendored Leaflet 1.9.4 assets
  under `web/vendor/leaflet/`.
- Ops: `docs/ops/CONFIGURATION-INVENTORY.md` (tile coverage/zoom/dataset fields).