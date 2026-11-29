# Owner-server acceptance

The G6 acceptance procedure for the owner-server deployment (plan E1/G4/G5). It
maps each programme acceptance criterion to a concrete check: what is
**automated**, what is **owner-run**, and what is **N/A with a reason** — never a
silent pass.

## 0. Preconditions

- The release artefacts are fixed: `Dockerfile`, `docker-compose.yml`,
  `deploy/sitmap-api.service`, and the source at a known version.
- The configuration inventory (`docs/ops/CONFIGURATION-INVENTORY.md`) is filled
  for this environment.
- No cloud egress is required — and, for the final pass, none is permitted.

## 1. Automated checks

Run against a **running** server:

```bash
npm run acceptance                 # defaults to http://localhost:8080/api/v1
# or: node scripts/acceptance.mjs https://sitmap.internal/api/v1
```

`scripts/acceptance.mjs` prints a PASS/FAIL/N-A line per check and exits non-zero
on any FAIL. It covers:

| Check | Acceptance criterion |
|---|---|
| `/health` responds `ok` | Deployment |
| Dashboard SPA served at `/` | Deployment |
| Unauthenticated → `401`; disallowed action → typed `403` | AI governance / Access |
| Capability report is a valid self-description | **Truthfulness** |
| Machine translation unconfigured → typed `503 not_configured` | AI governance / no fallback |
| `en`/`ar` catalogs present and key-complete; `ar` is `rtl` | Bilingual |
| Report register answers; reviewer reads but cannot ingest | Evidence / Access |

**Required result:** zero FAIL. Paste the output into the release record.

## 2. Owner-run checks (not automatable by the script)

These need a real host, real services, or a real network change, so the script
marks them N/A and they are performed by the operator with the evidence recorded.

### 2.1 Clean install
1. Provision a fresh host per the configuration inventory.
2. Install from the release artefacts (systemd unit or compose), not from a dev
   checkout.
3. Confirm the server starts, `/health` is `ok`, and `/` serves the dashboard.
4. **Evidence:** install log + `npm run acceptance` output.

### 2.2 Backup / restore drill
> **Status when the data store is in memory:** N/A — the in-memory stores are a
> placeholder pending the Gate G1 data-store decision (ADR-08). This drill becomes
> executable the moment a durable store is wired; until then it must be recorded
> as **not performed**, not as passed.

Once ADR-08 is implemented:
1. Seed a known dataset; note the counts of reports, products, RFIs.
2. Take a backup (e.g. `pg_dump`).
3. Add one more record; take note of it.
4. Restore the backup into a scratch instance; confirm the counts match the
   backup point.
5. **Evidence:** commands used, before/after counts.

### 2.3 Rollback preserving newer data (plan P9)
1. Record the current release version.
2. Roll the **code/config** back to the previous version (keep the database).
3. Confirm records written after the rollback point are **still present** and the
   previous version reads them.
4. Roll forward again.
5. **Evidence:** versions before/after, and the count of records that survived.
> **Status when the data store is in memory:** N/A (ADR-08), as above.

### 2.4 Works offline (plan P5, G2)
1. Disable external egress on the host.
2. Re-run `npm run acceptance` — reachability, denials and fail-closed checks
   must still pass.
3. Exercise a model role, retrieval, OCR and translation: each either answers from
   the **local** service or fails typed (`503 not_configured` / `lexical`); none
   reaches the internet.
4. Confirm the map renders from the **local** tile origin.
5. **Evidence:** egress policy snapshot + acceptance output with egress disabled.

### 2.5 AI governance
1. Confirm every permitted `(org × classification × provider × model × endpoint)`
   is an explicit policy row (`GET /ai/policies`) and that an unlisted
   combination is denied.
2. Confirm audit records carry AI usage metadata (actor/task/provider/role/
   routing/latency/usage) and **no prompt or secret content**.
3. **Evidence:** policy matrix + a sample audit entry.

### 2.6 Security sign-off
- Penetration test before G6; remediation tracked to closure (plan G1).
- Secret-hygiene scan of code, config, exports and audit records.
- **Evidence:** pen-test report + remediation log; scan output.

## 3. Acceptance summary

| Criterion (plan G4) | Where checked | Result |
|---|---|---|
| Evidence integrity (immutable revisions, version-bound approval) | Automated contract tests + a manual walk | |
| Approval gate (main map/products only after versioned approval) | Manual walk as reviewer | |
| Uncertainty (approx/town/unplaced first-class) | Manual walk | |
| AI governance (denials, no fallback, no leakage) | §1 + §2.4 + §2.5 | |
| Bilingual (ar+en, LTR + right independent) | §1 + dashboard walk | |
| Deployment (clean install, backup/restore, rollback, offline) | §2.1–§2.4 | |
| Truthfulness (Available/Planned/Not implemented) | §1 capability report | |

## 4. Outcome

- All automated checks PASS, all owner-run checks performed with evidence, and §3
  complete → record the release (`docs/ops/RELEASE-RECORD.md`).
- Any FAIL or unperformed required check → **do not record a release**; open a
  remediation item.
