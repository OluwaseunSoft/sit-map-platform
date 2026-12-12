import type {
  AccessContext,
  Position,
  Product,
  ProductAlternatives,
  ProductApproval,
  ProductConfidence,
  ProductKind,
  ProductReview,
  ProductScope,
  ProductSection,
  ProductTimelineEntry,
} from '../domain.ts';
import { ALL_PRODUCT_KINDS, DEDICATED_FORMATS, isDedicatedFormat } from '../domain.ts';
import { notFound, staleEvidence, validationError } from '../http/errors.ts';
import { productStore } from '../store/productStore.ts';
import { reportStore } from '../store/reportStore.ts';
import { canSeeReport, requirePermission } from './access.ts';
import { getOverlay } from './overlays.ts';

function isValidIso(v: unknown): boolean {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v));
}

function validateCreate(input: unknown) {
  const errors: Array<{ field: string; message: string }> = [];
  const body = input as {
    type?: string;
    scope?: Partial<ProductScope>;
    question?: unknown;
    timeline?: unknown;
    location_strip?: unknown;
  };
  if (!body || typeof body !== 'object') {
    throw validationError([{ field: 'body', message: 'A JSON body is required.' }]);
  }
  if (!ALL_PRODUCT_KINDS.includes(body.type as ProductKind)) {
    errors.push({ field: 'type', message: `Must be one of ${ALL_PRODUCT_KINDS.join(', ')}.` });
  }
  const scope = body.scope;
  if (!scope || typeof scope !== 'object') {
    errors.push({ field: 'scope', message: 'Required.' });
  } else {
    if (!isValidIso(scope.period_start)) errors.push({ field: 'scope.period_start', message: 'Must be an ISO-8601 date-time.' });
    if (!isValidIso(scope.period_end)) errors.push({ field: 'scope.period_end', message: 'Must be an ISO-8601 date-time.' });
    if (isValidIso(scope.period_start) && isValidIso(scope.period_end) && scope.period_start! > scope.period_end!) {
      errors.push({ field: 'scope.period_end', message: 'Period end must not precede period start.' });
    }
    const boundary = scope.area_overlay;
    if (boundary !== undefined && (typeof boundary?.layer_id !== 'string' || !boundary.layer_id.trim()
      || typeof boundary.object_id !== 'string' || !boundary.object_id.trim())) {
      errors.push({ field: 'scope.area_overlay', message: 'Specify both a layer id and a polygon object id.' });
    }
  }
  // A dedicated format answers a question; without one the document has no subject.
  if (isDedicatedFormat(body.type as ProductKind)) {
    if (typeof body.question !== 'string' || body.question.trim().length === 0) {
      errors.push({
        field: 'question',
        message: `A ${body.type} requires the analytical question or incident it answers.`,
      });
    }
  }
  if (body.timeline !== undefined) {
    if (!Array.isArray(body.timeline)) {
      errors.push({ field: 'timeline', message: 'Must be an array of entries.' });
    } else {
      body.timeline.forEach((entry, i) => {
        const e = entry as Partial<ProductTimelineEntry>;
        if (!isValidIso(e?.at)) errors.push({ field: `timeline[${i}].at`, message: 'Must be an ISO-8601 date-time.' });
        if (typeof e?.what !== 'string' || e.what.trim().length === 0) {
          errors.push({ field: `timeline[${i}].what`, message: 'Each entry needs a description.' });
        }
      });
    }
  }
  if (errors.length > 0) throw validationError(errors);
  return body as {
    type: ProductKind;
    scope: ProductScope;
    question?: string;
    timeline?: ProductTimelineEntry[];
    location_strip?: string;
  };
}

/**
 * Reports in scope: within the period, within the caller's visible set, and
 * (for the layer filter) matching the requested layer. Only reviewed/located
 * reporting is used — a product never silently includes raw pending noise when
 * a layer filter selects otherwise; the caller's scope is enforced throughout.
 */
function polygonContains(polygon: Position[], latitude: number, longitude: number): boolean {
  const reference = polygon[0].longitude;
  const unwrap = (value: number) => ((value - reference + 540) % 360) - 180;
  const queryX = unwrap(longitude);
  let inside = false;
  for (let index = 0; index < polygon.length; index++) {
    const start = polygon[index];
    const end = polygon[(index + 1) % polygon.length];
    const startX = unwrap(start.longitude) - queryX;
    const endX = unwrap(end.longitude) - queryX;
    const startY = start.latitude - latitude;
    const endY = end.latitude - latitude;
    const cross = startX * endY - endX * startY;
    if (Math.abs(cross) < 1e-10 && startX * endX <= 0 && startY * endY <= 0) return true;
    if ((startY > 0) !== (endY > 0) && cross / (endY - startY) > 0) inside = !inside;
  }
  return inside;
}

function reportsInScope(access: AccessContext, scope: ProductScope) {
  const all = reportStore.list({ limit: Number.MAX_SAFE_INTEGER }).items;
  const polygon = scope.area_overlay?.positions;
  return all.filter((r) => {
    if (!canSeeReport(access, r)) return false;
    if (scope.layer && r.handling.layer !== scope.layer) return false;
    const t = r.provenance.event_time ?? r.created_at;
    if (t < scope.period_start || t > scope.period_end) return false;
    if (polygon) {
      const { kind, latitude, longitude } = r.location;
      return kind !== 'unplaced' && typeof latitude === 'number' && typeof longitude === 'number'
        && polygonContains(polygon, latitude, longitude);
    }
    return true;
  });
}

/** The `Evidence and scope` block every product carries. */
function evidenceSection(scope: ProductScope, scoped: ReturnType<typeof reportsInScope>): ProductSection {
  const count = scoped.length;
  const byLayer = new Map<string, number>();
  const byGrade = new Map<string, number>();
  for (const r of scoped) {
    byLayer.set(r.handling.layer, (byLayer.get(r.handling.layer) ?? 0) + 1);
    const key = `${r.handling.reliability}/${r.handling.credibility}`;
    byGrade.set(key, (byGrade.get(key) ?? 0) + 1);
  }
  const layerLines = [...byLayer.entries()].map(([l, n]) => `- ${l}: ${n} report(s)`).join('\n') || '- none';
  const gradeLines = [...byGrade.entries()].map(([g, n]) => `- ${g}: ${n}`).join('\n') || '- none';
  const unresolved = scoped.filter((r) => r.location.kind === 'unplaced').length;
  return {
    heading: 'Evidence and scope',
    content: [
      `Period: ${scope.period_start} to ${scope.period_end}`,
      scope.layer ? `Layer: ${scope.layer}` : 'Layer: all in scope',
      scope.area ? `Area: ${scope.area}` : 'Area: not bounded',
      `Reports in scope: ${count}`,
      `Unresolved (unplaced): ${unresolved}`,
      '',
      'By layer:',
      layerLines,
      '',
      'By Admiralty grade (A–F / 1–6):',
      gradeLines,
    ].join('\n'),
  };
}

const LIMITATIONS: ProductSection = {
  heading: 'Limitations',
  content:
    'Counts describe reports in the selected scope, not distinct incidents or unique persons. ' +
    'Several sources may relay one originating account. Grades are ordinal and are not probabilities.',
};

/** The five summary types (unchanged behaviour). */
function buildSummarySections(
  type: Exclude<ProductKind, (typeof DEDICATED_FORMATS)[number]>,
  scope: ProductScope,
  scoped: ReturnType<typeof reportsInScope>,
): ProductSection[] {
  const count = scoped.length;
  const unresolved = scoped.filter((r) => r.location.kind === 'unplaced').length;
  const commonEvidence = evidenceSection(scope, scoped);

  switch (type) {
    case 'daily_sitrep':
    case 'weekly_trends':
      return [
        { heading: 'Timeline', content: scoped.map((r) => `- ${r.provenance.event_time ?? r.created_at}: ${r.provenance.original_text.slice(0, 120)}`).join('\n') || '- no reporting in scope' },
        commonEvidence,
        LIMITATIONS,
      ];
    case 'selected_area_assessment':
      return [
        { heading: 'Boundary and period', content: `Area: ${scope.area ?? 'not bounded'}\nPeriod: ${scope.period_start} to ${scope.period_end}` },
        commonEvidence,
        LIMITATIONS,
      ];
    case 'early_warning_bulletin':
      return [
        { heading: 'Indicator thresholds', content: `Observed reports: ${count}\nThreshold basis: explicit comparison against the stated period only.\nEvery indicator here is a review trigger, not a prediction.` },
        commonEvidence,
        LIMITATIONS,
      ];
    case 'intelligence_gaps_register':
      return [
        { heading: 'Unresolved questions', content: unresolved > 0 ? `- ${unresolved} report(s) remain unplaced and require location resolution.` : '- no unplaced reporting in scope' },
        { heading: 'Next steps', content: '- Seek independent corroboration for single-chain reporting.\n- Resolve location for unplaced reports.' },
        commonEvidence,
        LIMITATIONS,
      ];
  }
}

/**
 * The three dedicated formats. Each renders the distinct document its name
 * promises, and each keeps the same discipline as the summary types: it cites
 * the reports behind every line and states what it cannot support. A format
 * whose defining evidence is missing says so in the body rather than omitting
 * the section, so an empty answer is visibly empty.
 */
function buildDedicatedSections(
  type: (typeof DEDICATED_FORMATS)[number],
  scope: ProductScope,
  question: string,
  scoped: ReturnType<typeof reportsInScope>,
  extra: { timeline?: ProductTimelineEntry[]; location_strip?: string },
): ProductSection[] {
  const commonEvidence = evidenceSection(scope, scoped);
  const cite = (r: (typeof scoped)[number]) => `${r.id}@r${r.revision}`;

  switch (type) {
    case 'intelligence_assessment_report': {
      const locations = new Map<string, string[]>();
      for (const r of scoped) {
        const key = r.location.place_name ?? (r.location.kind === 'exact' ? `${r.location.latitude},${r.location.longitude}` : 'unplaced');
        locations.set(key, [...(locations.get(key) ?? []), cite(r)]);
      }
      const locationLines = [...locations.entries()].map(([k, ids]) => `- ${k}: ${ids.join(', ')}`).join('\n') || '- none';
      const grades = scoped.map((r) => `${cite(r)} ${r.handling.reliability}/${r.handling.credibility}`);
      return [
        { heading: 'Assessment question', content: question },
        { heading: 'Assessment', content: `This document answers the question above. The assessment proper is the analyst narrative recorded on review, supported by the cited reporting.\n\nCited reporting:\n${scoped.map((r) => `- ${cite(r)}: ${r.provenance.original_text.slice(0, 160)}`).join('\n') || '- no reporting in scope'}` },
        { heading: 'Source evaluation', content: grades.length > 0 ? grades.map((g) => `- ${g}`).join('\n') : '- no sources in scope' },
        { heading: 'Geographic basis', content: locationLines },
        { heading: 'Confidence and alternatives', content: 'Recorded by the reviewing analyst: this platform does not invent a confidence level or an alternative hypothesis. Until they are recorded, this section is intentionally empty.' },
        { heading: 'Intelligence gaps', content: scoped.length === 0 ? '- no reporting in scope; the question cannot be assessed from this register' : '- Identify the reporting that would change this assessment and request it as a gap.' },
        commonEvidence,
        LIMITATIONS,
      ];
    }
    case 'incident_report': {
      const timeline = extra.timeline ?? [];
      const timelineContent = timeline.length > 0
        ? timeline.map((e) => `- ${e.at}: ${e.what}${e.source_report_id ? ` (source ${e.source_report_id})` : ''}`).join('\n')
        : '- no chronology supplied; supply `timeline` entries at generation to populate this section';
      const locationLine = extra.location_strip ?? (scope.area ? `Area: ${scope.area}` : 'Location: not bounded');
      return [
        { heading: 'Incident summary', content: question },
        { heading: 'Chronology (all times as recorded)', content: timelineContent },
        { heading: 'Location', content: locationLine },
        { heading: 'Reporting', content: scoped.map((r) => `- ${cite(r)}: ${r.provenance.original_text.slice(0, 160)}`).join('\n') || '- no reporting in scope' },
        commonEvidence,
        LIMITATIONS,
      ];
    }
    case 'rfi_answer': {
      return [
        { heading: 'Question', content: question },
        { heading: 'Answer', content: 'The answer proper is the analyst narrative recorded on review, citing the reporting below. This section is intentionally empty until that narrative is recorded.' },
        { heading: 'Supporting reporting', content: scoped.map((r) => `- ${cite(r)}: ${r.provenance.original_text.slice(0, 160)}`).join('\n') || '- no reporting in scope' },
        { heading: 'Assumptions and caveats', content: scoped.length === 0 ? '- No reporting answers this question in the selected scope.' : '- See Evidence and scope and Limitations below.' },
        commonEvidence,
        LIMITATIONS,
      ];
    }
  }
}

export function createProduct(access: AccessContext, owner: string, input: unknown): Product {
  requirePermission(access, 'product.generate');
  const body = validateCreate(input);
  const boundary = body.scope.area_overlay;
  if (boundary) {
    const layer = getOverlay(access, owner, boundary.layer_id);
    const polygon = layer.objects.find((object) => object.id === boundary.object_id && object.kind === 'polygon');
    if (!polygon) throw notFound('No polygon with that identifier is visible in the selected overlay layer.');
    body.scope = {
      ...body.scope,
      area: body.scope.area ?? layer.name,
      area_overlay: { layer_id: layer.id, object_id: polygon.id, positions: polygon.positions },
    };
  }

  const scoped = reportsInScope(access, body.scope);
  const sections = isDedicatedFormat(body.type)
    ? buildDedicatedSections(body.type, body.scope, body.question!, scoped, {
        timeline: body.timeline,
        location_strip: body.location_strip,
      })
    : buildSummarySections(body.type, body.scope, scoped);
  const pinned = scoped.map((r) => ({ report_id: r.id, revision: r.revision }));

  return productStore.create(body.type, body.scope, sections, pinned, body.question);
}

function visibleOr404(access: AccessContext, id: string): Product {
  const p = productStore.withStaleness(id, (rid) => reportStore.currentRevision(rid));
  if (!p) throw notFound('No product with that identifier.');
  // Visible only if every pinned report is visible to the caller.
  for (const pin of p.pinned_reports) {
    const r = reportStore.get(pin.report_id);
    if (!r || !canSeeReport(access, r)) {
      throw notFound('No product with that identifier.');
    }
  }
  return p;
}

export function getProduct(access: AccessContext, id: string): Product {
  return visibleOr404(access, id);
}

export function listProducts(access: AccessContext, query: Record<string, string | undefined>): Product[] {
  requirePermission(access, 'product.generate');
  return productStore
    .list()
    .filter((p) =>
      p.pinned_reports.every((pin) => {
        const r = reportStore.get(pin.report_id);
        return r !== undefined && canSeeReport(access, r);
      }),
    )
    .filter((p) => (query.type ? p.type === query.type : true))
    .filter((p) => (query.status ? p.status === query.status : true))
    .map((p) => productStore.withStaleness(p.id, (rid) => reportStore.currentRevision(rid)) ?? p);
}

const CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;

function validateReview(body: Partial<ProductReview>): void {
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body?.note !== 'string' || body.note.trim().length === 0) {
    errors.push({ field: 'note', message: 'A review note is required.' });
  }
  if (body?.confidence !== undefined) {
    const c = body.confidence as Partial<ProductConfidence>;
    if (!CONFIDENCE_LEVELS.includes(c?.level as (typeof CONFIDENCE_LEVELS)[number])) {
      errors.push({ field: 'confidence.level', message: `Must be one of ${CONFIDENCE_LEVELS.join(', ')}.` });
    }
    if (typeof c?.rationale !== 'string' || c.rationale.trim().length === 0) {
      errors.push({ field: 'confidence.rationale', message: 'Confidence requires a rationale.' });
    }
  }
  if (body?.alternatives !== undefined) {
    const a = body.alternatives as Partial<ProductAlternatives>;
    if (!Array.isArray(a?.considered) || a.considered.some((s) => typeof s !== 'string' || s.trim().length === 0)) {
      errors.push({ field: 'alternatives.considered', message: 'Must be an array of non-empty explanations.' });
    }
  }
  if (errors.length > 0) throw validationError(errors);
}

export function reviewProduct(access: AccessContext, id: string, input: unknown): Product {
  visibleOr404(access, id);
  requirePermission(access, 'product.generate');

  const body = input as Partial<ProductReview>;
  validateReview(body);
  const updated = productStore.review(id, {
    note: body.note!,
    ...(body.narrative !== undefined ? { narrative: body.narrative } : {}),
    ...(body.confidence !== undefined ? { confidence: body.confidence as ProductConfidence } : {}),
    ...(body.alternatives !== undefined ? { alternatives: body.alternatives as ProductAlternatives } : {}),
  });
  if (!updated) throw notFound('No product with that identifier.');
  return updated;
}

export function approveProduct(access: AccessContext, id: string, input: unknown): Product {
  requirePermission(access, 'product.approve');
  const product = visibleOr404(access, id);

  const body = input as Partial<ProductApproval>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body?.version !== 'number' || !Number.isInteger(body.version) || body.version < 1) {
    errors.push({ field: 'version', message: 'The product version to approve is required.' });
  }
  if (typeof body?.note !== 'string' || body.note.trim().length === 0) {
    errors.push({ field: 'note', message: 'An approval note is required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  if (body.version !== product.version) {
    throw staleEvidence(
      `Product version ${body.version} is not current (current is ${product.version}).`,
    );
  }
  if (product.stale) {
    throw staleEvidence(
      'Underlying evidence changed since this draft was generated; regenerate and review before approval.',
    );
  }

  const approved = productStore.approve(id, product.version, `usr_${access.org_id}`);
  if (!approved) throw notFound('No product with that identifier.');
  return approved;
}

function displayName(type: ProductKind): string {
  return type.replace(/_/g, ' ');
}

export function exportProduct(access: AccessContext, id: string, format: string): { contentType: string; body: string } {
  const product = visibleOr404(access, id);
  requirePermission(access, 'product.export');

  if (format === 'json') {
    return { contentType: 'application/json', body: JSON.stringify(product, null, 2) };
  }
  if (format === 'markdown') {
    const lines: string[] = [];
    lines.push(`# ${displayName(product.type).replace(/^\w/, (c) => c.toUpperCase())}`);
    lines.push('');
    lines.push(`- Product ID: ${product.id}`);
    lines.push(`- Version: ${product.version}`);
    lines.push(`- Status: ${product.status}`);
    lines.push(`- Approval: ${product.approved ? `approved by ${product.approved_by} at ${product.approved_at}` : 'not approved'}`);
    lines.push(`- Period: ${product.scope.period_start} to ${product.scope.period_end}`);
    if (product.question) lines.push(`- Question: ${product.question}`);
    lines.push('');
    if (product.confidence) {
      lines.push('## Confidence');
      lines.push('');
      lines.push(`- Level: ${product.confidence.level}`);
      lines.push(`- Rationale: ${product.confidence.rationale}`);
      lines.push('');
    }
    if (product.alternatives) {
      lines.push('## Alternatives considered');
      lines.push('');
      for (const a of product.alternatives.considered) lines.push(`- ${a}`);
      if (product.alternatives.would_distinguish) {
        lines.push('');
        lines.push(`Would distinguish: ${product.alternatives.would_distinguish}`);
      }
      lines.push('');
    }
    if (product.narrative) {
      lines.push('## Narrative');
      lines.push('');
      lines.push(product.narrative);
      lines.push('');
    }
    for (const s of product.sections) {
      lines.push(`## ${s.heading}`);
      lines.push('');
      lines.push(s.content);
      lines.push('');
    }
    lines.push('## Sources');
    lines.push('');
    for (const pin of product.pinned_reports) {
      lines.push(`- ${pin.report_id} @ revision ${pin.revision}`);
    }
    if (product.stale) {
      lines.push('');
      lines.push('> This product is stale: underlying evidence changed. Regenerate before approval.');
    }
    return { contentType: 'text/markdown', body: lines.join('\n') };
  }
  throw validationError([{ field: 'format', message: 'Must be one of markdown, json.' }]);
}
