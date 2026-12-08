import type {
  AccessContext,
  Rfi,
  RfiAnswerUpsert,
  RfiApproval,
  RfiCreate,
  Position,
  SourceLink,
} from '../domain.ts';
import { notFound, staleEvidence, validationError } from '../http/errors.ts';
import { rfiStore } from '../store/rfiStore.ts';
import { reportStore } from '../store/reportStore.ts';
import { canSeeReport, requirePermission } from './access.ts';

const RFI_PRIORITIES = ['routine', 'priority', 'urgent'];

function validateCreate(input: unknown): RfiCreate {
  const body = (input ?? {}) as Partial<RfiCreate>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.question !== 'string' || body.question.trim().length === 0) {
    errors.push({ field: 'question', message: 'A question is required.' });
  }
  if (body.coordinates !== undefined) {
    const coordinates = body.coordinates as Position | null;
    if (!coordinates || typeof coordinates !== 'object') {
      errors.push({ field: 'coordinates', message: 'Must contain a valid latitude and longitude pair.' });
    } else {
      if (typeof coordinates.latitude !== 'number' || !Number.isFinite(coordinates.latitude)
        || coordinates.latitude < -90 || coordinates.latitude > 90) {
        errors.push({ field: 'coordinates.latitude', message: 'Must be a finite number between -90 and 90.' });
      }
      if (typeof coordinates.longitude !== 'number' || !Number.isFinite(coordinates.longitude)
        || coordinates.longitude < -180 || coordinates.longitude > 180) {
        errors.push({ field: 'coordinates.longitude', message: 'Must be a finite number between -180 and 180.' });
      }
    }
  }
  if (body.priority !== undefined && !RFI_PRIORITIES.includes(body.priority as string)) {
    errors.push({ field: 'priority', message: `Must be one of ${RFI_PRIORITIES.join(', ')}.` });
  }
  if (body.due_date !== undefined && Number.isNaN(Date.parse(body.due_date))) {
    errors.push({ field: 'due_date', message: 'Must be an ISO-8601 date-time.' });
  }
  if (errors.length > 0) throw validationError(errors);
  return body as RfiCreate;
}

/** Only reports visible in the caller's scope may be cited. */
function validateSources(access: AccessContext, sources: SourceLink[] | undefined): SourceLink[] {
  const links = sources ?? [];
  for (const link of links) {
    const report = reportStore.get(link.report_id);
    if (!report || !canSeeReport(access, report)) {
      throw notFound(`Cited report ${link.report_id} is not visible in the caller's scope.`);
    }
    if (typeof link.revision !== 'number' || link.revision < 1) {
      throw validationError([{ field: 'sources[].revision', message: 'A pinned revision is required.' }]);
    }
  }
  return links;
}

function visibleOr404(access: AccessContext, id: string): Rfi {
  const rfi = rfiStore.withStaleness(id, (rid) => reportStore.currentRevision(rid));
  if (!rfi) throw notFound('No RFI with that identifier.');
  for (const link of rfi.answer?.sources ?? []) {
    const report = reportStore.get(link.report_id);
    if (!report || !canSeeReport(access, report)) {
      throw notFound('No RFI with that identifier.');
    }
  }
  return rfi;
}

export function createRfi(access: AccessContext, input: unknown): Rfi {
  requirePermission(access, 'rfi.create');
  const body = validateCreate(input);
  return rfiStore.create(body, `usr_${access.org_id}`);
}

export function getRfi(access: AccessContext, id: string): Rfi {
  requirePermission(access, 'rfi.read');
  return visibleOr404(access, id);
}

export function listRfis(access: AccessContext): Rfi[] {
  requirePermission(access, 'rfi.read');
  return rfiStore
    .list()
    .filter((rfi) => {
      for (const link of rfi.answer?.sources ?? []) {
        const report = reportStore.get(link.report_id);
        if (!report || !canSeeReport(access, report)) return false;
      }
      return true;
    })
    .map((rfi) => rfiStore.withStaleness(rfi.id, (rid) => reportStore.currentRevision(rid)) ?? rfi);
}

export function answerRfi(access: AccessContext, id: string, input: unknown): Rfi {
  requirePermission(access, 'rfi.answer');
  visibleOr404(access, id);

  const body = (input ?? {}) as Partial<RfiAnswerUpsert>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.response !== 'string' || body.response.trim().length === 0) {
    errors.push({ field: 'response', message: 'A response is required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const sources = validateSources(access, body.sources);
  const updated = rfiStore.answer(id, {
    response: body.response as string,
    ...(body.confidence ? { confidence: body.confidence } : {}),
    ...(body.gaps !== undefined ? { gaps: body.gaps } : {}),
    sources,
  });
  if (!updated) throw notFound('No RFI with that identifier.');
  return updated;
}

export function approveRfi(access: AccessContext, id: string, input: unknown): Rfi {
  requirePermission(access, 'rfi.approve');
  const rfi = visibleOr404(access, id);

  const body = (input ?? {}) as Partial<RfiApproval>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.version !== 'number' || !Number.isInteger(body.version) || body.version < 1) {
    errors.push({ field: 'version', message: 'The answer version to approve is required.' });
  }
  if (typeof body.note !== 'string' || body.note.trim().length === 0) {
    errors.push({ field: 'note', message: 'An approval note is required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  if (!rfi.answer) {
    throw validationError([{ field: 'answer', message: 'There is no answer to approve.' }]);
  }
  if (body.version !== rfi.answer.version) {
    throw staleEvidence(
      `Answer version ${body.version} is not current (current is ${rfi.answer.version}).`,
    );
  }
  if (rfi.answer.stale) {
    throw staleEvidence(
      'Cited evidence changed since this answer was saved; save the answer again before approval.',
    );
  }

  const approved = rfiStore.approve(id, rfi.answer.version, `usr_${access.org_id}`);
  if (!approved) throw notFound('No RFI with that identifier.');
  return approved;
}

export function exportRfi(access: AccessContext, id: string, format: string): { contentType: string; body: string } {
  requirePermission(access, 'rfi.read');
  const rfi = visibleOr404(access, id);

  if (format === 'json') {
    return { contentType: 'application/json', body: JSON.stringify(rfi, null, 2) };
  }
  if (format === 'markdown') {
    const lines: string[] = [];
    lines.push('# RFI Answer');
    lines.push('');
    lines.push(`- RFI ID: ${rfi.id}`);
    lines.push(`- Priority: ${rfi.priority}`);
    lines.push(`- Status: ${rfi.status}`);
    if (rfi.due_date) lines.push(`- Due: ${rfi.due_date}`);
    lines.push('');
    lines.push('## Question');
    lines.push('');
    lines.push(rfi.question);
    lines.push('');
    const a = rfi.answer;
    if (a) {
      lines.push(`## Answer (version ${a.version})`);
      lines.push('');
      lines.push(a.response);
      lines.push('');
      if (a.confidence) lines.push(`- Confidence: ${a.confidence}`);
      if (a.gaps) lines.push(`- Gaps: ${a.gaps}`);
      lines.push('');
      lines.push('## Cited evidence');
      lines.push('');
      if (a.sources.length === 0) lines.push('- none cited');
      for (const s of a.sources) {
        lines.push(`- ${s.report_id} @ revision ${s.revision} (${s.relationship})`);
      }
      if (a.stale) {
        lines.push('');
        lines.push('> This answer is stale: cited evidence changed. Save the answer again before approval.');
      }
      lines.push('');
      lines.push(`Approval: ${a.approved ? `approved by ${a.approved_by} at ${a.approved_at}` : 'not approved'}`);
    } else {
      lines.push('## Answer');
      lines.push('');
      lines.push('_No answer recorded yet._');
    }
    return { contentType: 'text/markdown', body: lines.join('\n') };
  }
  throw validationError([{ field: 'format', message: 'Must be one of markdown, json.' }]);
}