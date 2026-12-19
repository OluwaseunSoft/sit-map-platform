import { recordAudit } from '../logging.ts';
import type { AuditEntry, ProblemCode } from '../domain.ts';

/**
 * Audit trail.
 *
 * The plan (D4) requires that configuration changes, approvals and AI usage be
 * recorded with metadata but **never** prompt or secret content. This store is
 * the reader for that trail: entries carry a non-secret summary only, and the
 * caller decides what to display.
 *
 * In-memory placeholder pending the Gate G1 data-store decision; the owner-server
 * target persists this append-only.
 */

let counter = 0;

function nextId(): string {
  counter += 1;
  return `aud_${counter.toString(16).padStart(24, '0')}`;
}

export interface AuditInput {
  actor: string;
  action: string;
  target: string;
  summary: string;
  outcome?: 'success' | 'denied';
  code?: ProblemCode;
}

export class AuditStore {
  private readonly entries: AuditEntry[] = [];

  record(input: AuditInput, now = new Date().toISOString()): AuditEntry {
    const entry: AuditEntry = {
      id: nextId(),
      at: now,
      actor: input.actor,
      action: input.action,
      target: input.target,
      summary: input.summary,
      outcome: input.outcome ?? 'success',
      ...(input.code ? { code: input.code } : {}),
    };
    this.entries.push(entry);
    recordAudit(entry);
    return entry;
  }

  /**
   * Entries newest-first. `filter` narrows by action prefix and/or actor; the
   * caller's own scope is applied by the context, not here.
   */
  list(filter: { action?: string; actor?: string; limit?: number } = {}): AuditEntry[] {
    const all = this.entries.filter((e) => {
      if (filter.action && !e.action.startsWith(filter.action)) return false;
      if (filter.actor && e.actor !== filter.actor) return false;
      return true;
    });
    const ordered = [...all].reverse();
    return filter.limit !== undefined ? ordered.slice(0, filter.limit) : ordered;
  }

  count(): number {
    return this.entries.length;
  }
}

export const auditStore = new AuditStore();