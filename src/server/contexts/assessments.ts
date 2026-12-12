import type {
  AccessContext,
  ApprovalRequest,
  Assessment,
  AssessmentUpsert,
} from '../domain.ts';
import { ApiError, notFound, precisionConflict, validationError } from '../http/errors.ts';
import { assessmentStore } from '../store/assessmentStore.ts';
import { reportStore } from '../store/reportStore.ts';
import { canSeeReport, requireClearance, requirePermission } from './access.ts';

const CONFIDENCE_LEVELS = ['low', 'medium', 'high'];
const RELATIONSHIPS = ['supporting', 'conflicting', 'dependent'];

function validateUpsert(input: unknown): AssessmentUpsert {
  const errors: Array<{ field: string; message: string }> = [];
  const body = input as Partial<AssessmentUpsert>;
  if (!body || typeof body !== 'object') {
    throw validationError([{ field: 'body', message: 'A JSON body is required.' }]);
  }
  if (!CONFIDENCE_LEVELS.includes(body.confidence as string)) {
    errors.push({ field: 'confidence', message: `Must be one of ${CONFIDENCE_LEVELS.join(', ')}.` });
  }
  if (typeof body.rationale !== 'string' || body.rationale.trim().length === 0) {
    errors.push({ field: 'rationale', message: 'The stated basis for confidence is required.' });
  }
  if (body.sources !== undefined) {
    if (!Array.isArray(body.sources)) {
      errors.push({ field: 'sources', message: 'Must be an array of source links.' });
    } else {
      body.sources.forEach((s, i) => {
        if (typeof s?.report_id !== 'string' || !/^rep_[0-9a-f]{24}$/.test(s.report_id)) {
          errors.push({ field: `sources[${i}].report_id`, message: 'Must be a report id.' });
        }
        if (typeof s?.revision !== 'number' || !Number.isInteger(s.revision) || s.revision < 1) {
          errors.push({ field: `sources[${i}].revision`, message: 'Must be a positive integer revision.' });
        }
        if (!RELATIONSHIPS.includes(s?.relationship as string)) {
          errors.push({ field: `sources[${i}].relationship`, message: `Must be one of ${RELATIONSHIPS.join(', ')}.` });
        }
      });
    }
  }
  if (errors.length > 0) throw validationError(errors);
  return body as AssessmentUpsert;
}

function visibleReportOr404(access: AccessContext, reportId: string) {
  const report = reportStore.get(reportId);
  if (!report || !canSeeReport(access, report)) {
    throw notFound('No report with that identifier is visible in the caller\'s scope.');
  }
  return report;
}

export function getAssessment(access: AccessContext, reportId: string): Assessment {
  visibleReportOr404(access, reportId);
  const a = assessmentStore.withStaleness(reportId, (id) => reportStore.currentRevision(id));
  if (!a) {
    throw notFound('No assessment has been saved for this report.');
  }
  return a;
}

export function putAssessment(access: AccessContext, reportId: string, input: unknown): Assessment {
  const report = visibleReportOr404(access, reportId);
  requirePermission(access, 'assessment.write');

  const body = validateUpsert(input);

  // Every pinned source must itself be visible to the caller; you cannot cite
  // evidence you are not cleared to see.
  for (const link of body.sources ?? []) {
    const src = reportStore.get(link.report_id);
    if (!src || !canSeeReport(access, src)) {
      throw notFound(`Pinned source ${link.report_id} is not visible in the caller's scope.`);
    }
    if (src.revision !== link.revision) {
      throw validationError([
        {
          field: 'sources',
          message: `Source ${link.report_id} is at revision ${src.revision}, not the pinned ${link.revision}.`,
        },
      ]);
    }
  }

  const saved = assessmentStore.upsert(reportId, body);
  // Re-read with staleness so the caller sees the computed state immediately.
  return assessmentStore.withStaleness(reportId, (id) => reportStore.currentRevision(id)) ?? saved;
}

export function approveReport(access: AccessContext, reportId: string, input: unknown) {
  const report = visibleReportOr404(access, reportId);
  requirePermission(access, 'report.approve');
  requireClearance(access, report.handling.classification);

  const body = input as Partial<ApprovalRequest>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body?.note !== 'string' || body.note.trim().length === 0) {
    errors.push({ field: 'note', message: 'An approval note is required.' });
  }
  if (body?.location_confirmed !== true) {
    errors.push({ field: 'location_confirmed', message: 'The reviewer must confirm the stored location and precision.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const assessment = assessmentStore.withStaleness(reportId, (id) => reportStore.currentRevision(id));
  if (!assessment) {
    throw notFound('An assessment must exist before the report can be approved.');
  }

  // Version binding: never approve against the wrong worksheet version.
  const requested = body.assessment_version;
  if (requested !== undefined && requested !== assessment.version) {
    throw new ApiError(
      409,
      'stale_evidence',
      'Stale evidence',
      `Assessment version ${requested} is not current (current is ${assessment.version}).`,
    );
  }

  // Staleness gate: a stale worksheet cannot be approved.
  if (assessment.stale) {
    throw new ApiError(
      409,
      'stale_evidence',
      'Stale evidence',
      'A pinned source has changed since the worksheet was saved; re-check and save the judgment again before approval.',
    );
  }

  // Location gate: publication requires a located anchor. An unplaced report
  // cannot be published; an approximate anchor may be, but stays approximate.
  if (report.location.kind === 'unplaced'
    || !Number.isFinite(report.location.latitude) || !Number.isFinite(report.location.longitude)) {
    throw precisionConflict(
      'Publication requires a located anchor with saved latitude and longitude.',
    );
  }

  assessmentStore.markApproved(reportId, assessment.version, `usr_${access.org_id}`);
  const published = reportStore.approve(reportId, assessment.version);
  if (!published) throw notFound('No report with that identifier is visible in the caller\'s scope.');
  return published;
}
