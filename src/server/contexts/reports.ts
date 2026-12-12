import { readReportWorkbook } from '../adapters/workbook.ts';
import type {
  AccessContext,
  Anchor,
  AnchorUpdate,
  ReportCreate,
  ReportImportRequest,
  ReportImportResult,
  ReportImportRow,
} from '../domain.ts';
import { validationError, precisionConflict, notFound, duplicateReport, ApiError } from '../http/errors.ts';
import { placeStore } from '../store/placeStore.ts';
import { reportStore } from '../store/reportStore.ts';
import { canSeeReport, requireClearance, requireLayer, requirePermission } from './access.ts';

const CLASSIFICATIONS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];
const CRITICALITIES = ['routine', 'priority', 'immediate'];
const RELIABILITIES = ['A', 'B', 'C', 'D', 'E', 'F'];
const CREDIBILITIES = ['1', '2', '3', '4', '5', '6'];
const SOURCE_CATEGORIES = ['field_report', 'internal_system', 'document_image', 'sitmap_record'];
const ANCHOR_KINDS = ['exact', 'town', 'unplaced'];

function isValidIso(value: unknown): boolean {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

export function validateReportCreate(input: unknown): ReportCreate {
  const errors: Array<{ field: string; message: string }> = [];
  const body = input as Partial<ReportCreate>;

  if (!body || typeof body !== 'object') {
    throw validationError([{ field: 'body', message: 'A JSON body is required.' }]);
  }

  const p = body.provenance;
  if (!p) errors.push({ field: 'provenance', message: 'Required.' });
  else {
    if (!SOURCE_CATEGORIES.includes(p.source_category as string)) {
      errors.push({ field: 'provenance.source_category', message: `Must be one of ${SOURCE_CATEGORIES.join(', ')}.` });
    }
    if (typeof p.original_text !== 'string' || p.original_text.trim().length === 0) {
      errors.push({ field: 'provenance.original_text', message: 'The original account is required.' });
    }
    if (typeof p.sender !== 'string' || p.sender.trim().length === 0) {
      errors.push({ field: 'provenance.sender', message: 'Sender/source is required.' });
    }
    if (p.event_time !== undefined && !isValidIso(p.event_time)) {
      errors.push({ field: 'provenance.event_time', message: 'Must be an ISO-8601 date-time.' });
    }
    if (p.receipt_time !== undefined && !isValidIso(p.receipt_time)) {
      errors.push({ field: 'provenance.receipt_time', message: 'Must be an ISO-8601 date-time.' });
    }
  }

  const h = body.handling;
  if (!h) errors.push({ field: 'handling', message: 'Required.' });
  else {
    if (typeof h.layer !== 'string' || h.layer.trim().length === 0) {
      errors.push({ field: 'handling.layer', message: 'An existing report layer is required.' });
    }
    if (!CRITICALITIES.includes(h.criticality as string)) {
      errors.push({ field: 'handling.criticality', message: `Must be one of ${CRITICALITIES.join(', ')}.` });
    }
    if (!CLASSIFICATIONS.includes(h.classification as string)) {
      errors.push({ field: 'handling.classification', message: `Must be one of ${CLASSIFICATIONS.join(', ')}.` });
    }
    if (!RELIABILITIES.includes(h.reliability as string)) {
      errors.push({ field: 'handling.reliability', message: 'Must be one of A, B, C, D, E, F.' });
    }
    if (!CREDIBILITIES.includes(h.credibility as string)) {
      errors.push({ field: 'handling.credibility', message: 'Must be one of 1, 2, 3, 4, 5, 6.' });
    }
  }

  if (body.location !== undefined) {
    errors.push(...validateAnchor(body.location, 'location'));
  }

  if (errors.length > 0) throw validationError(errors);
  return body as ReportCreate;
}

export function validateAnchor(anchor: Partial<Anchor>, prefix = 'anchor'): Array<{ field: string; message: string }> {
  const errors: Array<{ field: string; message: string }> = [];
  if (!anchor || typeof anchor !== 'object') {
    errors.push({ field: prefix, message: 'Required.' });
    return errors;
  }
  if (!ANCHOR_KINDS.includes(anchor.kind as string)) {
    errors.push({ field: `${prefix}.kind`, message: `Must be one of ${ANCHOR_KINDS.join(', ')}.` });
  }
  if (anchor.kind === 'exact') {
    const latOk = typeof anchor.latitude === 'number' && anchor.latitude >= -90 && anchor.latitude <= 90;
    const lonOk = typeof anchor.longitude === 'number' && anchor.longitude >= -180 && anchor.longitude <= 180;
    if (!latOk) errors.push({ field: `${prefix}.latitude`, message: 'An exact anchor requires a valid latitude.' });
    if (!lonOk) errors.push({ field: `${prefix}.longitude`, message: 'An exact anchor requires a valid longitude.' });
  }
  if (anchor.kind === 'town') {
    // A town anchor identifies its town either by name or by a directory entry
    // that supplies the name; requiring the name outright would make resolution
    // impossible, and requiring neither would leave the anchor unidentified.
    const namedByHand = typeof anchor.place_name === 'string' && anchor.place_name.trim().length > 0;
    const namedByDirectory = typeof anchor.place_id === 'string' && anchor.place_id.trim().length > 0;
    if (!namedByHand && !namedByDirectory) {
      errors.push({
        field: `${prefix}.place_name`,
        message: 'A town anchor requires a place name or a place_id from the local directory.',
      });
    }
    if (typeof anchor.latitude === 'number' && anchor.precision_m === undefined) {
      errors.push({ field: `${prefix}.precision_m`, message: 'A located town anchor must declare its precision.' });
    }
  }
  if (anchor.uncertainty_radius_m !== undefined) {
    if (typeof anchor.uncertainty_radius_m !== 'number' || anchor.uncertainty_radius_m <= 0) {
      errors.push({ field: `${prefix}.uncertainty_radius_m`, message: 'When supplied, must be a positive number of metres.' });
    }
    // A radius only means something with a centre; refuse a radius on nothing.
    if (typeof anchor.latitude !== 'number' || typeof anchor.longitude !== 'number') {
      errors.push({
        field: `${prefix}.uncertainty_radius_m`,
        message: 'An uncertainty radius requires a centre (latitude and longitude).',
      });
    }
  }
  if (anchor.precision_m !== undefined && (typeof anchor.precision_m !== 'number' || anchor.precision_m <= 0)) {
    errors.push({ field: `${prefix}.precision_m`, message: 'When supplied, must be a positive number of metres.' });
  }
  if (anchor.place_id !== undefined && (typeof anchor.place_id !== 'string' || !/^plc_[0-9a-f]{24}$/.test(anchor.place_id))) {
    errors.push({ field: `${prefix}.place_id`, message: 'Must be a place id from the local directory.' });
  }
  return errors;
}

export function createReport(access: AccessContext, input: unknown) {
  // Authorisation precedes validation: a caller without `report.ingest` must be
  // told it is not permitted, not handed a 422 describing the request contract.
  requirePermission(access, 'report.ingest');

  const body = validateReportCreate(input);
  requireLayer(access, body.handling.layer);
  requireClearance(access, body.handling.classification);

  const duplicate = reportStore.findDuplicate(
    body.provenance.sender,
    body.provenance.event_time,
    body.provenance.original_text,
  );
  if (duplicate) {
    throw duplicateReport(
      'A report with the same source reference and event time already exists.',
    );
  }

  // A newly created report enters the register pending and, unless a map anchor
  // was supplied, unplaced. Intake never implies approval.
  const location: Anchor = body.location ?? { kind: 'unplaced' };

  return reportStore.create({
    status: 'pending',
    provenance: body.provenance,
    handling: body.handling,
    location,
    created_by: access.org_id === '' ? 'unknown' : `usr_${access.org_id}`,
  });
}

export function getReport(access: AccessContext, id: string) {
  const report = reportStore.get(id);
  if (!report || !canSeeReport(access, report)) {
    // Out-of-scope reports are indistinguishable from missing ones (no oracle).
    throw notFound('No report with that identifier is visible in the caller\'s scope.');
  }
  return report;
}

export function listReports(access: AccessContext, query: Record<string, string | undefined>) {
  requirePermission(access, 'report.read');
  const page = reportStore.list({
    status: query.status,
    layer: query.layer,
    criticality: query.criticality,
    anchor_kind: query.anchor_kind,
    q: query.q,
    limit: query.limit ? Number(query.limit) : undefined,
    cursor: query.cursor,
  });
  // Scope filtering is applied after the query so counts never leak out-of-scope rows.
  return {
    items: page.items.filter((r) => canSeeReport(access, r)),
    next_cursor: page.next_cursor,
  };
}

export function listRevisions(access: AccessContext, id: string) {
  const report = getReport(access, id);
  return report.revisions;
}

export function setAnchor(access: AccessContext, id: string, input: unknown) {
  const report = getReport(access, id);
  requirePermission(access, 'location.edit');

  const body = input as Partial<AnchorUpdate>;
  if (!body || !body.anchor) {
    throw validationError([{ field: 'anchor', message: 'Required.' }]);
  }
  const errors = validateAnchor(body.anchor, 'anchor');
  if (typeof body.basis_note !== 'string' || body.basis_note.trim().length === 0) {
    errors.push({ field: 'basis_note', message: 'An explicit basis note is required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const anchor = body.anchor as Anchor;

  // Honesty rule: an exact anchor cannot be claimed when the source evidence
  // provides only a town name. Approximate is never silently promoted to exact.
  const sourceHasCoordinates = report.provenance.original_text.match(
    /-?\d{1,3}\.\d+\s*[, ]\s*-?\d{1,3}\.\d+/,
  );
  if (anchor.kind === 'exact' && !sourceHasCoordinates) {
    throw precisionConflict(
      'An exact anchor requires source coordinates; the report provides a town name only.',
    );
  }

  // A town anchor naming a directory entry must name a real one, and where it
  // does, the stored coordinates are the directory's — so a later reviewer can
  // re-check which entry produced them instead of trusting a free-text name.
  let resolved: Anchor = anchor;
  if (anchor.kind === 'town' && anchor.place_id) {
    const place = placeStore.get(anchor.place_id);
    if (!place) {
      throw validationError([
        { field: 'anchor.place_id', message: 'No place with that identifier in the local directory.' },
      ]);
    }
    resolved = {
      ...anchor,
      place_name: place.name,
      country: place.country,
      latitude: place.latitude,
      longitude: place.longitude,
      precision_m: anchor.precision_m ?? place.precision_m,
    };
  }

  return reportStore.amendLocation(id, { ...resolved, basis_note: body.basis_note }, `usr_${access.org_id}`, 'anchor update');
}

// ---------------------------------------------------------------------------
// Spreadsheet import (WS-04) — values-only rows, validated and recovered per row.
// ---------------------------------------------------------------------------

/** Columns every sheet must carry. Order in the sheet does not matter. */
const REQUIRED_IMPORT_COLUMNS = [
  'source_category',
  'original_text',
  'sender',
  'layer',
  'criticality',
  'classification',
  'reliability',
  'credibility',
] as const;

const MAPPABLE_IMPORT_COLUMNS = new Set<string>([...REQUIRED_IMPORT_COLUMNS, 'event_time', 'receipt_time', 'place_name', 'country']);

/** Minimal RFC-4180-style CSV reader: quoted fields, escaped quotes, delimiter. */
function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\r') {
      // swallow; handled by \n
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

/**
 * A values-only import must not accept formula-like cells. A spreadsheet here is
 * transport, not an execution surface, so a leading `=`, `+` or `@` is refused.
 */
function formulaLikeCell(value: string): boolean {
  return /^[=+@]/.test(value.trim());
}

export async function importReportsExcel(access: AccessContext, input: unknown): Promise<ReportImportResult> {
  requirePermission(access, 'report.ingest');

  const body = input as Partial<ReportImportRequest>;
  const sheet = body?.sheet;
  const workbook = body?.workbook_base64;
  if ((sheet === undefined) === (workbook === undefined)
    || (sheet !== undefined && (typeof sheet !== 'string' || !sheet.trim()))
    || (workbook !== undefined && (typeof workbook !== 'string' || !workbook))) {
    throw validationError([{ field: 'sheet', message: 'Supply either CSV text or a base64 XLSX workbook.' }]);
  }
  const delimiter = body.delimiter && body.delimiter.length === 1 ? body.delimiter : ',';
  const dryRun = body.dry_run === true;

  const table = workbook === undefined ? parseCsv(sheet!, delimiter) : await readReportWorkbook(workbook);
  if (table.length === 0) {
    throw validationError([{ field: 'sheet', message: 'The sheet has no header row.' }]);
  }
  const header = table[0].map((h) => h.trim());
  const missing = REQUIRED_IMPORT_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    throw validationError([
      { field: 'sheet.header', message: `Missing required column(s): ${missing.join(', ')}.` },
    ]);
  }

  const rows: ReportImportRow[] = [];
  let imported = 0;
  let failed = 0;

  for (let r = 1; r < table.length; r += 1) {
    const rowNumber = r + 1; // 1-based, counting the header row.
    const cells = table[r];
    const record: Record<string, string> = {};
    for (let c = 0; c < header.length; c += 1) {
      const key = header[c];
      if (MAPPABLE_IMPORT_COLUMNS.has(key)) record[key] = (cells[c] ?? '').trim();
    }

    const errors: Array<{ field: string; message: string }> = [];
    for (const [key, value] of Object.entries(record)) {
      if (formulaLikeCell(value)) {
        errors.push({ field: key, message: 'Formula-like value is not allowed in a values-only import.' });
      }
    }

    if (errors.length > 0) {
      failed += 1;
      rows.push({ row_number: rowNumber, outcome: 'failed', errors });
      continue;
    }

    const candidate = {
      provenance: {
        source_category: record.source_category,
        original_text: record.original_text,
        sender: record.sender,
        ...(record.event_time ? { event_time: record.event_time } : {}),
        ...(record.receipt_time ? { receipt_time: record.receipt_time } : {}),
      },
      handling: {
        layer: record.layer,
        criticality: record.criticality,
        classification: record.classification,
        reliability: record.reliability,
        credibility: record.credibility,
      },
      ...(record.place_name
        ? { location: { kind: 'town' as const, place_name: record.place_name, ...(record.country ? { country: record.country } : {}) } }
        : {}),
    };

    try {
      const valid = validateReportCreate(candidate);
      requireLayer(access, valid.handling.layer);
      requireClearance(access, valid.handling.classification);

      const duplicate = reportStore.findDuplicate(
        valid.provenance.sender,
        valid.provenance.event_time,
        valid.provenance.original_text,
      );
      if (duplicate) {
        throw duplicateReport('This row duplicates an existing report (same source reference and event time).');
      }

      if (dryRun) {
        rows.push({ row_number: rowNumber, outcome: 'validated' });
      } else {
        const location: Anchor = valid.location ?? { kind: 'unplaced' };
        const saved = reportStore.create({
          status: 'pending',
          provenance: valid.provenance,
          handling: valid.handling,
          location,
          created_by: `usr_${access.org_id}`,
        });
        imported += 1;
        rows.push({ row_number: rowNumber, outcome: 'imported', report_id: saved.id });
      }
    } catch (err) {
      failed += 1;
      if (err instanceof ApiError && err.errors) {
        rows.push({ row_number: rowNumber, outcome: 'failed', errors: err.errors });
      } else {
        rows.push({
          row_number: rowNumber,
          outcome: 'failed',
          errors: [{ field: 'row', message: err instanceof Error ? err.message : 'Row rejected.' }],
        });
      }
    }
  }

  return { dry_run: dryRun, header, imported, failed, rows };
}
