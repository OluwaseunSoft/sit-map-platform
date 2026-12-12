import type {
  PinnedSource,
  StageAttempt,
  StageId,
  StageOutput,
  WorkflowRun,
  WorkflowStage,
} from '../domain.ts';
import { STAGE_ORDER } from '../domain.ts';

/**
 * Controlled workflow store (WS-07).
 *
 * A run pins its source set at creation. Stages execute one at a time with saved
 * outputs and attempts. Freshness is *computed*, not stored: if a pinned source
 * has moved since the run was created, the run reports itself stale and stage
 * execution is refused until the run is re-created against current revisions.
 */

export interface CurrentRevisionLookup {
  (reportId: string): number | undefined;
}

let counter = 0;
function nextRunId(): string {
  counter += 1;
  return `run_${counter.toString(16).padStart(24, '0')}`;
}

function blankStages(): WorkflowStage[] {
  return STAGE_ORDER.map((stage_id, i) => ({
    stage_id,
    order: i + 1,
    status: 'pending' as const,
    attempts: [],
  }));
}

export class WorkflowStore {
  private readonly runs = new Map<string, WorkflowRun>();

  create(title: string, pinned: PinnedSource[]): WorkflowRun {
    const run: WorkflowRun = {
      id: nextRunId(),
      title,
      status: 'pending',
      stages: blankStages(),
      pinned_sources: pinned,
      stale: false,
      stale_reasons: [],
      created_at: new Date().toISOString(),
    };
    this.runs.set(run.id, run);
    return structuredClone(run);
  }

  get(id: string): WorkflowRun | undefined {
    const r = this.runs.get(id);
    return r ? structuredClone(r) : undefined;
  }

  list(): WorkflowRun[] {
    return [...this.runs.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((r) => structuredClone(r));
  }

  saveProductVersions(id: string, versions: NonNullable<WorkflowRun['product_versions']>): WorkflowRun {
    const run = this.runs.get(id)!;
    run.product_versions = structuredClone(versions);
    return structuredClone(run);
  }

  /** Compute staleness against current source revisions. */
  withStaleness(id: string, currentRevision: CurrentRevisionLookup): WorkflowRun | undefined {
    const run = this.runs.get(id);
    if (!run) return undefined;
    const reasons: string[] = [];
    for (const p of run.pinned_sources) {
      const current = currentRevision(p.report_id);
      if (current === undefined) {
        reasons.push(`Pinned source ${p.report_id} is no longer visible.`);
      } else if (current !== p.revision) {
        reasons.push(`Pinned source ${p.report_id} moved from revision ${p.revision} to ${current}.`);
      }
    }
    return { ...structuredClone(run), stale: reasons.length > 0, stale_reasons: reasons };
  }

  /**
   * Execute a stage. The caller is responsible for the ordering, staleness and
   * retryability checks; this mutation records the outcome and recomputes the
   * run status. `executor` produces the output or throws to signal failure.
   */
  executeStage(
    id: string,
    stageId: StageId,
    executor: () => { output: StageOutput; outcome: 'success' | 'temporary_failure' | 'permanent_failure'; error?: string },
  ): WorkflowRun | undefined {
    const run = this.runs.get(id);
    if (!run) return undefined;

    const stage = run.stages.find((s) => s.stage_id === stageId);
    if (!stage) return undefined;

    const attempt: StageAttempt = {
      attempt: stage.attempts.length + 1,
      outcome: 'success',
      at: new Date().toISOString(),
    };

    const result = executor();
    attempt.outcome = result.outcome;
    if (result.error) attempt.error = result.error;
    stage.attempts = [...stage.attempts, attempt];

    if (result.outcome === 'success') {
      stage.status = 'complete';
      stage.output = result.output;
      delete stage.last_error;
      delete stage.retryable;
    } else {
      stage.status = 'failed';
      stage.last_error = result.error ?? 'Stage failed.';
      stage.retryable = result.outcome === 'temporary_failure';
    }

    // Recompute run status from the stages.
    if (run.stages.some((s) => s.status === 'failed')) {
      run.status = 'failed';
    } else if (run.stages.every((s) => s.status === 'complete')) {
      run.status = 'complete';
      run.product_versions ??= [{
        version: 1,
        summary: run.stages.map((item) => item.output!.summary).join('\n\n'),
        created_at: new Date().toISOString(),
      }];
    } else if (run.stages.some((s) => s.status === 'complete')) {
      run.status = 'in_progress';
    } else {
      run.status = 'pending';
    }

    this.runs.set(id, run);
    return structuredClone(run);
  }
}

export const workflowStore = new WorkflowStore();
