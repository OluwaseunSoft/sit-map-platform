import type { Affiliation, CatalogEntry, CatalogValidation, SidcValidation, SymbolCatalog, SymbolPreset, SymbolStatus } from '../domain.ts';

/**
 * Symbol catalog (WS-05).
 *
 * The plan draws a hard line (D3, D-05, R-03): basic presets are fine, but full
 * APP-6 symbols are **gated** on agreeing an edition/profile and validating a
 * catalog. This store keeps that gate explicit and testable rather than
 * pretending certification. `app6_decided` is the gate: until an edition is
 * agreed, `app6_available` is false and SIDC decoding is unavailable.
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
  'Full APP-6 symbols are gated on agreeing the edition/profile (plan D-05) and validating a catalog; until then SIDC decoding is unavailable.',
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
  private app6Edition: string | null = null;

  setEdition(edition: string | null): void {
    this.app6Edition = edition;
  }

  catalog(): SymbolCatalog {
    const decided = this.app6Edition !== null;
    return {
      app6_edition: this.app6Edition,
      app6_decided: decided,
      app6_available: decided,
      presets: PRESETS.map((p) => ({ ...p })),
      limitations: LIMITATIONS,
    };
  }

  /**
   * Validate a candidate SIDC. Structural validation (length/alphabet) is always
   * available — it is a format check, not certification. Decoding the meaning is
   * available **only** once the APP-6 gate is open, because decoding implies an
   * agreed edition.
   */
  validateSidc(sidc: string): SidcValidation {
    if (!/^[0-9]{10,20}[A-Za-z0-9-]{0,10}$/.test(sidc) || sidc.length < 15) {
      return {
        sidc,
        valid: false,
        reason: 'A SIDC is at least 15 alphanumeric characters beginning with 10 digits.',
      };
    }
    if (!this.catalog().app6_available) {
      return {
        sidc,
        valid: false,
        reason:
          'The APP-6 edition/profile has not been agreed, so a SIDC cannot be validated as a certified symbol (plan D-05). Structural shape is not certification.',
      };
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
   * Encode APP-6 fields into a SIDC. Encoding is available **only once the gate
   * is open** — a produced code is a claim about an agreed edition, so it cannot
   * be minted while the edition is undecided.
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
    return `${prefix}${stat}${echelon}${fn}`;
  }

  /**
   * Validate a candidate catalog against the agreed edition. Structural shape is
   * always checked; semantic validity requires the gate to be open. An empty
   * catalog is not a valid certified catalog while the gate is closed.
   */
  validateCatalog(entries: CatalogEntry[]): CatalogValidation {
    const results = entries.map((entry) => {
      const v = this.validateSidc(entry.sidc);
      return { id: entry.id, valid: v.valid, ...(v.reason ? { reason: v.reason } : {}) };
    });
    const validCount = results.filter((r) => r.valid).length;
    return {
      entries: results,
      valid_count: validCount,
      invalid_count: results.length - validCount,
    };
  }
}

export const symbolCatalogStore = new SymbolCatalogStore();