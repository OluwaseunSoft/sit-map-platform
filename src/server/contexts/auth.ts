import type { AccessContext, PrincipalView, Session, User } from '../domain.ts';
import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { conflict, notConfigured, unauthenticated, validationError } from '../http/errors.ts';
import { accessStore } from '../store/accessStore.ts';
import { readResponseJson } from '../adapters/external.ts';

/**
 * Identity & Access (WS-03).
 *
 * In production this delegates to the owner's configured identity service
 * (ADR-02): the IdP authenticates, SitMap authorises. The authorisation half —
 * membership, permissions, clearance, layer scope — is resolved here from the
 * access store, so a change made through the administration API takes effect on
 * the principal's next call.
 *
 * The development credential check and self-service account registry remain
 * local and in-memory so the contract slice is self-contained. Production
 * deployments must delegate authentication to the configured identity provider.
 */

function toUser(p: { id: string; display_name: string; roles: string[] }): User {
  return { id: p.id, display_name: p.display_name, roles: p.roles };
}

const SESSION_TTL_MS = 8 * 3600_000;
const sessions = new Map<string, { principal_id: string; expires_at: number; mode: 'oidc' | 'development' }>();
setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expires_at <= now) sessions.delete(token);
  }
}, 60_000).unref();

interface OidcConfig {
  issuer: string;
  jwksUrl: string;
  audience: string;
  clientId: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
}

function identityMode(): 'development' | 'oidc' {
  return process.env.SITMAP_IDENTITY_MODE?.trim().toLowerCase() === 'oidc'
    || process.env.NODE_ENV?.trim().toLowerCase() === 'production'
    ? 'oidc'
    : 'development';
}

function isLoopback(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '::1'].includes(hostname);
}

function isSecureOrLocal(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname));
}

function oidcConfig(): OidcConfig | null {
  const issuer = process.env.SITMAP_OIDC_ISSUER?.trim().replace(/\/+$/, '');
  const audience = process.env.SITMAP_OIDC_AUDIENCE?.trim();
  const clientId = process.env.SITMAP_OIDC_CLIENT_ID?.trim();
  if (!issuer || !audience || !clientId) return null;

  let issuerUrl: URL;
  try {
    issuerUrl = new URL(issuer);
  } catch {
    return null;
  }
  const production = process.env.NODE_ENV?.trim().toLowerCase() === 'production';
  if (production ? issuerUrl.protocol !== 'https:' : !isSecureOrLocal(issuerUrl)) {
    return null;
  }

  const jwksUrl = process.env.SITMAP_OIDC_JWKS_URL?.trim()
    || `${issuer}/protocol/openid-connect/certs`;
  const authorizationEndpoint = process.env.SITMAP_OIDC_AUTHORIZATION_ENDPOINT?.trim()
    || `${issuer}/protocol/openid-connect/auth`;
  const tokenEndpoint = process.env.SITMAP_OIDC_TOKEN_ENDPOINT?.trim()
    || `${issuer}/protocol/openid-connect/token`;
  try {
    const jwks = new URL(jwksUrl);
    const authorization = new URL(authorizationEndpoint);
    const token = new URL(tokenEndpoint);
    if ([issuerUrl, jwks, authorization, token].some((url) => url.username || url.password || url.hash)) {
      return null;
    }
    const isPrivateKeycloakUrl = (url: URL) => url.protocol === 'http:' && url.hostname === 'keycloak';
    const secureOrPrivate = (url: URL) => url.protocol === 'https:'
      || (!production && url.protocol === 'http:' && isLoopback(url.hostname))
      || isPrivateKeycloakUrl(url);
    const authorizationSecure = production
      ? authorization.protocol === 'https:'
      : isSecureOrLocal(authorization);
    if (!secureOrPrivate(jwks) || !authorizationSecure || !secureOrPrivate(token)) {
      return null;
    }
  } catch {
    return null;
  }

  return {
    issuer,
    jwksUrl,
    audience,
    clientId,
    authorizationEndpoint,
    tokenEndpoint,
  };
}

export function validateIdentityConfiguration(): void {
  if (process.env.NODE_ENV?.trim().toLowerCase() !== 'production') return;

  const requestedMode = process.env.SITMAP_IDENTITY_MODE?.trim().toLowerCase();
  if (requestedMode && requestedMode !== 'oidc') {
    throw new Error('Production deployments must use SITMAP_IDENTITY_MODE=oidc.');
  }
  if (process.env.SITMAP_REQUIRE_HTTPS?.trim().toLowerCase() === 'false') {
    throw new Error('HTTPS cannot be disabled in production.');
  }
  if (!oidcConfig()) {
    throw new Error('Production requires a valid OIDC issuer, audience, and client configuration.');
  }
}

export function getOidcConfig(): {
  enabled: boolean;
  mode: 'development' | 'oidc';
  issuer: string | null;
  client_id: string | null;
  authorization_endpoint: string | null;
  token_endpoint: string | null;
} {
  const config = oidcConfig();
  return {
    enabled: identityMode() === 'oidc' && config !== null,
    mode: identityMode(),
    issuer: config?.issuer ?? null,
    client_id: config?.clientId ?? null,
    authorization_endpoint: config?.authorizationEndpoint ?? null,
    token_endpoint: config?.tokenEndpoint ?? null,
  };
}

export function getOidcJwksUrl(): string | null {
  return oidcConfig()?.jwksUrl ?? null;
}

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function verifyOidcToken(accessToken: string) {
  const config = oidcConfig();
  if (identityMode() !== 'oidc') throw unauthenticated('OIDC login is disabled in development mode.');
  if (!config) throw notConfigured('OIDC issuer, audience, and client configuration are incomplete.');

  let remote: ReturnType<typeof createRemoteJWKSet>;
  try {
    remote = jwks.get(config.jwksUrl) ?? createRemoteJWKSet(new URL(config.jwksUrl));
  } catch {
    throw notConfigured('OIDC JWKS URL is invalid.');
  }
  jwks.set(config.jwksUrl, remote);

  try {
    const verified = await jwtVerify(accessToken, remote, {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ['RS256'],
    });
    if (typeof verified.payload.exp !== 'number' || verified.payload.exp * 1000 <= Date.now()) {
      throw new Error('expiration');
    }
    return verified.payload;
  } catch (error) {
    if (error instanceof Error && error.message === 'expiration') {
      throw unauthenticated('OIDC access token is missing an expiry or has expired.');
    }
    throw unauthenticated('OIDC access token is invalid or expired.');
  }
}

function stringClaim(payload: Record<string, unknown>, names: string[]): string | undefined {
  for (const name of names) {
    const value = payload[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function oidcRoles(payload: Record<string, unknown>, clientId: string): string[] {
  const roles = new Set<string>();
  const resource = payload.resource_access;
  if (resource && typeof resource === 'object') {
    const client = (resource as Record<string, unknown>)[clientId];
    if (client && typeof client === 'object' && Array.isArray((client as { roles?: unknown }).roles)) {
      for (const role of (client as { roles: unknown[] }).roles) {
        if (typeof role === 'string') roles.add(role);
      }
    }
  }
  return [...roles];
}

export async function registerAccount(input: unknown): Promise<PrincipalView> {
  if (identityMode() === 'oidc') {
    throw conflict('Local account registration is disabled in OIDC mode.');
  }
  const body = (input && typeof input === 'object' ? input : {}) as {
    username?: unknown;
    display_name?: unknown;
    password?: unknown;
  };
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const displayName = typeof body.display_name === 'string' ? body.display_name.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const errors: Array<{ field: string; message: string }> = [];
  if (!/^[a-z][a-z0-9_]{2,31}$/i.test(username)) {
    errors.push({ field: 'username', message: 'Use 3-32 letters, numbers, or underscores; start with a letter.' });
  }
  if (displayName.length < 2 || displayName.length > 80) {
    errors.push({ field: 'display_name', message: 'Must be between 2 and 80 characters.' });
  }
  if (password.length < 10 || password.length > 128) {
    errors.push({ field: 'password', message: 'Must be between 10 and 128 characters.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const created = await accessStore.register({
    username: username.toLowerCase(),
    display_name: displayName,
    password,
  });
  if (!created) throw conflict('That username is already registered.');
  return created;
}

export async function createSession(input: unknown): Promise<Session> {
  if (identityMode() === 'oidc') {
    throw unauthenticated('Use OIDC access tokens in production mode.');
  }
  const body = (input && typeof input === 'object' ? input : {}) as { username?: unknown; password?: unknown };
  if (typeof body.username !== 'string' || !body.username || body.username.length > 256
    || typeof body.password !== 'string' || !body.password || body.password.length > 128) {
    throw validationError([
      { field: 'username', message: 'Required.' },
      { field: 'password', message: 'Required.' },
    ]);
  }
  const candidate = accessStore.find(body.username);
  // A disabled principal is indistinguishable from an invalid credential (no oracle).
  if (!candidate || !candidate.active || !(await accessStore.verifyPassword(candidate, body.password))) {
    throw unauthenticated('Invalid credentials.');
  }
  const principal = accessStore.get(candidate.id);
  if (!principal?.active) throw unauthenticated('Invalid credentials.');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const token = `tok_${randomBytes(32).toString('base64url')}`;
  sessions.set(token, { principal_id: principal.id, expires_at: expiresAt, mode: 'development' });
  return {
    token,
    expires_at: new Date(expiresAt).toISOString(),
    user: toUser(principal),
    access: principal.access,
  };
}

async function principalForOidcPayload(payload: Record<string, unknown>): { user: User; access: AccessContext } {
  const subject = typeof payload.sub === 'string' ? payload.sub : '';
  if (!subject) throw unauthenticated('OIDC access token has no subject.');

  const preferredUsername = stringClaim(payload, ['preferred_username', 'email']) ?? `oidc-${subject.slice(0, 12)}`;
  const displayName = stringClaim(payload, ['name', 'preferred_username', 'email']) ?? preferredUsername;
  const externalId = `${oidcConfig()?.issuer ?? ''}:${subject}`;
  const id = `oidc_${createHash('sha256').update(externalId).digest('hex').slice(0, 24)}`;
  const principal = accessStore.registerOidc({
    external_id: externalId,
    id,
    display_name: displayName,
    roles: oidcRoles(payload, oidcConfig()?.clientId ?? ''),
  });
  if (!principal.active) throw unauthenticated('Unknown or inactive OIDC identity.');
  return { user: toUser(principal), access: principal.access };
}

export async function exchangeOidcSession(input: unknown): Promise<Session> {
  if (identityMode() !== 'oidc') throw unauthenticated('OIDC login is disabled in development mode.');
  const body = (input && typeof input === 'object' ? input : {}) as {
    access_token?: unknown;
    code?: unknown;
    redirect_uri?: unknown;
    code_verifier?: unknown;
  };

  let accessToken = '';
  if (typeof body.access_token === 'string' && body.access_token.trim()) {
    accessToken = body.access_token.trim();
  } else if (
    typeof body.code === 'string'
    && body.code.trim()
    && typeof body.redirect_uri === 'string'
    && body.redirect_uri.trim()
    && typeof body.code_verifier === 'string'
    && body.code_verifier.trim()
  ) {
    const config = oidcConfig();
    if (!config) throw notConfigured('OIDC configuration is incomplete.');
    const response = await fetch(config.tokenEndpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: config.clientId,
        code: body.code.trim(),
        redirect_uri: body.redirect_uri.trim(),
        code_verifier: body.code_verifier.trim(),
      }),
    }).catch(() => {
      throw notConfigured('OIDC token endpoint is unavailable.');
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw unauthenticated('OIDC authorization code was rejected.');
    }
    let tokenBody: unknown;
    try {
      tokenBody = await readResponseJson(response, 1024 * 1024);
    } catch {
      throw unauthenticated('OIDC provider returned an invalid token response.');
    }
    if (!tokenBody || typeof tokenBody !== 'object'
      || !('access_token' in tokenBody)
      || typeof tokenBody.access_token !== 'string') {
      throw unauthenticated('OIDC provider did not return an access token.');
    }
    accessToken = tokenBody.access_token;
  } else {
    throw validationError([
      { field: 'access_token', message: 'Provide an access token, or an authorization code with PKCE values.' },
    ]);
  }

  const payload = await verifyOidcToken(accessToken);
  const principal = await principalForOidcPayload(payload);
  const oidcSubject = typeof payload.sub === 'string' ? payload.sub : '';
  const stored = accessStore.findByExternalId(`${oidcConfig()?.issuer ?? ''}:${oidcSubject}`);
  if (!stored) throw unauthenticated('OIDC identity could not be resolved.');

  const tokenExpiresAt = typeof payload.exp === 'number' ? payload.exp * 1000 : Date.now();
  const expiresAt = Math.min(Date.now() + SESSION_TTL_MS, tokenExpiresAt);
  const token = `tok_${randomBytes(32).toString('base64url')}`;
  sessions.set(token, { principal_id: stored.id, expires_at: expiresAt, mode: 'oidc' });
  return {
    token,
    expires_at: new Date(expiresAt).toISOString(),
    user: principal.user,
    access: principal.access,
  };
}

export function revokeSession(token: string | undefined): void {
  if (token) sessions.delete(token);
}

/** Resolve an opaque SitMap session or a raw OIDC bearer access token. */
export async function resolveToken(token: string | undefined): Promise<{ user: User; access: AccessContext }> {
  if (!token) throw unauthenticated();

  if (identityMode() === 'oidc' && token.startsWith('ey')) {
    const payload = await verifyOidcToken(token);
    return principalForOidcPayload(payload);
  }

  const session = sessions.get(token);
  if (!session || session.expires_at <= Date.now() || session.mode !== identityMode()) {
    sessions.delete(token);
    throw unauthenticated('Unknown or expired session.');
  }
  const principal = accessStore.get(session.principal_id);
  // A principal disabled or removed after the token was issued loses access.
  if (!principal || !principal.active) throw unauthenticated('Unknown session.');
  return { user: toUser(principal), access: principal.access };
}
