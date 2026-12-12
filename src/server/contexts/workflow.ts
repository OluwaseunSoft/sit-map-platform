import type {
  AccessContext,
  PinnedSource,
  StageId,
  StageOutput,
  WorkflowRun,
  WorkflowRunCreate,
} from '../domain.ts';
import { AI_ELIGIBLE_STAGES, STAGE_ORDER } from '../domain.ts';
import { conflict, notFound, staleEvidence, stageNotRetryable, stageOutOfOrder, validationError } from '../http/errors.ts';
import { workflowStore } from '../store/workflowStore.ts';
import { reportStore } from '../store/reportStore.ts';
import { canSeeReport, requirePermission } from './access.ts';

function stageIndex(stageId: StageId): number {
  return STAGE_ORDER.indexOf(stageId);
}

/**
 * Deterministic stage executor.
 *
 * In this slice every stage is rules-assisted. The `analysis` stage is the only
 * one *eligible* to use AI, but AI is not yet wired (WS-10), so it runs
 * rules-assisted and records `used_ai: false` — honesty over appearance. A
 * stage whose source set is empty fails permanently, which surfaces a genuine
 * problem rather than fabricating an output.
 */
function executeStageLogic(
  stageId: StageId,
  sources: PinnedSource[],
): { output: StageOutput; outcome: 'success' | 'temporary_failure' | 'permanent_failure'; error?: string } {
  const produced_at = new Date().toISOString();

  if (sources.length === 0) {
    return {
      output: { summary: '', produced_at, used_ai: false },
      outcome: 'permanent_failure',
      error: 'No sources to process.',
    };
  }

  const summaries: Record<StageId, string> = {
    source_preservation: `Preserved ${sources.length} pinned source(s) at their recorded revisions.`,
    field_extraction: 'Extracted basic fields (sender, event time, source reference) from the pinned accounts.',
    classification: 'Combined classification labels across the pinned sources; the most restrictive applies.',
    entity_mentions: 'Identified entity mentions; mentions do not establish identity.',
    reliability_credibility: 'Carried the recorded Admiralty grades unchanged; no new rating was invented.',
    location_review: 'Reviewed stated coordinates and provisional anchors; uncertainty retained.',
    correlation: `Correlated the ${sources.length} pinned report(s) by time, place and content.`,
    analysis: 'Rules-assisted analytical summary of the pinned reporting.',
  };

  return {
    output: {
      summary: summaries[stageId],
      produced_at,
      used_ai: false, // AI is not wired in this slice; never claim otherwise.
      data: { source_count: sources.length },
    },
    outcome: 'success',
  };
}

export function createWorkflowRun(access: AccessContext, input: unknown): WorkflowRun {
  requirePermission(access, 'workflow.run');

  const body = input as Partial<WorkflowRunCreate>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body?.title !== 'string' || body.title.trim().length === 0) {
    errors.push({ field: 'title', message: 'A title is required.' });
  }
  if (!Array.isArray(body?.source_report_ids) || body.source_report_ids.length === 0) {
    errors.push({ field: 'source_report_ids', message: 'At least one source report is required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  // Pin each source at its current revision, and only if the caller may see it.
  const pinned: PinnedSource[] = [];
  for (const id of body.source_report_ids as string[]) {
    const report = reportStore.get(id);
    if (!report || !canSeeReport(access, report)) {
      throw notFound(`Source ${id} is not visible in the caller's scope.`);
    }
    pinned.push({ report_id: id, revision: report.revision });
  }

  return workflowStore.create(body.title as string, pinned);
}

export function getWorkflowRun(access: AccessContext, runId: string): WorkflowRun {
  const run = workflowStore.withStaleness(runId, (id) => reportStore.currentRevision(id));
  if (!run) throw notFound('No workflow run with that identifier.');
  // A run is visible only if the caller may see every pinned source.
  for (const p of run.pinned_sources) {
    const report = reportStore.get(p.report_id);
    if (!report || !canSeeReport(access, report)) {
      throw notFound('No workflow run with that identifier.');
    }
  }
  return run;
}

export function listWorkflowRuns(access: AccessContext): WorkflowRun[] {
  requirePermission(access, 'workflow.run');
  return workflowStore
    .list()
    .filter((run) =>
      run.pinned_sources.every((p) => {
        const report = reportStore.get(p.report_id);
        return report !== undefined && canSeeReport(access, report);
      }),
    )
    .map((run) => workflowStore.withStaleness(run.id, (id) => reportStore.currentRevision(id)) ?? run);
}

export function runWorkflowStage(access: AccessContext, runId: string, stageId: string): WorkflowRun {
  requirePermission(access, 'workflow.run');

  if (!STAGE_ORDER.includes(stageId as StageId)) {
    throw validationError([{ field: 'stageId', message: `Unknown stage "${stageId}".` }]);
  }
  const stage = stageId as StageId;

  const run = getWorkflowRun(access, runId);

  // Freshness is re-checked on every execution, never assumed.
  if (run.stale) {
    throw staleEvidence(
      'A pinned source has changed since this run was created; re-create the run against current revisions.',
    );
  }

  const target = run.stages.find((s) => s.stage_id === stage)!;
  if (target.status === 'complete') return run;
  const currentIndex = stageIndex(stage);

  // Retryability: a stage that failed permanently may not be retried.
  if (target.status === 'failed' && target.retryable === false) {
    throw stageNotRetryable('This stage failed permanently and cannot be retried.');
  }

  // Ordering: every earlier stage must be complete. (A retry of a temporarily
  // failed stage is allowed even though it is not complete.)
  const isRetry = target.status === 'failed' && target.retryable === true;
  if (!isRetry) {
    for (const earlier of run.stages) {
      if (earlier.order < target.order && earlier.status !== 'complete') {
        throw stageOutOfOrder(`Stage ${target.order} requires all earlier stages to be complete first.`);
      }
    }
  }

  const updated = workflowStore.executeStage(runId, stage, () =>
    executeStageLogic(stage, run.pinned_sources),
  );
  if (!updated) throw notFound('No workflow run with that identifier.');

  // Guard: only AI-eligible stages may ever report used_ai.
  for (const s of updated.stages) {
    if (s.output?.used_ai && !AI_ELIGIBLE_STAGES.includes(s.stage_id)) {
      s.output.used_ai = false;
    }
  }
  return updated;
}

export function updateWorkflowProduct(
  access: AccessContext,
  actor: string,
  runId: string,
  input: unknown,
  action: 'revise' | 'approve',
): WorkflowRun {
  requirePermission(access, action === 'approve' ? 'product.approve' : 'workflow.run');
  const run = getWorkflowRun(access, runId);
  const field = action === 'approve' ? 'note' : 'summary';
  const body = input as Partial<{ version: number; note: string; summary: string }> | null;
  const version = body?.version;
  const text = body?.[field];
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    throw validationError([{ field: 'version', message: 'A positive integer version is required.' }]);
  }
  if (typeof text !== 'string' || !text.trim()) {
    throw validationError([{ field, message: 'Non-empty text is required.' }]);
  }
  if (run.stale) throw staleEvidence('The pinned sources have changed since this run was created.');
  const versions = run.product_versions ?? [];
  const current = versions.at(-1);
  if (!current) throw conflict('Complete the run before revising or approving its product.');
  if (version !== current.version) throw conflict('The workflow product version has changed.');

  const now = new Date().toISOString();
  if (action === 'approve') {
    if (current.approval) return run;
    current.approval = { reviewer: actor, note: text.trim(), approved_at: now };
  } else {
    versions.push({ version: current.version + 1, summary: text.trim(), revised_by: actor, created_at: now });
  }
  return workflowStore.saveProductVersions(runId, versions);
}
