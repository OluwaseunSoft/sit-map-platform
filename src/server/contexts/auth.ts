import type { AccessContext, PrincipalView, Session, User } from '../domain.ts';
import { randomBytes } from 'node:crypto';
import { conflict, unauthenticated, validationError } from '../http/errors.ts';
import { accessStore } from '../store/accessStore.ts';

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
const sessions = new Map<string, { principal_id: string; expires_at: number }>();

export function registerAccount(input: unknown): PrincipalView {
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

  const created = accessStore.register({
    username: username.toLowerCase(),
    display_name: displayName,
    password,
  });
  if (!created) throw conflict('That username is already registered.');
  return created;
}

export function createSession(input: unknown): Session {
  const body = (input && typeof input === 'object' ? input : {}) as { username?: unknown; password?: unknown };
  if (typeof body.username !== 'string' || !body.username || typeof body.password !== 'string' || !body.password) {
    throw validationError([
      { field: 'username', message: 'Required.' },
      { field: 'password', message: 'Required.' },
    ]);
  }
  const principal = accessStore.find(body.username);
  // A disabled principal is indistinguishable from an invalid credential (no oracle).
  if (!principal || !principal.active || !accessStore.verifyPassword(principal, body.password)) {
    throw unauthenticated('Invalid credentials.');
  }
  const expiresAt = Date.now() + SESSION_TTL_MS;
  for (const [token, session] of sessions) {
    if (session.expires_at <= Date.now()) sessions.delete(token);
  }
  const token = `tok_${randomBytes(32).toString('base64url')}`;
  sessions.set(token, { principal_id: principal.id, expires_at: expiresAt });
  return {
    token,
    expires_at: new Date(expiresAt).toISOString(),
    user: toUser(principal),
    access: principal.access,
  };
}

/** Resolve a bearer token against the in-memory session registry and access store. */
export function resolveToken(token: string | undefined): { user: User; access: AccessContext } {
  if (!token) throw unauthenticated();
  const session = sessions.get(token);
  if (!session || session.expires_at <= Date.now()) {
    sessions.delete(token);
    throw unauthenticated('Unknown or expired session.');
  }
  const principal = accessStore.get(session.principal_id);
  // A principal disabled or removed after the token was issued loses access.
  if (!principal || !principal.active) throw unauthenticated('Unknown session.');
  return { user: toUser(principal), access: principal.access };
}