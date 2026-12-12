import type { Report, ReportRevision } from '../domain.ts';

/**
 * Report register store.
 *
 * Clean-start (decision D-02): begins empty; no baseline data is migrated.
 * The store models immutability — a report's provenance/handling are written
 * once, and later changes append a revision rather than overwriting. The
 * production backing store is chosen at Gate G1 (ADR-08); this in-memory
 * implementation exists so the contract can be proven before that decision,
 * and deliberately introduces no ORM dependency (risk R-02).
 */

let counter = 0;
function nextId(): string {
  counter += 1;
  // 24 hex chars, matching the contract's ^rep_[0-9a-f]{24}$ pattern.
  const hex = counter.toString(16).padStart(24, '0');
  return `rep_${hex}`;
}

export interface RegisterQuery {
  status?: string;
  layer?: string;
  criticality?: string;
  anchor_kind?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}

function encodeCursor(offset: number): string {
  return Buffer.from(`o:${offset}`).toString('base64url');
}
function decodeCursor(cursor: string): number {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const n = Number(raw.replace(/^o:/, ''));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export class ReportStore {
  private readonly reports = new Map<string, Report>();

  create(input: Omit<Report, 'id' | 'revision' | 'created_at' | 'revisions'> & {
    created_by: string;
  }): Report {
    const id = nextId();
    const now = new Date().toISOString();
    const revision: ReportRevision = {
      revision: 1,
      created_at: now,
      created_by: input.created_by,
    };
    const report: Report = {
      id,
      revision: 1,
      status: 'pending',
      provenance: input.provenance,
      handling: input.handling,
      location: input.location,
      created_at: now,
      revisions: [revision],
    };
    this.reports.set(id, report);
    return structuredClone(report);
  }

  get(id: string): Report | undefined {
    const r = this.reports.get(id);
    return r ? structuredClone(r) : undefined;
  }

  /**
   * Apply a revision. Provenance is immutable, so revisions here may only
   * change the location anchor (the one field the contract allows to evolve
   * without overwriting the original account).
   */
  amendLocation(id: string, location: Report['location'], by: string, reason: string): Report | undefined {
    const existing = this.reports.get(id);
    if (!existing) return undefined;
    const nextRevision = existing.revision + 1;
    const updated: Report = {
      ...existing,
      revision: nextRevision,
      location,
      revisions: [
        { revision: nextRevision, created_at: new Date().toISOString(), created_by: by, reason },
        ...existing.revisions,
      ],
    };
    if (existing.status === 'published') {
      updated.status = 'in_review';
      delete updated.assessment_version;
    }
    this.reports.set(id, updated);
    return structuredClone(updated);
  }

  findDuplicate(sender: string, eventTime: string | undefined, originalText: string): Report | undefined {
    for (const r of this.reports.values()) {
      if (
        r.provenance.sender === sender &&
        r.provenance.event_time === eventTime &&
        r.provenance.original_text === originalText
      ) {
        return structuredClone(r);
      }
    }
    return undefined;
  }

  list(query: RegisterQuery): { items: Report[]; next_cursor: string | null } {
    let all = [...this.reports.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

    if (query.status) all = all.filter((r) => r.status === query.status);
    if (query.layer) all = all.filter((r) => r.handling.layer === query.layer);
    if (query.criticality) all = all.filter((r) => r.handling.criticality === query.criticality);
    if (query.anchor_kind) all = all.filter((r) => r.location.kind === query.anchor_kind);
    if (query.q) {
      const needle = query.q.toLowerCase();
      all = all.filter((r) => r.provenance.original_text.toLowerCase().includes(needle));
    }

    const offset = query.cursor ? decodeCursor(query.cursor) : 0;
    const limit = query.limit ?? 50;
    const page = all.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const next_cursor = nextOffset < all.length ? encodeCursor(nextOffset) : null;

    return { items: page.map((r) => structuredClone(r)), next_cursor };
  }

  /** Test/diagnostics helper. */
  size(): number {
    return this.reports.size;
  }

  /** Current revision of a report, or undefined if it is not in the register. */
  currentRevision(id: string): number | undefined {
    return this.reports.get(id)?.revision;
  }

  /** Publish a report to the main map, bound to an assessment version.
   * Approval is a status change, not a content revision: the immutable revision
   * chain is left intact and the decision is recorded on the assessment. */
  approve(id: string, assessmentVersion: number): Report | undefined {
    const existing = this.reports.get(id);
    if (!existing) return undefined;
    const updated: Report = {
      ...existing,
      status: 'published',
      assessment_version: assessmentVersion,
    };
    this.reports.set(id, updated);
    return structuredClone(updated);
  }
}

export const reportStore = new ReportStore();
