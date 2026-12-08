import type { Rfi, RfiAnswer, RfiAnswerUpsert, RfiCreate, RfiPriority } from '../domain.ts';

/**
 * RFI store (WS-08).
 *
 * An RFI is a question with an evidence-linked answer. The answer is versioned;
 * each save bumps the version and clears approval. Staleness is computed by
 * comparing each cited report's pinned revision against the register, never set
 * by the caller. In-memory placeholder pending the Gate G1 data-store decision.
 */

let counter = 0;
function nextRfiId(): string {
  counter += 1;
  return `rfi_${counter.toString(16).padStart(24, '0')}`;
}

export interface CurrentRevisionLookup {
  (reportId: string): number | undefined;
}

export class RfiStore {
  private readonly rfis = new Map<string, Rfi>();

  create(input: RfiCreate, createdBy: string, now = new Date().toISOString()): Rfi {
    const rfi: Rfi = {
      id: nextRfiId(),
      question: input.question,
      ...(input.coordinates ? { coordinates: input.coordinates } : {}),
      priority: (input.priority ?? 'routine') as RfiPriority,
      status: 'open',
      ...(input.due_date ? { due_date: input.due_date } : {}),
      ...(input.requested_for ? { requested_for: input.requested_for } : {}),
      created_by: createdBy,
      created_at: now,
    };
    this.rfis.set(rfi.id, rfi);
    return structuredClone(rfi);
  }

  get(id: string): Rfi | undefined {
    const r = this.rfis.get(id);
    return r ? structuredClone(r) : undefined;
  }

  list(): Rfi[] {
    return [...this.rfis.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((r) => structuredClone(r));
  }

  /** Save a draft answer. Each save increments the version and clears approval. */
  answer(id: string, input: RfiAnswerUpsert, now = new Date().toISOString()): Rfi | undefined {
    const rfi = this.rfis.get(id);
    if (!rfi) return undefined;
    const version = (rfi.answer?.version ?? 0) + 1;
    const answer: RfiAnswer = {
      version,
      response: input.response,
      ...(input.confidence ? { confidence: input.confidence } : {}),
      ...(input.gaps !== undefined ? { gaps: input.gaps } : {}),
      sources: input.sources ?? [],
      stale: false,
      stale_reasons: [],
      approved: false,
      created_at: now,
    };
    const updated: Rfi = {
      ...rfi,
      status: rfi.status === 'approved' ? 'answered' : 'answered',
      answer,
    };
    this.rfis.set(id, updated);
    return structuredClone(updated);
  }

  /** Compute staleness of an answer against current source revisions. */
  withStaleness(id: string, currentRevision: CurrentRevisionLookup): Rfi | undefined {
    const rfi = this.rfis.get(id);
    if (!rfi) return undefined;
    if (!rfi.answer) return structuredClone(rfi);
    const reasons: string[] = [];
    for (const link of rfi.answer.sources) {
      const current = currentRevision(link.report_id);
      if (current === undefined) {
        reasons.push(`Cited report ${link.report_id} is no longer visible.`);
      } else if (current !== link.revision) {
        reasons.push(`Cited report ${link.report_id} moved from revision ${link.revision} to ${current}.`);
      }
    }
    return {
      ...structuredClone(rfi),
      answer: { ...rfi.answer, stale: reasons.length > 0, stale_reasons: reasons },
    };
  }

  approve(id: string, version: number, by: string, at = new Date().toISOString()): Rfi | undefined {
    const rfi = this.rfis.get(id);
    if (!rfi || !rfi.answer) return undefined;
    if (rfi.answer.version !== version) return undefined; // refuse to bind the wrong version
    const updated: Rfi = {
      ...rfi,
      status: 'approved',
      answer: { ...rfi.answer, approved: true, approved_by: by, approved_at: at },
    };
    this.rfis.set(id, updated);
    return structuredClone(updated);
  }
}

export const rfiStore = new RfiStore();