import type { CollationRun } from '../domain.ts';

/**
 * Collation store (WS-07).
 *
 * A collation run is a computed snapshot of period counts and candidate
 * findings. It is stored rather than recomputed so a finding can be assessed
 * against the exact numbers a human was shown; the counts are not later
 * silently re-derived. This in-memory implementation is a placeholder pending
 * the Gate G1 data-store decision (ADR-08).
 */

let counter = 0;
function nextRunId(): string {
  counter += 1;
  return `col_${counter.toString(16).padStart(24, '0')}`;
}

export class CollationStore {
  private readonly runs = new Map<string, CollationRun>();

  create(run: Omit<CollationRun, 'id'>): CollationRun {
    const stored: CollationRun = { ...run, id: nextRunId() };
    this.runs.set(stored.id, stored);
    return structuredClone(stored);
  }

  get(id: string): CollationRun | undefined {
    const r = this.runs.get(id);
    return r ? structuredClone(r) : undefined;
  }

  list(): CollationRun[] {
    return [...this.runs.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((r) => structuredClone(r));
  }

  /** Record a human assessment of a candidate finding. */
  assessFinding(
    runId: string,
    findingId: string,
    by: string,
    note: string | undefined,
    at = new Date().toISOString(),
  ): CollationRun | undefined {
    const run = this.runs.get(runId);
    if (!run) return undefined;
    const finding = run.candidate_findings.find((f) => f.id === findingId);
    if (!finding) return undefined;
    finding.assessed = true;
    finding.assessed_by = by;
    finding.assessed_at = at;
    if (note !== undefined) finding.note = note;
    return structuredClone(run);
  }
}

export const collationStore = new CollationStore();