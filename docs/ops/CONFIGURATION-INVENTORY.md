# Configuration inventory

The inventory of everything the **owner server** must provision for SitMap. It is
the artefact Gate G6 reviews alongside the release record: a release cannot be
accepted against an inventory with blanks in the rows that release depends on.

**Fill one sheet per environment** (pilot, production). Where a value is not yet
decided, leave it blank and link the ADR that closes it — a blank is honest; a
guess is not.

Legend: **State** is one of Configured / Planned / Not implemented, matching the
product's own truthfulness rule (plan principle P7).

---

## 1. Identity & transport

| Item | Value | Source | State | Verified by / on |
|---|---|---|---|---|
| Identity service (OIDC issuer) | | ADR-02 | | |
| Identity product & version | | ADR-02 | | |
| Client id / redirect | | ADR-02 | | |
| OIDC audience / role claim mapping | | SitMap client roles | | |
| Identity database / persistent volume | | Keycloak PostgreSQL | | |
| MFA posture | | Security | | |
| TLS termination point | | ADR-02 | | |
| Certificate issuer & expiry | | Security | | |
| TLS certificate/key backup and rotation | | Owner PKI | | |
| Keycloak database backup / restore evidence | | G6 | | |
| Offline login evidence | | ADR-02 | | |
| Development principals disabled? | yes/no | Security | | |

## 2. AI roles & model services (one row per role)

The roles are the interface; the endpoint and model behind each are configuration
(ADR-04). Every endpoint is **local to the owner server**; cloud providers are
permitted only where a policy row explicitly authorises them and the deployment
is not the offline target.

| Role / capability | Endpoint base URL | Model id | Modality | Hardware | Validated on server? | State |
|---|---|---|---|---|---|---|
| `FAST_MODEL` | | | text | | | |
| `REASONING_MODEL` | | | text | | | |
| `VISION_MODEL` | | | vision | | | |
| embedding | | | embedding | | | |
| OCR | | | OCR | | | |
| machine translation | | | text→text | | | |

Env seams (see `.env.example`): `SITMAP_AI_BASE_URL`, `SITMAP_EMBEDDING_BASE_URL`,
`SITMAP_OCR_BASE_URL`, `SITMAP_TRANSLATION_BASE_URL` (each with `_API_KEY`).

## 3. AI policy matrix

Every permitted `(org × classification × provider × model × endpoint)` combination
is an explicit row; **absence is a denial** (plan D4, G2). Record the matrix file
location and its review date here; the live view is `GET /ai/policies`.

| Item | Value |
|---|---|
| Policy matrix source (file / config) | |
| Reviewed by / on | |
| RESTRICTED-via-cloud authorised? | yes/no + approver |

## 4. Map, tiles & presentation assets

Served locally from the owner server; the client reads the origins from
`GET /presentation/resources` (ADR-01).

| Item | Value | Notes | State |
|---|---|---|---|
| Map engine & version | | ADR-01 | |
| Tile dataset | | licence-cleared | |
| Tile coverage (bbox) | | | |
| Tile zoom range (min–max) | | | |
| Tile dataset version / date | | | |
| Map style document | | | |
| Sprite sheet | | | |
| Fonts (Arabic-capable) | | glyph delivery | |
| `SITMAP_MAP_TILES_URL` | | | |
| `SITMAP_MAP_STYLE_URL` | | | |
| `SITMAP_SPRITES_URL` | | | |
| `SITMAP_FONTS_URL` | | | |

## 5. Data store & backup (ADR-08)

| Item | Value | Notes |
|---|---|---|
| Data store product & version | | ADR-08 |
| Data directory / volume | | |
| Backup method | | e.g. `pg_dump` + PITR |
| Backup location & retention | | owner policy |
| Restore procedure reference | | `docs/ops/RUNBOOKS.md` |
| Rollback procedure reference | | code/config rollback, preserves newer data |
| `SITMAP_DATASTORE_URL` | | |

## 6. Host & runtime

| Item | Value |
|---|---|
| Host / VM description | |
| OS & kernel version | |
| Node.js version | |
| CPU / RAM / GPU per model role | |
| Disk for tiles + store + backups | |
| Egress policy (must permit no cloud in local target) | |
| Process manager (systemd unit / compose) | |
| Log location & rotation | |

## 7. Symbol set (ADR-03)

| Item | Value | State |
|---|---|---|
| APP-6 edition / profile | | |
| Symbol catalog source & version | | |
| Catalog validation result | | |
| Presets (basic) | built in | Available |

## 8. Processing software (document pipeline)

| Item | Version | Source / licence |
|---|---|---|
| OCR engine | | |
| Image pre-processing | | |
| Any format converters | | |

---

## Sign-off

| Role | Name | Date |
|---|---|---|
| Owner / operations lead | | |
| Security | | |
| Architect | | |
