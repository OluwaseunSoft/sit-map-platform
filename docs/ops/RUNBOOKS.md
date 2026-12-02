# Runbooks

Operational procedures for the owner server (plan G5). Each runbook is a short,
copy-pasteable procedure with a clear "done" test. Commands assume the server is
run per the release artefacts; substitute your own host names and paths.

> These runbooks describe the **current build** honestly. Where a step depends on
> a decision not yet taken (durable persistence, ADR-08) it says so instead of
> pretending the step works.

---

## Operator

### O1 — Start the server
```bash
NODE_ENV=development npm start  # local-only profile, listens on 127.0.0.1:8081
```
**Done when:** `GET /health` returns `{"status":"ok", ...}`.

The owner-server profile is started with `docker compose up -d --build`; it
requires the OIDC and certificate configuration in the inventory and publishes
only the Caddy HTTP/HTTPS ports.

### O2 — Stop the server
Stop the process (Ctrl-C, or `systemctl stop sitmap-api` under the systemd unit).
**Done when:** `GET /health` no longer connects.

### O3 — Load the worked example (dev/pilot)
```bash
npm run seed                    # server must be running
```
**Done when:** the seed prints `All steps succeeded.`

> With the **in-memory** store (pending ADR-08) data is lost on restart, so the
> seed is re-run after every restart. Once a durable store is wired this becomes
> a one-time step.

### O4 — Check what this deployment has wired
```bash
npm run acceptance
```
**Done when:** zero FAIL and the capability lines list each service's real state.

### O5 — Rotate a service key
1. Update the secret in the deployment's environment (not in any file committed
   to source).
2. Restart the server.
3. Confirm `GET /server/capabilities` still shows the capability `configured`.
**Done when:** the acceptance script passes and the capability is still configured.

### O6 — Point a role at a new model endpoint
1. Set the role's env var (e.g. `SITMAP_AI_BASE_URL`, `SITMAP_OCR_BASE_URL`).
2. Restart; confirm the capability flips to `configured`.
3. Record the change in the configuration inventory and audit note.
**Done when:** the capability is `configured` and a real call is marked
`simulated: false`.

### O7 — Verify identity and HTTPS
1. Confirm `https://<app-host>/api/v1/auth/oidc/config` reports `mode: oidc` and
   `enabled: true`.
2. Confirm the browser trusts the installed certificate and client-network
   access to the application over HTTP is unavailable.
3. Sign in with an owner-provisioned Keycloak user and verify the SitMap role,
   PUBLIC clearance and configured layer scope.
4. Repeat the login test with external internet access disabled.
**Done when:** the session is established through the local IdP and no direct
API, Keycloak HTTP, or application HTTP port is reachable from client networks.

---

## Analyst

### A1 — Ingest a report
Use the dashboard (**Reports → in your scope**) or `POST /reports`.
**Done when:** the report appears in your scope with status `pending`.

### A2 — Assess and locate
Set grades (reliability/credibility), classification and an anchor with a basis
note. **Done when:** the report carries a located anchor and an assessment.

> Approximate stays approximate: a `town` anchor is never silently promoted to
> `exact`. If you need `exact`, supply source coordinates and a basis note.

### A3 — Run the controlled workflow
Run the 8 stages in order; only `analysis` may use AI.
**Done when:** every stage has a saved output and analysis output is marked a
draft.

### A4 — Translate a report account
Add a human translation, or request a machine draft.
**Done when:** the translation is on the record marked `is_translation: true`;
a machine draft is marked `machine:*` and never reads as human work.

---

## Reviewer

### R1 — Approve a report for the main map
Confirm the assessment, the note, the coordinates and the location confirmation
are present at the same revision. **Done when:** approval binds to that version;
a later edit makes it visibly **stale**.

### R2 — Review and approve a product
Generate or open a product, review it, then approve the specific version.
**Done when:** the product is approved and its pinned sources are still current;
if a source changed, the product is stale and must be re-approved.

### R3 — Answer and approve an RFI
Provide an evidence-linked answer, then approve it.
**Done when:** the answer is approved **and** its cited sources are still current
(else it is stale).

---

## Administrator

### X1 — Add a principal / role
Grant membership, permissions, clearance and layer scope.
**Done when:** the principal's calls resolve to the intended scope, and a
disallowed call returns a typed denial (not a silent success).

### X2 — Change a setting
Update a settings category (e.g. report display alignment).
**Done when:** the change is visible to readers and recorded in the audit trail.

### X3 — Read the audit trail
Configuration changes, approvals and AI usage metadata (no prompt/secret content).
**Done when:** you can trace an approval and an AI invocation to their actor.

---

## Recovery

### RC1 — A capability returns `503 not_configured`
This is **expected** when the service is not wired. Either configure the service
per the configuration inventory, or accept the fail-closed behaviour.

**Do not** work around it by faking a result; that breaks the truthfulness rule.

### RC2 — The register is empty after a restart
Expected with in-memory stores. Re-run the seed (O3). Permanent data requires the
durable store (ADR-08).

### RC3 — Restore from backup
> Requires a durable store (ADR-08). Until then there is nothing to restore.
1. Stop the server.
2. Restore the store from the most recent backup per the inventory's procedure.
3. Start the server; confirm counts match the backup point.
**Done when:** the acceptance script passes and the counts are as expected.

### RC4 — Roll back a release (preserving newer data)
1. Roll **code/config** back to the previous version; **do not** restore the
   database over newer records.
2. Start the server; confirm records written after the rollback point are still
   present.
**Done when:** the older version reads the newer records.
