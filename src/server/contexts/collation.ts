import type {
  AccessContext,
  CandidateFinding,
  Classification,
  CollationPeriod,
  CollationRun,
  CollationRunCreate,
  CountBreakdown,
  CountChange,
  Criticality,
  GeographyCell,
  GeographyResult,
  PeriodCounts,
  Report,
  StatsViewResult,
} from '../domain.ts';
import { notFound, validationError } from '../http/errors.ts';
import { collationStore } from '../store/collationStore.ts';
import { haversineMetres, placeStore } from '../store/placeStore.ts';
import { reportStore } from '../store/reportStore.ts';
import { canSeeReport, requirePermission } from './access.ts';

/** Reports visible in the caller's scope, optionally narrowed to one layer. */
function visibleReports(access: AccessContext, layer?: string): Report[] {
  return reportStore
    .list({ limit: 1000 })
    .items.filter((r) => canSeeReport(access, r) && (layer ? r.handling.layer === layer : true));
}

/** Caller-supplied narrowing, applied only to reports already visible to them. */
export interface ReportFilter {
  layer?: string;
  criticality?: Criticality;
  status?: Report['status'];
  classification?: Classification;
  /** Inclusive lower/upper bound on the attributed time. */
  from?: string;
  to?: string;
  /** Reports attributed to a place whose name or alias matches this text. */
  area?: string;
}

function applyFilter(reports: Report[], filter: ReportFilter): Report[] {
  const area = filter.area?.trim().toLowerCase();
  return reports.filter((r) => {
    if (filter.criticality && r.handling.criticality !== filter.criticality) return false;
    if (filter.status && r.status !== filter.status) return false;
    if (filter.classification && r.handling.classification !== filter.classification) return false;
    const t = attributedAt(r);
    if (filter.from && t < filter.from) return false;
    if (filter.to && t > filter.to) return false;
    if (area) {
      const name = r.location.place_name?.toLowerCase() ?? '';
      if (!name.includes(area)) return false;
    }
    return true;
  });
}

const CRITICALITIES = ['routine', 'priority', 'immediate'] as const;
const REPORT_STATUSES = ['pending', 'in_review', 'assessed', 'published'] as const;
const CLASSIFICATIONS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'] as const;

/** Parse and validate the shared filter query parameters. */
function parseFilter(query: Record<string, string | undefined>): ReportFilter {
  const errors: Array<{ field: string; message: string }> = [];
  const isIso = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
  const filter: ReportFilter = {};

  if (query.criticality) {
    if (!CRITICALITIES.includes(query.criticality as Criticality)) {
      errors.push({ field: 'criticality', message: `Must be one of ${CRITICALITIES.join(', ')}.` });
    } else filter.criticality = query.criticality as Criticality;
  }
  if (query.status) {
    if (!REPORT_STATUSES.includes(query.status as Report['status'])) {
      errors.push({ field: 'status', message: `Must be one of ${REPORT_STATUSES.join(', ')}.` });
    } else filter.status = query.status as Report['status'];
  }
  if (query.classification) {
    if (!CLASSIFICATIONS.includes(query.classification as Classification)) {
      errors.push({ field: 'classification', message: `Must be one of ${CLASSIFICATIONS.join(', ')}.` });
    } else filter.classification = query.classification as Classification;
  }
  if (query.from) {
    if (!isIso(query.from)) errors.push({ field: 'from', message: 'Must be an ISO-8601 date-time.' });
    else filter.from = query.from;
  }
  if (query.to) {
    if (!isIso(query.to)) errors.push({ field: 'to', message: 'Must be an ISO-8601 date-time.' });
    else filter.to = query.to;
  }
  if (query.area) filter.area = query.area;

  if (errors.length > 0) throw validationError(errors);
  return filter;
}

/** The moment a report is attributed to, for period counting. */
function attributedAt(r: Report): string {
  return r.provenance.event_time ?? r.created_at;
}

function inPeriod(r: Report, p: CollationPeriod): boolean {
  const t = attributedAt(r);
  return t >= p.period_start && t <= p.period_end;
}

/** Group reports by a key extractor, keeping the contributing ids for audit. */
function breakdown(
  reports: Report[],
  keyOf: (r: Report) => string,
): CountBreakdown[] {
  const groups = new Map<string, string[]>();
  for (const r of reports) {
    const key = keyOf(r);
    const ids = groups.get(key) ?? [];
    ids.push(r.id);
    groups.set(key, ids);
  }
  return [...groups.entries()]
    .map(([key, report_ids]) => ({ key, count: report_ids.length, report_ids: report_ids.sort() }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

function periodsCounts(reports: Report[], period: CollationPeriod): PeriodCounts {
  const scoped = reports.filter((r) => inPeriod(r, period));
  return {
    period,
    total: scoped.length,
    by_layer: breakdown(scoped, (r) => r.handling.layer),
    by_criticality: breakdown(scoped, (r) => r.handling.criticality),
    by_anchor_kind: breakdown(scoped, (r) => r.location.kind),
  };
}

/** The equal-length period immediately before `period`. */
export function precedingPeriod(period: CollationPeriod): CollationPeriod {
  const start = Date.parse(period.period_start);
  const end = Date.parse(period.period_end);
  const span = end - start;
  return {
    period_start: new Date(start - span - 1).toISOString(),
    period_end: new Date(start - 1).toISOString(),
  };
}

function diffCounts(current: CountBreakdown[], preceding: CountBreakdown[]): CountChange[] {
  const keys = new Set([...current.map((c) => c.key), ...preceding.map((c) => c.key)]);
  return [...keys]
    .map((key) => {
      const c = current.find((x) => x.key === key)?.count ?? 0;
      const p = preceding.find((x) => x.key === key)?.count ?? 0;
      return { key, current: c, preceding: p, delta: c - p };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

function normalizeCandidateText(text: string): string {
  return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

function hasSimilarSender(reports: Report[]): boolean {
  const names = new Set(reports.map((report) => normalizeCandidateText(report.provenance.sender))
    .filter((name) => Array.from(name).length >= 5));
  const substitutions = new Set<string>();
  for (const name of names) {
    const characters = Array.from(name);
    for (let index = 0; index < characters.length; index++) {
      const shorter = characters.slice(0, index).concat(characters.slice(index + 1)).join('');
      const signature = `${index}:${shorter}`;
      if (names.has(shorter) || substitutions.has(signature)) return true;
      substitutions.add(signature);
    }
  }
  return false;
}

function hasNearbyExactAnchors(reports: Report[]): boolean {
  const rad = Math.PI / 180;
  const threshold = Math.sin(1 / (2 * 6371)) ** 2;
  const anchors = reports.flatMap(({ location }) =>
    location.kind === 'exact' && typeof location.latitude === 'number' && typeof location.longitude === 'number'
      ? [{ latitude: location.latitude * rad, longitude: location.longitude * rad }]
      : []).sort((a, b) => a.latitude - b.latitude);
  for (let left = 0; left < anchors.length; left++) {
    const a = anchors[left];
    for (let right = left + 1; right < anchors.length; right++) {
      const b = anchors[right];
      const latitudeTerm = Math.sin((b.latitude - a.latitude) / 2) ** 2;
      if (latitudeTerm > threshold) break;
      const longitudeTerm = Math.sin((b.longitude - a.longitude) / 2) ** 2;
      if (latitudeTerm + Math.cos(a.latitude) * Math.cos(b.latitude) * longitudeTerm <= threshold) return true;
    }
  }
  return false;
}

/**
 * Candidate findings: named rules that flag something worth a human look.
 * Every candidate is marked `assessed: false`; none is a conclusion.
 */
function candidateFindings(
  current: PeriodCounts,
  preceding: PeriodCounts,
  scopedCurrent: Report[],
): CandidateFinding[] {
  const findings: CandidateFinding[] = [];
  let n = 0;
  const nextId = () => `cnd_${(++n).toString().padStart(4, '0')}`;

  if (current.total > preceding.total && preceding.total > 0) {
    findings.push({
      id: nextId(),
      rule: 'reporting_increase',
      statement: `Reports in the period rose from ${preceding.total} to ${current.total}. Confirm whether this reflects a real change or a reporting artefact.`,
      assessed: false,
    });
  }

  const crossLayer = current.by_layer.filter((b) => b.count > 0).length;
  if (crossLayer > 1) {
    findings.push({
      id: nextId(),
      rule: 'multi_layer_reporting',
      statement: `Reporting spans ${crossLayer} layers in the period. Check whether the layers corroborate or merely repeat one account.`,
      assessed: false,
    });
  }

  const singleSourceTexts = new Map<string, string[]>();
  for (const r of scopedCurrent) {
    const ids = singleSourceTexts.get(r.provenance.sender) ?? [];
    ids.push(r.id);
    singleSourceTexts.set(r.provenance.sender, ids);
  }
  const prolificSenders = [...singleSourceTexts.entries()].filter(([, ids]) => ids.length > 1);
  if (prolificSenders.length > 0) {
    findings.push({
      id: nextId(),
      rule: 'single_chain_multiplicity',
      statement: `${prolificSenders.length} sender(s) filed more than one report in the period. Multiple reports from one sender are not independent corroboration.`,
      assessed: false,
    });
  }

  const unplaced = scopedCurrent.filter((r) => r.location.kind === 'unplaced').length;
  if (unplaced > 0) {
    findings.push({
      id: nextId(),
      rule: 'unplaced_reporting',
      statement: `${unplaced} report(s) in the period have no resolved location; area comparisons are incomplete while they remain unplaced.`,
      assessed: false,
    });
  }

  const texts = scopedCurrent.map((report) => normalizeCandidateText(report.provenance.original_text)).filter(Boolean);
  if (new Set(texts).size < texts.length) {
    findings.push({
      id: nextId(),
      rule: 'repeated_text',
      statement: 'Two or more reports contain the same normalized account text. Review whether they repeat a shared source.',
      assessed: false,
    });
  }
  if (hasNearbyExactAnchors(scopedCurrent)) {
    findings.push({
      id: nextId(),
      rule: 'nearby_location',
      statement: 'Two or more exact anchors are within one kilometre. Review whether the locations are related.',
      assessed: false,
    });
  }
  if (hasSimilarSender(scopedCurrent)) {
    findings.push({
      id: nextId(),
      rule: 'similar_sender_name',
      statement: 'Two or more distinct normalized sender names differ by one character. Check the original provenance.',
      assessed: false,
    });
  }

  return findings;
}

const LIMITATIONS = [
  'Counts describe reports, not distinct incidents or unique persons; several reports may relay one originating account.',
  'A change in count is a change in reporting volume and does not establish that events themselves increased or decreased.',
  'Admiralty grades are ordinal and are not probabilities; they are reported as recorded, not re-derived.',
];

function validateCreate(input: unknown): CollationRunCreate {
  const body = (input ?? {}) as Partial<CollationRunCreate>;
  const errors: Array<{ field: string; message: string }> = [];
  const isIso = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
  if (!isIso(body.period_start)) errors.push({ field: 'period_start', message: 'Must be an ISO-8601 date-time.' });
  if (!isIso(body.period_end)) errors.push({ field: 'period_end', message: 'Must be an ISO-8601 date-time.' });
  if (isIso(body.period_start) && isIso(body.period_end) && body.period_start! > body.period_end!) {
    errors.push({ field: 'period_end', message: 'Period end must not precede period start.' });
  }
  if (errors.length > 0) throw validationError(errors);
  return body as CollationRunCreate;
}

export function createCollationRun(access: AccessContext, input: unknown): CollationRun {
  requirePermission(access, 'collation.run');
  const body = validateCreate(input);

  const reports = visibleReports(access, body.layer);
  const current: CollationPeriod = { period_start: body.period_start, period_end: body.period_end };
  const preceding = precedingPeriod(current);

  const currentCounts = periodsCounts(reports, current);
  const precedingCounts = periodsCounts(reports, preceding);
  const scopedCurrent = reports.filter((r) => inPeriod(r, current));

  return collationStore.create({
    status: 'computed',
    ...(body.layer ? { layer: body.layer } : {}),
    current: currentCounts,
    preceding: precedingCounts,
    changes: diffCounts(currentCounts.by_layer, precedingCounts.by_layer),
    candidate_findings: candidateFindings(currentCounts, precedingCounts, scopedCurrent),
    limitations: LIMITATIONS,
    created_at: new Date().toISOString(),
  });
}

export function getCollationRun(access: AccessContext, id: string): CollationRun {
  requirePermission(access, 'collation.run');
  const run = collationStore.get(id);
  if (!run) throw notFound('No collation run with that identifier.');
  // A run is visible only if every contributing report is visible to the caller.
  const allIds = [
    ...run.current.by_layer,
    ...run.current.by_criticality,
    ...run.current.by_anchor_kind,
    ...run.preceding.by_layer,
    ...run.preceding.by_criticality,
    ...run.preceding.by_anchor_kind,
  ].flatMap((b) => b.report_ids);
  for (const rid of new Set(allIds)) {
    const r = reportStore.get(rid);
    if (!r || !canSeeReport(access, r)) throw notFound('No collation run with that identifier.');
  }
  return run;
}

export function listCollationRuns(access: AccessContext): CollationRun[] {
  requirePermission(access, 'collation.run');
  return collationStore.list().filter((run) => {
    try {
      getCollationRun(access, run.id);
      return true;
    } catch {
      return false;
    }
  });
}

const ADMIRALTY_RELIABILITY = ['A', 'B', 'C', 'D', 'E', 'F'];
const ADMIRALTY_CREDIBILITY = ['1', '2', '3', '4', '5', '6'];

/** How near reports must be to a known place to be counted as "at" it. */
const PLACE_CLUSTER_RADIUS_M = 15_000;

/**
 * The geography view: report counts grouped by place.
 *
 * A report is attributed to a place only when it carries a resolved position —
 * an explicit coordinate or a gazetteer place. Reports with no position are
 * counted separately as `unplaced` rather than dropped or scattered, because a
 * map of counts that silently omits unplaced reporting overstates coverage.
 */
function buildGeography(reports: Report[]): GeographyResult {
  const places = placeStore.list();
  const cells = new Map<string, GeographyCell>();
  const unplaced: string[] = [];

  const cellFor = (key: string, label: string, latitude: number, longitude: number): GeographyCell => {
    const existing = cells.get(key);
    if (existing) return existing;
    const cell: GeographyCell = { key, label, latitude, longitude, count: 0, report_ids: [] };
    cells.set(key, cell);
    return cell;
  };

  for (const r of reports) {
    const lat = r.location.latitude;
    const lon = r.location.longitude;
    if (typeof lat !== 'number' || typeof lon !== 'number') {
      unplaced.push(r.id);
      continue;
    }
    // Prefer the gazetteer place the report names or sits nearest to.
    let place = r.location.place_name
      ? places.find((p) => p.name.toLowerCase() === r.location.place_name!.toLowerCase())
      : undefined;
    if (!place) {
      let nearest: (typeof places)[number] | undefined;
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const p of places) {
        const d = haversineMetres(lat, lon, p.latitude, p.longitude);
        if (d < nearestDistance) {
          nearestDistance = d;
          nearest = p;
        }
      }
      if (nearest && nearestDistance <= PLACE_CLUSTER_RADIUS_M) place = nearest;
    }
    const cell = place
      ? cellFor(place.id, `${place.name}, ${place.country}`, place.latitude, place.longitude)
      : cellFor(`coord:${lat.toFixed(2)},${lon.toFixed(2)}`, `${lat.toFixed(2)}, ${lon.toFixed(2)}`, lat, lon);
    cell.count += 1;
    cell.report_ids.push(r.id);
  }

  const ordered = [...cells.values()]
    .map((c) => ({ ...c, report_ids: c.report_ids.sort() }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  const limitations = [...LIMITATIONS];
  limitations.push(
    'A cell counts reports, not incidents: several reports from one area may relay a single account, and one incident may be reported from several.',
  );
  limitations.push(
    'Reports sharing a rounded coordinate are grouped; coordinates are reported as recorded and their precision is not asserted here.',
  );
  if (unplaced.length > 0) {
    limitations.push(
      `${unplaced.length} report(s) in scope have no resolved position and appear in no cell; area coverage is incomplete while they remain unplaced.`,
    );
  }

  return {
    cells: ordered,
    unplaced_count: unplaced.length,
    unplaced_report_ids: unplaced.sort(),
    limitations,
  };
}

export function getStatsView(
  access: AccessContext,
  view: string,
  query: Record<string, string | undefined>,
): StatsViewResult {
  requirePermission(access, 'collation.run');
  const filter = parseFilter(query);

  if (view === 'evidence_quality') {
    const reports = applyFilter(visibleReports(access, query.layer), filter);
    return {
      view: 'evidence_quality',
      generated_at: new Date().toISOString(),
      total: reports.length,
      reliability: breakdown(reports, (r) => r.handling.reliability).sort(
        (a, b) => ADMIRALTY_RELIABILITY.indexOf(a.key) - ADMIRALTY_RELIABILITY.indexOf(b.key),
      ),
      credibility: breakdown(reports, (r) => r.handling.credibility).sort(
        (a, b) => ADMIRALTY_CREDIBILITY.indexOf(a.key) - ADMIRALTY_CREDIBILITY.indexOf(b.key),
      ),
      by_layer: breakdown(reports, (r) => r.handling.layer),
      by_criticality: breakdown(reports, (r) => r.handling.criticality),
      by_status: breakdown(reports, (r) => r.status),
      limitations: LIMITATIONS,
    };
  }

  if (view === 'period_comparison') {
    const body = validateCreate({
      period_start: query.period_start,
      period_end: query.period_end,
      layer: query.layer,
    });
    const reports = applyFilter(visibleReports(access, body.layer), filter);
    const current: CollationPeriod = { period_start: body.period_start, period_end: body.period_end };
    const preceding = precedingPeriod(current);
    const currentCounts = periodsCounts(reports, current);
    const precedingCounts = periodsCounts(reports, preceding);
    return {
      view: 'period_comparison',
      generated_at: new Date().toISOString(),
      period: current,
      preceding_period: preceding,
      total: currentCounts.total,
      by_layer: currentCounts.by_layer,
      by_criticality: currentCounts.by_criticality,
      by_status: breakdown(reports.filter((r) => inPeriod(r, current)), (r) => r.status),
      limitations: LIMITATIONS,
    };
  }

  if (view === 'geography') {
    const reports = applyFilter(visibleReports(access, query.layer), filter);
    const geography = buildGeography(reports);
    return {
      view: 'geography',
      generated_at: new Date().toISOString(),
      total: reports.length,
      by_layer: breakdown(reports, (r) => r.handling.layer),
      by_criticality: breakdown(reports, (r) => r.handling.criticality),
      geography,
      limitations: geography.limitations,
    };
  }

  throw notFound('No statistics view by that name.');
}

/** Export a statistics view as CSV. Every row is a count with its contributing ids. */
export function exportStatsView(
  access: AccessContext,
  view: string,
  query: Record<string, string | undefined>,
): { contentType: string; body: string } {
  const result = getStatsView(access, view, query);
  const rows: string[][] = [];

  const pushBreakdown = (label: string, items: CountBreakdown[] | undefined) => {
    if (!items) return;
    for (const b of items) rows.push([label, b.key, String(b.count), b.report_ids.join(' ')]);
  };

  rows.push(['field', 'key', 'count', 'report_ids']);
  pushBreakdown('total', [{ key: 'all', count: result.total ?? 0, report_ids: [] }]);
  pushBreakdown('reliability', result.reliability);
  pushBreakdown('credibility', result.credibility);
  pushBreakdown('layer', result.by_layer);
  pushBreakdown('criticality', result.by_criticality);
  pushBreakdown('status', result.by_status);
  if (result.geography) {
    for (const c of result.geography.cells) {
      rows.push(['geography', c.label, String(c.count), c.report_ids.join(' ')]);
    }
    rows.push(['geography_unplaced', 'unplaced', String(result.geography.unplaced_count), result.geography.unplaced_report_ids.join(' ')]);
  }

  const csv = rows
    .map((row) => row.map((value) => {
      const cell = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u.test(value) ? `'${value}` : value;
      return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
    }).join(','))
    .join('\n');
  return { contentType: 'text/csv', body: csv };
}

/**
 * Record a human assessment of a candidate finding.
 *
 * The store's `assessFinding` existed but had no route, so a candidate could
 * never be moved past `assessed: false` through the API — the finding stayed a
 * permanent prompt. This exposes it, gated on the same permission that judges
 * evidence, and refuses an unknown finding rather than silently no-op-ing.
 */
export function assessCandidateFinding(
  access: AccessContext,
  assessorId: string,
  runId: string,
  findingId: string,
  input: unknown,
): CollationRun {
  requirePermission(access, 'assessment.write');
  // Visibility of the run is the same rule as reading it.
  getCollationRun(access, runId);

  const body = (input ?? {}) as { note?: unknown };
  if (body.note !== undefined && (typeof body.note !== 'string' || body.note.trim().length === 0)) {
    throw validationError([{ field: 'note', message: 'A note, when supplied, must not be empty.' }]);
  }

  // Attribution names the *principal* who judged the candidate, not the org —
  // "who assessed this" is a question about a person, and an org id cannot
  // answer it.
  const updated = collationStore.assessFinding(
    runId,
    findingId,
    assessorId,
    typeof body.note === 'string' ? body.note : undefined,
  );
  if (!updated) throw notFound('No candidate finding with that identifier in this run.');
  return updated;
}
