import type {
  AccessContext,
  Affiliation,
  CatalogValidation,
  CatalogEntry,
  SidcEncodeRequest,
  SidcEncodeResult,
  SidcValidation,
  SymbolCatalog,
  SymbolStatus,
} from '../domain.ts';
import { validationError } from '../http/errors.ts';
import { symbolCatalogStore } from '../store/symbolCatalogStore.ts';
import { requirePermission } from './access.ts';

/**
 * Symbol catalog context (WS-05).
 *
 * Reading the catalog is open to any reader (it is reference data). Opening the
 * APP-6 gate is a decision that must be recorded deliberately, so it requires
 * the same permission as editing overlays — whoever draws symbols decides the
 * edition — and the decision is audited.
 */

export function getSymbolCatalog(access: AccessContext): SymbolCatalog {
  requirePermission(access, 'overlay.read');
  return symbolCatalogStore.catalog();
}

export function setApp6Edition(access: AccessContext, input: unknown): SymbolCatalog {
  requirePermission(access, 'overlay.edit');

  const body = (input ?? {}) as { edition?: unknown };
  if (!('edition' in body)) {
    throw validationError([{ field: 'edition', message: 'Provide "edition": "<edition string>" or "edition": null to leave the gate closed.' }]);
  }
  if (body.edition !== null && (typeof body.edition !== 'string' || body.edition.trim().length === 0)) {
    throw validationError([{ field: 'edition', message: 'Must be a non-empty edition string, or null.' }]);
  }

  symbolCatalogStore.setEdition(body.edition === null ? null : (body.edition as string));
  return symbolCatalogStore.catalog();
}

export function validateSidc(access: AccessContext, input: unknown): SidcValidation {
  requirePermission(access, 'overlay.read');

  const body = (input ?? {}) as { sidc?: unknown };
  if (typeof body.sidc !== 'string' || body.sidc.trim().length === 0) {
    throw validationError([{ field: 'sidc', message: 'A SIDC string is required.' }]);
  }
  return symbolCatalogStore.validateSidc(body.sidc.trim());
}

const AFFILIATIONS = ['friend', 'hostile', 'neutral', 'unknown'] as const;
const STATUSES = ['present', 'planned', 'anticipated'] as const;

export function encodeSidc(access: AccessContext, input: unknown): SidcEncodeResult {
  requirePermission(access, 'overlay.read');

  const body = (input ?? {}) as Partial<SidcEncodeRequest>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.affiliation !== 'string' || !AFFILIATIONS.includes(body.affiliation as Affiliation)) {
    errors.push({ field: 'affiliation', message: `Must be one of ${AFFILIATIONS.join(', ')}.` });
  }
  if (body.status !== undefined && !STATUSES.includes(body.status as SymbolStatus)) {
    errors.push({ field: 'status', message: `Must be one of ${STATUSES.join(', ')}.` });
  }
  if (typeof body.function_id !== 'string' || !/^[0-9]{1,6}$/.test(body.function_id)) {
    errors.push({ field: 'function_id', message: 'Must be 1–6 digits.' });
  }
  if (body.echelon !== undefined && (typeof body.echelon !== 'string' || body.echelon.length > 1)) {
    errors.push({ field: 'echelon', message: 'Must be a single character, or omitted.' });
  }
  if (errors.length > 0) throw validationError(errors);

  if (!symbolCatalogStore.catalog().app6_available) {
    // Encoding mints a code that claims an edition; that requires the gate open.
    throw validationError([
      {
        field: 'affiliation',
        message:
          'The APP-6 edition/profile has not been agreed, so a SIDC cannot be encoded (plan D-05). Open the gate via PUT /symbols/app6-edition first.',
      },
    ]);
  }

  const status = (body.status ?? 'present') as SymbolStatus;
  const echelon = body.echelon ?? '-';
  const sidc = symbolCatalogStore.encodeSidc({
    affiliation: body.affiliation as Affiliation,
    status,
    echelon,
    function_id: body.function_id!,
  });

  return {
    sidc,
    fields: { affiliation: body.affiliation as Affiliation, status, echelon, function_id: body.function_id! },
  };
}

export function validateCatalog(access: AccessContext, input: unknown): CatalogValidation {
  requirePermission(access, 'overlay.read');

  const body = (input ?? {}) as { entries?: unknown };
  if (!Array.isArray(body.entries)) {
    throw validationError([{ field: 'entries', message: 'An array of catalog entries is required.' }]);
  }
  const errors: Array<{ field: string; message: string }> = [];
  const entries: CatalogEntry[] = [];
  body.entries.forEach((raw, i) => {
    const e = (raw ?? {}) as Partial<CatalogEntry>;
    if (typeof e.id !== 'string' || e.id.trim().length === 0) {
      errors.push({ field: `entries[${i}].id`, message: 'An id is required.' });
    }
    if (typeof e.sidc !== 'string' || e.sidc.trim().length === 0) {
      errors.push({ field: `entries[${i}].sidc`, message: 'A sidc is required.' });
    }
    if (typeof e.id === 'string' && typeof e.sidc === 'string') {
      entries.push({ id: e.id, label: typeof e.label === 'string' ? e.label : e.id, sidc: e.sidc });
    }
  });
  if (errors.length > 0) throw validationError(errors);

  return symbolCatalogStore.validateCatalog(entries);
}