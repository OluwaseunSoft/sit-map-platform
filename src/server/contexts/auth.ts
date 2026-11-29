import type { AccessContext, Session, User } from '../domain.ts';
import { unauthenticated, validationError } from '../http/errors.ts';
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
 * The development credential check remains local so the contract slice is
 * self-contained; it must never be enabled for a production profile.
 */

function toUser(p: { id: string; display_name: string; roles: string[] }): User {
  return { id: p.id, display_name: p.display_name, roles: p.roles };
}

export function createSession(input: unknown): Session {
  const body = input as { username?: string; password?: string };
  if (!body || !body.username || !body.password) {
    throw validationError([
      { field: 'username', message: 'Required.' },
      { field: 'password', message: 'Required.' },
    ]);
  }
  const principal = accessStore.find(body.username);
  // A disabled principal is indistinguishable from an invalid credential (no oracle).
  if (!principal || !principal.active || principal.password !== body.password) {
    throw unauthenticated('Invalid credentials.');
  }
  return {
    token: `tok_${principal.id}_${Date.now().toString(36)}`,
    expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(),
    user: toUser(principal),
    access: principal.access,
  };
}

/** Resolve a bearer token to an access context. Tokens embed the principal id. */
export function resolveToken(token: string | undefined): { user: User; access: AccessContext } {
  if (!token) throw unauthenticated();
  const m = token.match(/^tok_(usr_[a-z_]+)_/);
  if (!m) throw unauthenticated('Malformed session token.');
  const principal = accessStore.get(m[1]);
  // A principal disabled or removed after the token was issued loses access.
  if (!principal || !principal.active) throw unauthenticated('Unknown session.');
  return { user: toUser(principal), access: principal.access };
}