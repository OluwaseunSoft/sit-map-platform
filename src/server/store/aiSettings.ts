import { log } from '../logging.ts';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AI_MODEL_ROLES, CLASSIFICATION_RANK, type AiModelRole, type Classification } from '../domain.ts';
import { validationError, notConfigured } from '../http/errors.ts';

export const AI_ROLE_ENV = {
  FAST_MODEL: { url: 'SITMAP_AI_FAST_BASE_URL', key: 'SITMAP_AI_FAST_API_KEY', model: 'SITMAP_AI_FAST_MODEL' },
  REASONING_MODEL: { url: 'SITMAP_AI_REASONING_BASE_URL', key: 'SITMAP_AI_REASONING_API_KEY', model: 'SITMAP_AI_REASONING_MODEL' },
  VISION_MODEL: { url: 'SITMAP_AI_VISION_BASE_URL', key: 'SITMAP_AI_VISION_API_KEY', model: 'SITMAP_AI_VISION_MODEL' },
} as const;

interface Role {
  role: AiModelRole;
  provider: 'ollama' | 'openai' | 'custom';
  url: string;
  model: string;
  classifications: Classification[];
  apiKey?: string;
  useEnvKey?: boolean;
}
interface Settings { enabled: boolean; roles: Role[] }
let saved: Settings | undefined;
let directory: string | undefined;
let unavailable = false;

// Only the main server opts into persistence. Test apps never read live credentials.
function key(dir: string, create: boolean) {
  const path = join(dir, 'gateway.key');
  if (create && !existsSync(path)) writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
  return readFileSync(path);
}

export function loadAiSettings(dir: string) {
  directory = resolve(dir);
  saved = undefined;
  unavailable = false;
  const path = join(directory, 'gateway.enc');
  try {
    const bytes = readFileSync(path);
    const cipher = createDecipheriv('aes-256-gcm', key(dir, false), bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    saved = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && (error as NodeJS.ErrnoException).path === path) return;
    unavailable = true;
    log.error({ event: 'ai.settings.unavailable' }, 'AI settings unavailable. Restore the gateway encryption key and settings file.');
  }
}

function persist(next: Settings) {
  if (directory) {
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key(directory, true), iv);
      const data = Buffer.concat([cipher.update(JSON.stringify(next)), cipher.final()]);
      const path = join(directory, 'gateway.enc');
      const tmp = path + '.' + randomBytes(8).toString('hex');
      writeFileSync(tmp, Buffer.concat([iv, cipher.getAuthTag(), data]), { flag: 'wx', mode: 0o600 });
      renameSync(tmp, path);
    } catch {
      throw notConfigured('Could not securely save AI settings.');
    }
  }
  saved = next;
}

const openai = 'https://api.openai.com/v1';
const loopback = ['localhost', '127.0.0.1', '[::1]'];
export function isLocal(url: string) {
  try { return loopback.includes(new URL(url).hostname); } catch { return false; }
}

function environment(role: AiModelRole): Role {
  const env = AI_ROLE_ENV[role];
  let url = process.env[env.url]?.trim().replace(/\/+$/, '') || '';
  // Credentials must come from the key field, never from the displayed URL.
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password || parsed.search || parsed.hash ||
          !['http:', 'https:'].includes(parsed.protocol)) url = '';
    } catch { url = ''; }
  }
  return {
    role, url, model: process.env[env.model]?.trim() || '',
    provider: url === openai ? 'openai' : url === 'http://127.0.0.1:11434/v1' ? 'ollama' : 'custom',
    apiKey: process.env[env.key]?.trim(), useEnvKey: true, classifications: ['INTERNAL'],
  };
}

export function aiEnabled() {
  return !unavailable && (saved?.enabled ?? AI_MODEL_ROLES.some(role => {
    const config = environment(role);
    return !!(config.url && config.model);
  }));
}

export function roleSettings(role: AiModelRole): Role {
  const config = saved?.roles.find(r => r.role === role);
  const env = environment(role);
  if (!config) return env;
  // Re-check server approval after restarts, even for previously saved destinations.
  if (config.url) {
    try { checkUrl(config.url, config.provider, role); }
    catch { return { ...config, url: '', model: '', apiKey: undefined, classifications: [] }; }
  }
  return config.useEnvKey ? { ...config, apiKey: env.url === config.url ? env.apiKey : undefined } : config;
}

export function publicSettings() {
  if (unavailable) throw notConfigured('The encrypted gateway settings could not be loaded.');
  return { enabled: aiEnabled(), roles: AI_MODEL_ROLES.map(role => {
    const { apiKey, url, model, provider, classifications } = roleSettings(role);
    return { role, url, model, provider, classifications, hasKey: !!apiKey };
  }) };
}

function invalid(field: string, message: string): never {
  throw validationError([{ field, message }]);
}

function checkUrl(url: string, provider: Role['provider'], role: AiModelRole) {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return invalid('url', 'Enter a valid provider base URL.'); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      !['http:', 'https:'].includes(parsed.protocol) || /[?#\\\s]/.test(url)) {
    invalid('url', 'Use a plain HTTP(S) base URL without credentials or query parameters.');
  }
  if (provider === 'openai' && url !== openai) invalid('url', 'Use the OpenAI API base URL.');
  if (!isLocal(url)) {
    const allowed = (process.env.SITMAP_AI_ALLOWED_URLS || '').split(',').map(s => s.trim().replace(/\/+$/, ''));
    if (parsed.protocol !== 'https:' || ![openai, environment(role).url, ...allowed].includes(url)) {
      invalid('url', 'Remote destinations require HTTPS and server approval in SITMAP_AI_ALLOWED_URLS.');
    }
  }
}

function parseRole(input: unknown): Role {
  const value = input as Role;
  if (!value || !AI_MODEL_ROLES.includes(value.role)) invalid('role', 'Choose a model role.');
  const { role, provider, classifications, apiKey } = value;
  if (!['openai', 'ollama', 'custom'].includes(provider)) invalid('provider', 'Choose a provider.');
  if (typeof value.url !== 'string' || typeof value.model !== 'string') invalid('model', 'Provide a URL and model.');
  const url = value.url.trim().replace(/\/+$/, '');
  const model = value.model.trim();
  if (url.length > 1024 || model.length > 200 || /[\x00-\x1f]/.test(model)) invalid('model', 'Invalid URL or model.');
  if (url) checkUrl(url, provider, role);
  if (!!url !== !!model) invalid('model', 'Set both the URL and model or clear both.');
  if (!Array.isArray(classifications) || new Set(classifications).size !== classifications.length ||
      classifications.some(c => typeof c !== 'string' || !Object.hasOwn(CLASSIFICATION_RANK, c))) {
    invalid('classifications', 'Choose valid classifications.');
  }
  if (url && !isLocal(url) && classifications.includes('RESTRICTED')) {
    invalid('classifications', 'Restricted material cannot use a remote provider.');
  }
  if (apiKey !== undefined && (typeof apiKey !== 'string' || !/^[!-~]{0,4096}$/.test(apiKey))) {
    invalid('apiKey', 'Invalid API key.');
  }
  const before = roleSettings(role);
  const retain = apiKey === undefined && url && before.url === url && before.provider === provider;
  const result: Role = { role, provider, url, model, classifications };
  if (retain && before.useEnvKey) result.useEnvKey = true;
  else if (url) result.apiKey = retain ? before.apiKey : apiKey;
  if (url && provider === 'openai' && !(retain ? before.apiKey : apiKey)) invalid('apiKey', 'OpenAI requires an API key.');
  return result;
}

export function saveAiSettings(input: unknown) {
  publicSettings();
  const body = input as Settings;
  if (typeof body?.enabled !== 'boolean' || !Array.isArray(body.roles) || body.roles.length > 3) {
    invalid('roles', 'Provide the enabled switch and up to three roles.');
  }
  const updates = body.roles.map(parseRole);
  const ids = new Set(updates.map(r => r.role));
  if (ids.size !== updates.length) invalid('roles', 'Duplicate role.');
  const roles = [...(saved?.roles || []).filter(r => !ids.has(r.role)), ...updates];
  if (body.enabled && !AI_MODEL_ROLES.some(role => {
    const r = updates.find(item => item.role === role) ?? roleSettings(role);
    return r.url && r.model && r.classifications.length;
  })) invalid('roles', 'Configure a model and allow at least one classification before enabling AI.');
  persist({ enabled: body.enabled, roles });
  return publicSettings();
}

export function testRole(input: unknown) {
  publicSettings();
  const config = parseRole(input);
  if (!config.url) invalid('url', 'Configure a provider and model before testing.');
  return config.useEnvKey ? { ...config, apiKey: environment(config.role).apiKey } : config;
}
