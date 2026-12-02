# ADR-02 — Authentication/identity service standard & transport

- **Status:** Proposed
- **Decision register:** D-08
- **Owner:** Security + Architect
- **Gate:** G1
- **Date raised:** 2026-11-27
- **Ratified by / on:** _(empty until ratified)_

## Context

Identity is the first control every other control rests on. The plan's governance
model (D4) binds **membership + permissions + clearance + layer scope**, all
**enforced server-side** (principle P6), and the deployment target runs on the
owner's server **with external internet disabled** (P5). An identity service that
only works when a cloud is reachable is therefore disqualified for the local
target.

The current build verifies a small set of development principals so the access
model can be exercised honestly, and it issues an opaque bearer token resolved
server-side. That is a contract slice, not the production identity decision. This
ADR chooses the production standard and the transport.

## Decision drivers

1. **Self-hosted & offline** — the IdP must run on the owner server; no external
   SaaS dependency in the local target.
2. **Named roles & least privilege** — Administrator, Operator, Analyst,
   Reviewer, Viewer plus custom roles (D4), mapped into the platform's
   permissions.
3. **Clearance & layer scope stay here** — the IdP authenticates; SitMap
   authorises. Classification clearance and overlay/layer ownership are not
   directory attributes and must not be delegated to the IdP.
4. **Transport** — credentials and tokens must not travel in the clear on the
   owner's network; HTTPS is required for the owner-server profile.
5. **Auditability** — every authenticated action ties to an actor for the audit
   trail (D4), without leaking secrets.

## Options considered

### Option A — Self-hosted OpenID Connect (Keycloak) + HTTPS
- **Buys:** standard OIDC, group/role mapping, MFA, a well-understood operational
  model, fully offline when self-hosted. It becomes the owner's identity standard
  for this and future services.
- **Costs:** another service to run, back up and patch on the owner server; its
  own backup/restore joins the G6 drill.

### Option B — Bind to the owner's existing directory (LDAP/Active Directory)
- **Buys:** users and groups already exist; no new credential store.
- **Costs:** ties SitMap to whatever directory the owner runs; harder to run a
  clean isolated pilot; role mapping is per-deployment configuration.

### Option C — Built-in credential store (as currently built), hardened
- **Buys:** zero extra services, simplest offline story, fewest moving parts.
- **Costs:** the platform becomes responsible for password policy, rotation,
  reset and MFA — a security surface better owned by an IdP. Acceptable only for
  the pilot.

### Option D — External/hosted identity (SaaS OIDC)
- **Rejected on P5:** requires internet; unusable in the local target.

## Recommendation

**Adopt Option A: self-hosted OIDC (Keycloak) over HTTPS as the production
identity standard, with the current development principals retained behind the
same interface for the pilot and the contract tests.**

The IdP answers *who is this*; SitMap continues to resolve *what may they see*.
Options B and C remain available for a single-owner pilot, but the delivery
target is A.

## Consequences

- `src/server/contexts/auth.ts` keeps its stable shape — a principal with a
  resolved `AccessContext` — so swapping the credential source is a contained
  change and the test suite keeps meaning.
- Keycloak becomes a G6 item: its configuration is part of the configuration
  inventory, its backup is part of the backup/restore drill, and its version is
  part of the dependency/supply-chain review (G3).
- **HTTPS becomes mandatory** for the owner-server profile. The deployment
  artefacts (systemd unit, `docker-compose.yml`) must terminate TLS or sit behind
  a terminator; plain HTTP is a development-only posture.
- Clearance and layer scope are **not** sourced from the directory; they are
  SitMap-managed and stay server-enforced.
- Development principals must be **impossible to enable accidentally** in a
  production profile — the current build is dev-only and must remain so.

## Ratification

Security and the Architect confirm the standard and record: the IdP product and
version; the OIDC client configuration; the group→role mapping; the TLS
termination point; and evidence that the offline login path works with the
internet disabled.

## References

- Plan: D4 (governance & security), P5 (local-first, fail-closed), P6 (least
  privilege by construction), E1 (G1), G2 (compliance & residency), G3
  (supply chain).
- Build: `src/server/contexts/auth.ts`, `src/server/http/server.ts` (auth
  boundary and audit), `src/server/store/accessStore.ts` (SitMap-owned
  authorisation), `web/auth.js` (OIDC PKCE login), `deploy/sitmap-api.service`,
  `docker-compose.yml`.
- Ops: `docs/ops/CONFIGURATION-INVENTORY.md` (identity/HTTPS fields).