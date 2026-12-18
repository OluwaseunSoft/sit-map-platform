import type { AccessContext, AuditEntry } from '../domain.ts';
import { validationError } from '../http/errors.ts';
import { auditStore } from '../store/auditStore.ts';
import { requirePermission } from './access.ts';

/**
 * Audit trail context (WS-03/WS-12).
 *
 * The plan requires that configuration changes, approvals, denials and AI usage
 * be recorded with metadata and **never** with prompt or secret content. The
 * server writes entries at the enforcement point; this is the reader.
 *
 * Reading the full trail is an administrative act (`audit.read`): it spans
 * every principal, so it is not part of an ordinary reader's scope. The reader
 * never returns credential material, and an entry's summary is written to be
 * safe to display.
 */

export function listAuditEntries(
  access: AccessContext,
  query: Record<string, string | undefined>,
): AuditEntry[] {
  requirePermission(access, 'audit.read');

  const limitRaw = query.limit;
  let limit: number | undefined;
  if (limitRaw !== undefined) {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n < 1 || n > 500) {
      throw validationError([{ field: 'limit', message: 'Must be an integer between 1 and 500.' }]);
    }
    limit = n;
  }

  return auditStore.list({
    ...(query.action ? { action: query.action } : {}),
    ...(query.actor ? { actor: query.actor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
}