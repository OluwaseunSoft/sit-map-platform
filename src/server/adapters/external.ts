import { notConfigured } from '../http/errors.ts';
import type { AiModelRole } from '../domain.ts';
import { aiEnabled, roleSettings } from '../store/aiSettings.ts';

/**
 * Shared seam for every external service the platform talks to.
 *
 * Design rules this module makes real:
 *  - A service is either **configured** (a base URL is present in the
 *    environment) or **not**. There is no third state and no default host.
 *  - When a service is configured but unreachable, the call is refused with
 *    `503 not_configured`. It never silently degrades to a local stub, because a
 *    caller must never mistake a stub for a real model because the network
 *    blipped.
 *  - Nothing here is called unless the service is configured, so an unconfigured
 *    deployment never attempts a network call.
 *
 * This is the same seam the AI gateway uses, factored out so embedding, OCR and
 * machine translation behave identically and a capability report can describe
 * every one of them truthfully.
 */

export interface ExternalConfig {
  /** Base URL with any trailing slashes removed. */
  url: string;
  apiKey?: string;
}

export interface AiRoleConfig extends ExternalConfig {
  model: string;
}

/** Read a service's configuration from the environment, or null when unset. */
export function readConfig(urlVar: string, keyVar?: string): ExternalConfig | null {
  const url = process.env[urlVar];
  if (typeof url !== 'string' || url.trim().length === 0) return null;
  const key = keyVar ? process.env[keyVar] : undefined;
  return {
    url: url.trim().replace(/\/+$/, ''),
    ...(key && key.trim().length > 0 ? { apiKey: key.trim() } : {}),
  };
}

export function isConfigured(urlVar: string): boolean {
  return readConfig(urlVar) !== null;
}

export { AI_ROLE_ENV } from '../store/aiSettings.ts';

export function readAiRoleConfig(role: AiModelRole): AiRoleConfig | null {
  if (!aiEnabled()) return null;
  const { url, model, apiKey, classifications, provider } = roleSettings(role);
  if (!url || !model || !classifications.length || (provider === 'openai' && !apiKey)) return null;
  return { url, model, apiKey };
}

export async function readResponseJson(response: Response, limit: number): Promise<unknown> {
  if (!response.body) throw new Error('Missing response body.');
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel();
    throw new Error('Response is too large.');
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error('Response is too large.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

/**
 * POST JSON to a configured service. A network failure or non-2xx response is a
 * `503 not_configured` — the platform denies rather than pretending, so a
 * failure upstream can never be presented as a successful result.
 */
export async function postJson<T>(
  cfg: ExternalConfig,
  path: string,
  body: unknown,
  what: string,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.url}${path}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw notConfigured(`The configured ${what} service is unreachable.`);
  }
  if (!res.ok) {
    if (res.status === 429 && path === '/chat/completions') {
      // Only translate known codes. Provider messages can contain private data.
      const body = await readResponseJson(res, 64 * 1024).catch(() => null) as
        { error?: { code?: string; type?: string } } | null;
      const code = body?.error?.code ?? body?.error?.type;
      if (code === 'credit_balance_exhausted')
        throw notConfigured('AI provider credits are exhausted (429). Restore the API credit balance before retrying.');
      if (code === 'insufficient_quota')
        throw notConfigured('AI provider quota exhausted (429). Check API billing and spending limits.');
      if (code === 'rate_limit_exceeded' || code === 'slow_down') {
        const seconds = Number(res.headers.get('retry-after'));
        const wait = Number.isSafeInteger(seconds) && seconds > 0
          ? `Wait at least ${seconds} seconds before retrying.` : 'Wait before retrying.';
        throw notConfigured('AI provider rate limit reached (429). ' + wait);
      }
      throw notConfigured('AI provider returned HTTP 429. Check API quota and rate limits.');
    }
    await res.body?.cancel();
    throw notConfigured(`The configured ${what} service returned HTTP ${res.status}.`);
  }
  try {
    return (await readResponseJson(res, 16 * 1024 * 1024)) as T;
  } catch {
    throw notConfigured(`The configured ${what} service returned an invalid or oversized JSON response.`);
  }
}

/** Cosine similarity of two equal-length vectors. Returns 0 for a zero vector. */
export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// Environment variable names, in one place so the capability report and each
// adapter can never drift apart.
export const SERVICE_ENV = {
  embedding: { url: 'SITMAP_EMBEDDING_BASE_URL', key: 'SITMAP_EMBEDDING_API_KEY' },
  ocr: { url: 'SITMAP_OCR_BASE_URL', key: 'SITMAP_OCR_API_KEY' },
  translation: { url: 'SITMAP_TRANSLATION_BASE_URL', key: 'SITMAP_TRANSLATION_API_KEY' },
  datastore: { url: 'SITMAP_DATASTORE_URL', key: 'SITMAP_DATASTORE_API_KEY' },
} as const;

/** Static asset origins the owner server serves; published, never called here. */
export const ASSET_ENV = {
  map_tiles: 'SITMAP_MAP_TILES_URL',
  map_style: 'SITMAP_MAP_STYLE_URL',
  sprites: 'SITMAP_SPRITES_URL',
  fonts: 'SITMAP_FONTS_URL',
} as const;
