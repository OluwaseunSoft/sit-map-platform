import type { AccessContext, Capability, ServerCapabilities } from '../domain.ts';
import { AI_MODEL_ROLES } from '../domain.ts';
import { ASSET_ENV, isConfigured, readAiRoleConfig, SERVICE_ENV } from '../adapters/external.ts';
import { requirePermission } from './access.ts';
import { getOidcConfig } from './auth.ts';
import { aiEnabled } from '../store/aiSettings.ts';

/**
 * Server capabilities (owner-server deployment).
 *
 * The owner-server deployment is a real concern: local map tiles/styles, fonts,
 * sprites and the model/OCR/embedding services all run on the owner's Linux
 * host. This endpoint is the deployment's honest self-description — it reports
 * exactly what is wired in *this* process so nobody reads a running API as a
 * fully-provisioned deployment.
 *
 * It reveals infrastructure configuration, so it is gated on `settings.read`
 * (operator + reviewer), not open to every reader.
 */

const API_VERSION = '1.0.0';

/** Bytes-per-service description, kept here so the report and adapters agree. */
function services(): Capability[] {
  const configuredAiRoles = AI_MODEL_ROLES.filter((role) => readAiRoleConfig(role) !== null);
  const missingAiRoles = AI_MODEL_ROLES.filter((role) => !configuredAiRoles.includes(role));
  const allAiRolesConfigured = missingAiRoles.length === 0;
  const embedding = isConfigured(SERVICE_ENV.embedding.url);
  const ocr = isConfigured(SERVICE_ENV.ocr.url);
  const translation = isConfigured(SERVICE_ENV.translation.url);
  const datastore = isConfigured(SERVICE_ENV.datastore.url);
  const oidc = getOidcConfig();

  return [
    {
      key: 'identity',
      purpose: 'Production authentication and identity-provider integration.',
      state: oidc.mode === 'oidc'
        ? (oidc.enabled ? 'configured' : 'not_configured')
        : 'configured',
      external: oidc.mode === 'oidc',
      detail: oidc.mode === 'oidc'
        ? (oidc.enabled
          ? 'OIDC mode is configured for the owner identity provider; HTTPS and IdP reachability are deployment requirements.'
          : 'OIDC mode is enabled but issuer/audience/client configuration is incomplete.')
        : 'Development credential mode is active; local self-service identity must be disabled outside a pilot.',
    },
    {
      key: 'datastore',
      purpose: 'Durable persistence of reports, evidence and products.',
      state: datastore ? 'configured' : 'in_memory',
      external: datastore,
      detail: datastore
        ? 'A datastore service is configured; the in-memory stores remain the working set in this build.'
        : 'In-memory stores only (pending the Gate G1 data-store decision). Data is lost on restart; seed it back.',
    },
    {
      key: 'ai_gateway',
      purpose: 'Draft analytical text for AI-eligible workflow stages.',
      state: allAiRolesConfigured ? 'configured' : 'not_configured',
      external: configuredAiRoles.length > 0,
      detail: !aiEnabled() ? 'AI is off. Administrators can enable roles in Settings → AI Gateway.'
        : allAiRolesConfigured
        ? 'Every logical role has an independent OpenAI-compatible endpoint and model; calls never fall back across roles.'
        : `Configured roles: ${configuredAiRoles.join(', ') || 'none'}. Missing roles: ${missingAiRoles.join(', ')}. Missing roles fail with 503; no stub or cross-role fallback is used.`,
    },
    ...AI_MODEL_ROLES.map((role) => {
      const configured = readAiRoleConfig(role) !== null;
      return {
        key: `ai_${role.toLowerCase()}`,
        purpose: `OpenAI-compatible destination for ${role}.`,
        state: configured ? 'configured' as const : 'not_configured' as const,
        external: configured,
        detail: configured
          ? 'This role has its own configured endpoint and model ID.'
          : 'This role has no complete endpoint/model configuration and fails with 503; another role is never substituted.',
      };
    }),
    {
      key: 'embedding',
      purpose: 'Semantic retrieval over registered document chunks.',
      state: embedding ? 'configured' : 'not_configured',
      external: embedding,
      detail: embedding
        ? 'An embedding service is configured; retrieval ranks chunks by cosine similarity.'
        : 'No embedding service configured; retrieval matches lexically and reports strategy "lexical".',
    },
    {
      key: 'ocr',
      purpose: 'Extract text from an uploaded document image.',
      state: ocr ? 'configured' : 'not_configured',
      external: ocr,
      detail: ocr
        ? 'An OCR service is configured; an image submission is extracted to text before chunking.'
        : 'No OCR service configured; an image submission without text is refused with 503 not_configured.',
    },
    {
      key: 'translation',
      purpose: 'Machine-translate a report account into another report language.',
      state: translation ? 'configured' : 'not_configured',
      external: translation,
      detail: translation
        ? 'A machine-translation service is configured; produced text is marked machine and simulated false.'
        : 'No machine-translation service configured; the machine endpoint refuses with 503 not_configured.',
    },
  ];
}

function assets(): Capability[] {
  const tiles = isConfigured(ASSET_ENV.map_tiles);
  const style = isConfigured(ASSET_ENV.map_style);
  const sprites = isConfigured(ASSET_ENV.sprites);
  const fonts = isConfigured(ASSET_ENV.fonts);
  return [
    { key: 'map_tiles', purpose: 'Local map tile origin served by the owner server.', state: tiles ? 'configured' : 'not_configured', external: tiles, detail: tiles ? 'A local tile origin is configured.' : 'No local tile origin configured; map tiles are not served from this deployment.' },
    { key: 'map_style', purpose: 'Local map style document.', state: style ? 'configured' : 'not_configured', external: style, detail: style ? 'A local map style is configured.' : 'No local map style configured.' },
    { key: 'sprites', purpose: 'Map symbol sprite sheet.', state: sprites ? 'configured' : 'not_configured', external: sprites, detail: sprites ? 'A sprite origin is configured.' : 'No sprite origin configured.' },
    { key: 'fonts', purpose: 'Arabic-capable fonts served locally.', state: fonts ? 'configured' : 'not_configured', external: fonts, detail: fonts ? 'A local font origin is configured.' : 'No local font origin configured; Arabic glyph delivery is not available from this deployment.' },
  ];
}

const NOTES = [
  'This endpoint describes this process, not the intended deployment: it says what is wired, never what is planned.',
  'No service is called to produce this report; states reflect configuration only.',
  'Static asset origins (tiles, styles, sprites, fonts) are published for the client, not proxied here.',
];

export function getCapabilities(access: AccessContext, startedAt: number): ServerCapabilities {
  requirePermission(access, 'settings.read');
  return {
    server: {
      api_version: API_VERSION,
      node_version: process.version,
      uptime_seconds: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
    },
    capabilities: [...services(), ...assets()],
    notes: NOTES,
  };
}
