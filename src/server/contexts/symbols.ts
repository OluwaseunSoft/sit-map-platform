import type {
  AccessContext,
  Affiliation,
  App6Decision,
  CatalogValidation,
  CatalogEntry,
  SidcEncodeRequest,
  SidcEncodeResult,
  SidcValidation,
  SymbolCatalog,
  SymbolStatus,
  ValidatedSymbolCatalog,
} from '../domain.ts';
import { validationError } from '../http/errors.ts';
import { symbolCatalogStore } from '../store/symbolCatalogStore.ts';
import { requirePermission } from './access.ts';

/**
 * Symbol catalog context (WS-05).
 *
 * Reading the catalog is open to any reader. Ratification and catalog
 * activation are administrative decisions and require the dedicated
 * `symbols.manage` permission.
 */

export function getSymbolCatalog(access: AccessContext): SymbolCatalog {
  requirePermission(access, 'overlay.read');
  return symbolCatalogStore.catalog();
}

export function setApp6Edition(access: AccessContext, input: unknown): SymbolCatalog {
  requirePermission(access, 'symbols.manage');

  const body = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  if (!('edition' in body)) {
    throw validationError([{ field: 'edition', message: 'Provide a ratified edition string, or null to withdraw the decision.' }]);
  }
  if (body.edition === null) {
    symbolCatalogStore.setDecision(null);
    return symbolCatalogStore.catalog();
  }

  const errors: Array<{ field: string; message: string }> = [];
  const requiredText = (field: string): string => {
    const value = body[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      errors.push({ field, message: 'A non-empty value is required.' });
      return '';
    }
    return value.trim();
  };
  const edition = requiredText('edition');
  const profile = requiredText('profile');
  const ratifiedBy = requiredText('ratified_by');
  const ratifiedOn = requiredText('ratified_on');
  const parsedRatificationDate = new Date(`${ratifiedOn}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(ratifiedOn)
    || !Number.isFinite(parsedRatificationDate.getTime())
    || parsedRatificationDate.toISOString().slice(0, 10) !== ratifiedOn
  ) {
    errors.push({ field: 'ratified_on', message: 'Must be a valid calendar date in YYYY-MM-DD format.' });
  }
  const rawModifierSet = body.modifier_set;
  const modifierSet: string[] = [];
  if (!Array.isArray(rawModifierSet)) {
    errors.push({ field: 'modifier_set', message: 'An array of in-scope modifiers is required; use an empty array when none are in scope.' });
  } else {
    rawModifierSet.forEach((value, index) => {
      if (typeof value !== 'string' || value.trim().length === 0) {
        errors.push({ field: `modifier_set[${index}]`, message: 'Must be a non-empty string.' });
      } else {
        modifierSet.push(value.trim());
      }
    });
    if (new Set(modifierSet).size !== modifierSet.length) {
      errors.push({ field: 'modifier_set', message: 'Modifier entries must be unique.' });
    }
  }
  if (errors.length > 0) throw validationError(errors);

  const decision: App6Decision = {
    edition,
    profile,
    ratified_by: ratifiedBy,
    ratified_on: ratifiedOn,
    modifier_set: modifierSet,
  };
  symbolCatalogStore.setDecision(decision);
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
    throw validationError([
      {
        field: 'affiliation',
        message: 'A ratified APP-6 edition/profile and validated catalog are required before SIDC encoding.',
      },
    ]);
  }

  const status = (body.status ?? 'present') as SymbolStatus;
  const echelon = body.echelon ?? '-';
  let sidc: string;
  try {
    sidc = symbolCatalogStore.encodeSidc({
      affiliation: body.affiliation as Affiliation,
      status,
      echelon,
      function_id: body.function_id!,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'sidc_not_in_catalog') {
      throw validationError([{
        field: 'function_id',
        message: 'The encoded SIDC is not present in the validated catalog.',
      }]);
    }
    throw error;
  }

  return {
    sidc,
    fields: { affiliation: body.affiliation as Affiliation, status, echelon, function_id: body.function_id! },
  };
}

export function validateCatalog(access: AccessContext, input: unknown): CatalogValidation {
  requirePermission(access, 'symbols.manage');

  const body = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const errors: Array<{ field: string; message: string }> = [];
  const requiredText = (field: string): string => {
    const value = body[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      errors.push({ field, message: 'A non-empty value is required.' });
      return '';
    }
    return value.trim();
  };
  const source = requiredText('source');
  const version = requiredText('version');
  const provenance = requiredText('provenance');
  if (!Array.isArray(body.entries) || body.entries.length === 0) {
    errors.push({ field: 'entries', message: 'A non-empty array of catalog entries is required.' });
  }
  const entries: CatalogEntry[] = [];
  if (Array.isArray(body.entries)) body.entries.forEach((raw, i) => {
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as Record<string, unknown>
      : {};
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) {
      errors.push({ field: `entries[${i}].id`, message: 'An id is required.' });
    }
    if (typeof entry.sidc !== 'string' || entry.sidc.trim().length === 0) {
      errors.push({ field: `entries[${i}].sidc`, message: 'A sidc is required.' });
    }
    if (typeof entry.label !== 'undefined' && (typeof entry.label !== 'string' || entry.label.trim().length === 0)) {
      errors.push({ field: `entries[${i}].label`, message: 'Must be a non-empty string when supplied.' });
    }
    if (typeof entry.id === 'string' && typeof entry.sidc === 'string') {
      entries.push({
        id: entry.id.trim(),
        label: typeof entry.label === 'string' ? entry.label.trim() : entry.id.trim(),
        sidc: entry.sidc.trim(),
      });
    }
  });
  if (errors.length > 0) throw validationError(errors);

  const candidate: ValidatedSymbolCatalog = { source, version, provenance, entries };
  return symbolCatalogStore.validateCatalog(candidate);
}