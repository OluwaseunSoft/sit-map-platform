export interface ExternalConfig {
  /** Base URL with any trailing slashes removed. */
  url: string;
  apiKey?: string;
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

// Environment variable names, in one place so the capability report and each
// adapter can never drift apart.
export const SERVICE_ENV = {
  datastore: { url: 'SITMAP_DATASTORE_URL', key: 'SITMAP_DATASTORE_API_KEY' },
} as const;

/** Static asset origins the owner server serves; published, never called here. */
export const ASSET_ENV = {
  map_tiles: 'SITMAP_MAP_TILES_URL',
  map_style: 'SITMAP_MAP_STYLE_URL',
  sprites: 'SITMAP_SPRITES_URL',
  fonts: 'SITMAP_FONTS_URL',
} as const;
