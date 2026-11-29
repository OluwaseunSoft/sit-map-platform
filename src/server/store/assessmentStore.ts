import type { Assessment, AssessmentUpsert, SourceLink } from '../domain.ts';

/**
 * Assessment store (WS-06).
 *
 * Holds one worksheet per report. The worksheet is versioned: each save bumps
 * the version, and an approval binds to a specific version. Staleness is not
 * stored as a flag the caller can set — it is *computed* by comparing each
 * pinned source revision against the current register, so a changed source
 * cannot be ignored.
 */

export interface CurrentRevisionLookup {
  /** Returns the current revision of a report, or undefined if it does not exist. */
  (reportId: string): number | undefined;
}

export class AssessmentStore {
  private readonly byReport = new Map<string, Assessment>();

  get(reportId: string): Assessment | undefined {
    const a = this.byReport.get(reportId);
    return a ? structuredClone(a) : undefined;
  }

  /**
   * Create or replace the worksheet. Replacing resets `approved` (a new version
   * is unapproved) and re-pins sources at their currently-referenced revisions.
   */
  upsert(reportId: string, input: AssessmentUpsert, now = new Date().toISOString()): Assessment {
    const existing = this.byReport.get(reportId);
    const version = (existing?.version ?? 0) + 1;
    const assessment: Assessment = {
      report_id: reportId,
      version,
      confidence: input.confidence,
      rationale: input.rationale,
      alternatives: input.alternatives,
      gaps: input.gaps,
      independence_basis: input.independence_basis,
      sources: input.sources ?? [],
      stale: false,
      stale_reasons: [],
      approved: false,
      created_at: now,
    };
    this.byReport.set(reportId, assessment);
    return structuredClone(assessment);
  }

  /**
   * Compute staleness for a worksheet given a lookup of current source
   * revisions. Returns the assessment with `stale` / `stale_reasons` filled in.
   * If a pinned source has advanced, or no longer exists, the worksheet is stale.
   */
  withStaleness(reportId: string, currentRevision: CurrentRevisionLookup): Assessment | undefined {
    const a = this.byReport.get(reportId);
    if (!a) return undefined;
    const reasons: string[] = [];
    for (const link of a.sources) {
      const current = currentRevision(link.report_id);
      if (current === undefined) {
        reasons.push(`Pinned source ${link.report_id} is no longer visible.`);
      } else if (current !== link.revision) {
        reasons.push(
          `Pinned source ${link.report_id} moved from revision ${link.revision} to ${current}.`,
        );
      }
    }
    const result: Assessment = { ...structuredClone(a), stale: reasons.length > 0, stale_reasons: reasons };
    return result;
  }

  markApproved(reportId: string, version: number, by: string, at = new Date().toISOString()): Assessment | undefined {
    const a = this.byReport.get(reportId);
    if (!a) return undefined;
    if (a.version !== version) return undefined; // refuse to bind the wrong version
    const updated: Assessment = { ...a, approved: true, approved_by: by, approved_at: at };
    this.byReport.set(reportId, updated);
    return structuredClone(updated);
  }
}

export const assessmentStore = new AssessmentStore();