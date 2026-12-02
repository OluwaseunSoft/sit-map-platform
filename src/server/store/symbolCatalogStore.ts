import type {
  Affiliation,
  App6Decision,
  CatalogEntry,
  CatalogValidation,
  SidcValidation,
  SymbolCatalog,
  SymbolPreset,
  SymbolStatus,
  ValidatedSymbolCatalog,
} from '../domain.ts';

/**
 * Symbol catalog (WS-05).
 *
 * The plan draws a hard line (D3, D-05, R-03): basic presets are fine, but full
 * APP-6 symbols are **gated** on agreeing an edition/profile and validating a
 * catalog. This store keeps that gate explicit and testable rather than
 * pretending certification. The gate opens only after a ratified decision and
 * a non-empty, structurally valid catalog are both recorded.
 *
 * Editable at runtime through the catalog endpoint so the gate can be opened
 * when the decision is made — the decision is configuration, not code.
 */

const PRESETS: SymbolPreset[] = [
  { id: 'preset_infantry', label: 'Infantry unit', category: 'unit', affiliation: 'friend', app6_certified: false },
  { id: 'preset_armour', label: 'Armour unit', category: 'unit', affiliation: 'friend', app6_certified: false },
  { id: 'preset_unknown_unit', label: 'Unidentified unit', category: 'unit', affiliation: 'unknown', app6_certified: false },
  { id: 'preset_vehicle', label: 'Vehicle', category: 'equipment', affiliation: 'unknown', app6_certified: false },
  { id: 'preset_checkpoint', label: 'Checkpoint', category: 'installation', affiliation: 'friend', app6_certified: false },
  { id: 'preset_incident', label: 'Incident location', category: 'activity', affiliation: 'unknown', app6_certified: false },
];

const LIMITATIONS = [
  'These are basic presets, not APP-6 symbols. Basic presets do not constitute APP-6 certification.',
  'APP-6 remains Planned until an edition/profile is ratified and a non-empty catalog is validated; structural validation does not claim APP-6 certification.',
  'A preset never carries a SIDC code, so a preset cannot be mistaken for a certified symbol.',
];

const AFFILIATIONS: Affiliation[] = ['friend', 'hostile', 'neutral', 'unknown'];

/** APP-6 affiliation field values (a subset) → our affiliation vocabulary. */
const SIDC_AFFILIATION: Record<string, Affiliation> = {
  '3': 'friend',
  '6': 'hostile',
  '4': 'neutral',
  '1': 'unknown',
  '2': 'unknown',
};

const SIDC_STATUS: Record<string, SymbolStatus> = {
  P: 'present',
  A: 'planned',
  F: 'anticipated',
};

export class SymbolCatalogStore {
  private app6Decision: App6Decision | null = null;
  private validatedCatalog: ValidatedSymbolCatalog | null = null;

  setDecision(decision: App6Decision | null): void {
    if (JSON.stringify(this.app6Decision) !== JSON.stringify(decision)) {
      this.validatedCatalog = null;
    }
    this.app6Decision = decision ? structuredClone(decision) : null;
  }

  catalog(): SymbolCatalog {
    const decided = this.app6Decision !== null;
    const catalogValidated = decided && this.validatedCatalog !== null;
    return {
      app6_edition: this.app6Decision?.edition ?? null,
      app6_profile: this.app6Decision?.profile ?? null,
      app6_ratified_by: this.app6Decision?.ratified_by ?? null,
      app6_ratified_on: this.app6Decision?.ratified_on ?? null,
      app6_modifier_set: this.app6Decision ? [...this.app6Decision.modifier_set] : [],
      app6_decided: decided,
      app6_catalog_validated: catalogValidated,
      app6_available: decided && catalogValidated,
      catalog: catalogValidated ? structuredClone(this.validatedCatalog) : null,
      presets: PRESETS.map((p) => ({ ...p })),
      limitations: LIMITATIONS,
    };
  }

  private validateSidcShape(sidc: string): string | undefined {
    if (!/^[0-9]{10,20}[A-Za-z0-9-]{0,10}$/.test(sidc) || sidc.length < 15) {
      return 'A SIDC is at least 15 alphanumeric characters beginning with 10 digits.';
    }
    return undefined;
  }

  /**
   * Validate a SIDC only when it is present in the validated catalog for the
   * ratified edition/profile. Shape checks alone are never certification.
   */
  validateSidc(sidc: string): SidcValidation {
    const shapeError = this.validateSidcShape(sidc);
    if (shapeError) return { sidc, valid: false, reason: shapeError };
    if (!this.app6Decision) {
      return {
        sidc,
        valid: false,
        reason: 'The APP-6 edition/profile has not been ratified (plan D-05). Structural shape is not certification.',
      };
    }
    if (!this.validatedCatalog) {
      return { sidc, valid: false, reason: 'No validated catalog is available for the ratified edition/profile.' };
    }
    if (!this.validatedCatalog.entries.some((entry) => entry.sidc === sidc)) {
      return { sidc, valid: false, reason: 'The SIDC is not present in the validated catalog.' };
    }
    const affiliation = SIDC_AFFILIATION[sidc[1]] ?? 'unknown';
    // The scheme prefix is 10 digits, so the letter status field sits at index
    // 10 — after the prefix, inside the allowed tail.
    const status = SIDC_STATUS[sidc[10]] ?? 'present';
    if (!AFFILIATIONS.includes(affiliation)) {
      return { sidc, valid: false, reason: 'Unrecognised affiliation field.' };
    }
    return { sidc, valid: true, decoded: { affiliation, status } };
  }

  /**
   * Encode APP-6 fields into a SIDC only when the generated code is present in
   * the validated catalog. A merely well-formed generated code is not enough.
   */
  encodeSidc(fields: {
    affiliation: Affiliation;
    status: SymbolStatus;
    echelon: string;
    function_id: string;
  }): string {
    if (!this.catalog().app6_available) {
      throw new Error('app6_gate_closed');
    }
    const aff = Object.entries(SIDC_AFFILIATION).find(([, v]) => v === fields.affiliation)?.[0] ?? '1';
    const stat = Object.entries(SIDC_STATUS).find(([, v]) => v === fields.status)?.[0] ?? 'P';
    // A 10-digit scheme prefix with the affiliation at index 1, then the letter
    // status at index 10 (matching the decoder), the echelon, and the
    // function/entity id. This keeps encode and decode a true round trip.
    const prefix = `1${aff}03100012`; // 10 digits: index 0 and 1 are fixed/affiliation
    const echelon = fields.echelon.padEnd(1, '-');
    const fn = fields.function_id.padStart(6, '0');
    const sidc = `${prefix}${stat}${echelon}${fn}`;
    if (!this.validatedCatalog?.entries.some((entry) => entry.sidc === sidc)) {
      throw new Error('sidc_not_in_catalog');
    }
    return sidc;
  }

  /**
   * Validate and atomically activate a candidate catalog. This is a structural
   * check only; it does not assert conformance to an authoritative APP-6 source.
   */
  validateCatalog(candidate: ValidatedSymbolCatalog): CatalogValidation {
    const idCounts = new Map<string, number>();
    const sidcCounts = new Map<string, number>();
    for (const entry of candidate.entries) {
      idCounts.set(entry.id, (idCounts.get(entry.id) ?? 0) + 1);
      const normalizedSidc = entry.sidc.toUpperCase();
      sidcCounts.set(normalizedSidc, (sidcCounts.get(normalizedSidc) ?? 0) + 1);
    }

    const decisionError = this.app6Decision
      ? undefined
      : 'The APP-6 edition/profile must be ratified before a catalog can be validated.';
    const results = candidate.entries.map((entry) => {
      const reasons = [
        this.validateSidcShape(entry.sidc),
        idCounts.get(entry.id)! > 1 ? 'Catalog entry ids must be unique.' : undefined,
        sidcCounts.get(entry.sidc.toUpperCase())! > 1 ? 'SIDCs must be unique in the catalog.' : undefined,
        decisionError,
      ].filter((reason): reason is string => reason !== undefined);
      return { id: entry.id, valid: reasons.length === 0, ...(reasons.length ? { reason: reasons.join(' ') } : {}) };
    });
    const validCount = results.filter((r) => r.valid).length;
    const candidateValid = candidate.entries.length > 0 && validCount === candidate.entries.length;
    if (candidateValid) {
      this.validatedCatalog = structuredClone(candidate);
    }
    const state = this.catalog();
    return {
      entries: results,
      valid_count: validCount,
      invalid_count: results.length - validCount,
      candidate_valid: candidateValid,
      catalog_validated: state.app6_catalog_validated,
      app6_available: state.app6_available,
    };
  }
}

export const symbolCatalogStore = new SymbolCatalogStore();