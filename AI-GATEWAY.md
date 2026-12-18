# Optional AI gateway

Sign in as an administrator and open **Settings → AI Gateway**. On a local development instance the administrator is `usr_admin_dev`. Use the credentials displayed on the local sign-in page. Keep development accounts on loopback and use test credentials.

1. Choose Fast, Reasoning or Vision. Each role has an independent destination.
2. Select Ollama, OpenAI or Custom. Enter the provider's exact model ID. Use the base URL ending in `/v1` for providers that expose that path. The gateway adds `/models` and `/chat/completions`.
3. Enter a key if required. Select only the classifications you intend to send to this destination. Changing the destination clears the checkboxes and requires a new key if the provider needs one.
4. **Test connection** checks that the model appears in the provider's model list. This explicit check works even with AI off. It sends no report or prompt and does not verify inference quality or vision support.
5. Select **Enable AI** and **Save gateway settings**. Saving applies immediately. To disable, uncheck the switch and save. This prevents new invocations and automatic AI probes. Previously started requests may finish.

Only configured roles can run. Missing roles never fall back to other models. A caller needs AI invocation permission, sufficient clearance, and a matching organization, classification, role and destination policy. The bundled policy applies to `org_training`. Only loopback destinations can accept RESTRICTED data. A local proxy can still forward requests, so verify its configuration independently.

The Server view reports individual role readiness. Its aggregate AI capability requires all three roles and may show `not_configured` with a working Fast model. The existing health endpoint can report degraded when optional providers are absent. Non-AI workflows remain available.

## Using AI Copilot

Sign in as an operator with `report.read`, `ai.invoke` and `ai.policy.read`. Open **AI Copilot**, choose a configured text model and classification, and select one to ten reports. If the register is empty, users with `report.ingest` can use **Reports → Add field report**. That form creates a pending, unplaced record independently of AI. Development reports are held in memory and disappear on restart.

The provider receives the question and, when it fits the 1,500-character limit, the preceding question in the same selection. Each numbered source includes up to 2,000 characters of original text, report status, creation and event times, place name, criticality, reliability and credibility. Sender fields, exact coordinate fields, document references and revision histories are excluded. Sensitive data written in the original text or questions still goes to the selected provider. Check the destination and classification before sending.

The server fetches the current reports by ID, checks layer and clearance, requires a single classification and applies the gateway policy. A denied or missing source blocks the whole request. The current register uses the shared training dataset and the supplied AI policies cover only `org_training`.

Expand the numbered source under a draft to compare the excerpt. **Open report** shows the current record. Model citations may be wrong. The transcript clears when you leave the view, change the source set after an answer, or start a new conversation. The model cannot edit records or publish drafts.

## Deployment

- No AI service is required to start SitMap. Complete environment roles from `.env.example` are used until overridden. Set variables in the server process before launch. The Node startup command does not automatically read a dotenv file.
- The OpenAI preset uses `https://api.openai.com/v1`. For other remote services, set `SITMAP_AI_ALLOWED_URLS` to comma-separated exact HTTPS base URLs before startup. An existing role's environment URL is also approved for that role. Redirects are refused. Loopback refers to the API host or container.
- The dashboard never receives stored keys. Leaving the password field blank retains an existing key for the same role, provider and URL. Use **Clear saved key** to remove it. A role using an inherited environment key continues to read it at the same endpoint.
- The Node server stores settings encrypted with AES-256-GCM in `data/ai/gateway.enc`. Protect the entire directory, including `gateway.key`. Anyone with both files can decrypt the settings. Restrict Windows access using filesystem ACLs. Use a server-managed environment key for deployments where credentials must stay outside this directory.
- Back up the pair together. Set `SITMAP_AI_SETTINGS_DIR` to change the storage directory. Compose uses a dedicated volume. Use one writer per settings directory. To restore environment defaults, stop the server, move the encrypted settings and key to a protected backup location, and restart.
- Serve the dashboard over HTTPS outside local development. Never commit credentials, the key file or the settings database.
