import type {
  AccessContext,
  OverlayCreate,
  OverlayLayer,
  OverlayObjectCreate,
  OverlayUpdate,
  Position,
} from '../domain.ts';
import { notFound, validationError } from '../http/errors.ts';
import { overlayStore } from '../store/overlayStore.ts';
import { symbolCatalogStore } from '../store/symbolCatalogStore.ts';
import { requirePermission } from './access.ts';

/**
 * Overlay layers context.
 *
 * An overlay layer is owned by its creator; only the owner can read or change it.
 * This keeps the layer model honest: hiding a layer is a display change, and
 * ownership is not a permission grant — another principal does not gain access
 * by the layer existing.
 */

function ownedOr404(owner: string, id: string): OverlayLayer {
  const layer = overlayStore.get(id);
  // A layer owned by someone else is indistinguishable from a missing one (no oracle).
  if (!layer || layer.owner !== owner) {
    throw notFound('No overlay layer with that identifier is visible in the caller\'s scope.');
  }
  return layer;
}

export function createOverlay(access: AccessContext, owner: string, input: unknown): OverlayLayer {
  requirePermission(access, 'overlay.edit');
  const body = (input ?? {}) as Partial<OverlayCreate>;
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    throw validationError([{ field: 'name', message: 'An overlay layer name is required.' }]);
  }
  if (body.visible !== undefined && typeof body.visible !== 'boolean') {
    throw validationError([{ field: 'visible', message: 'Must be a boolean.' }]);
  }
  return overlayStore.create({ name: body.name, ...(body.visible !== undefined ? { visible: body.visible } : {}) }, owner);
}

export function listOverlays(access: AccessContext, owner: string): OverlayLayer[] {
  requirePermission(access, 'overlay.read');
  return overlayStore.list(owner);
}

export function getOverlay(access: AccessContext, owner: string, id: string): OverlayLayer {
  requirePermission(access, 'overlay.read');
  return ownedOr404(owner, id);
}

export function updateOverlay(access: AccessContext, owner: string, id: string, input: unknown): OverlayLayer {
  requirePermission(access, 'overlay.edit');
  ownedOr404(owner, id);

  const body = (input ?? {}) as Partial<OverlayUpdate>;
  const errors: Array<{ field: string; message: string }> = [];
  if (body.name !== undefined && (typeof body.name !== 'string' || body.name.trim().length === 0)) {
    errors.push({ field: 'name', message: 'If given, a name must not be empty.' });
  }
  if (body.visible !== undefined && typeof body.visible !== 'boolean') {
    errors.push({ field: 'visible', message: 'Must be a boolean.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const updated = overlayStore.update(id, {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.visible !== undefined ? { visible: body.visible } : {}),
  });
  if (!updated) throw notFound('No overlay layer with that identifier.');
  return updated;
}

const OBJECT_KINDS = ['polygon', 'text', 'symbol'] as const;

/**
 * A catalog-backed symbol carries a SIDC supplied ready-made
 * (validated through the APP-6 gate) or encoded here from the same affiliation
 * fields `POST /symbols/encode` accepts. Either way the gate governs it: a symbol
 * cannot be drawn before the edition is agreed, because a drawn symbol is a claim
 * about that edition.
 */
function resolveSymbolSidc(body: Partial<OverlayObjectCreate>): string {
  const explicit = typeof body.sidc === 'string' ? body.sidc.trim() : '';
  if (explicit.length > 0) {
    const result = symbolCatalogStore.validateSidc(explicit);
    if (!result.valid) {
      throw validationError([
        { field: 'sidc', message: result.reason ?? 'The SIDC is not a valid certified symbol.' },
      ]);
    }
    return explicit;
  }
  // No ready-made SIDC: the caller must have supplied the fields to encode one.
  const raw = body as Record<string, unknown>;
  const affiliation = raw.affiliation;
  const function_id = raw.function_id;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof affiliation !== 'string') errors.push({ field: 'affiliation', message: 'Required when no sidc is supplied.' });
  if (typeof function_id !== 'string' || !/^[0-9]{1,6}$/.test(function_id)) {
    errors.push({ field: 'function_id', message: 'Required (1–6 digits) when no sidc is supplied.' });
  }
  if (errors.length > 0) throw validationError(errors);
  if (!symbolCatalogStore.catalog().app6_available) {
    throw validationError([
      {
        field: 'kind',
        message:
          'An APP-6 symbol object requires a ratified APP-6 edition/profile and validated catalog (plan D-05). Use a basic preset while the gate is closed.',
      },
    ]);
  }
  const status = (typeof raw.status === 'string' ? raw.status : 'present') as 'present' | 'planned' | 'anticipated';
  const echelon = typeof raw.echelon === 'string' ? raw.echelon : '-';
  try {
    return symbolCatalogStore.encodeSidc({
      affiliation: affiliation as 'friend' | 'hostile' | 'neutral' | 'unknown',
      status,
      echelon,
      function_id,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'sidc_not_in_catalog') {
      throw validationError([
        { field: 'function_id', message: 'The encoded SIDC is not present in the validated catalog.' },
      ]);
    }
    throw error;
  }
}

export function addOverlayObject(access: AccessContext, owner: string, id: string, input: unknown): OverlayLayer {
  requirePermission(access, 'overlay.edit');
  ownedOr404(owner, id);

  const body = (input ?? {}) as Partial<OverlayObjectCreate>;
  const errors: Array<{ field: string; message: string }> = [];

  if (typeof body.kind !== 'string' || !OBJECT_KINDS.includes(body.kind as (typeof OBJECT_KINDS)[number])) {
    errors.push({ field: 'kind', message: `Must be one of ${OBJECT_KINDS.join(', ')}.` });
  }
  if (body.kind === 'polygon') {
    const positions = body.positions;
    if (!Array.isArray(positions) || positions.length < 3) {
      errors.push({ field: 'positions', message: 'A polygon requires at least three positions.' });
    } else {
      positions.forEach((p, i) => {
        if (
          typeof p.latitude !== 'number' || p.latitude < -90 || p.latitude > 90 ||
          typeof p.longitude !== 'number' || p.longitude < -180 || p.longitude > 180
        ) {
          errors.push({ field: `positions[${i}]`, message: 'A position needs a valid latitude and longitude.' });
        }
      });
    }
  }
  if (body.kind === 'text' && (typeof body.text !== 'string' || body.text.trim().length === 0)) {
    errors.push({ field: 'text', message: 'A text object requires label text.' });
  }
  if (body.kind === 'symbol') {
    const positions = body.positions;
    if (!Array.isArray(positions) || positions.length !== 1) {
      errors.push({ field: 'positions', message: 'A symbol object requires exactly one position.' });
    } else {
      const p = positions[0];
      if (
        typeof p.latitude !== 'number' || p.latitude < -90 || p.latitude > 90 ||
        typeof p.longitude !== 'number' || p.longitude < -180 || p.longitude > 180
      ) {
        errors.push({ field: 'positions[0]', message: 'A position needs a valid latitude and longitude.' });
      }
    }
  }
  if (errors.length > 0) throw validationError(errors);

  // Encoding/validating the SIDC can itself raise a typed validation error, so it
  // runs only after the shape checks pass.
  const preset = body.preset_id === undefined ? undefined
    : symbolCatalogStore.catalog().presets.find((entry) => entry.id === body.preset_id);
  if (body.preset_id !== undefined) {
    const sidcFields = ['sidc', 'affiliation', 'status', 'echelon', 'function_id'];
    if (body.kind !== 'symbol' || !preset || sidcFields.some((key) => Object.hasOwn(body, key))) {
      throw validationError([{ field: 'preset_id', message: 'Choose a known symbol preset without SIDC or encoding fields.' }]);
    }
  }
  const sidc = body.kind === 'symbol' && !preset ? resolveSymbolSidc(body) : undefined;
  const label = body.label ?? preset?.label;

  const updated = overlayStore.addObject(id, {
    kind: body.kind!,
    ...(body.positions ? { positions: body.positions as Position[] } : {}),
    ...(body.text !== undefined ? { text: body.text } : {}),
    ...(sidc !== undefined ? { sidc } : {}),
    ...(preset ? { preset_id: preset.id } : {}),
    ...(label !== undefined ? { label } : {}),
  });
  if (!updated) throw notFound('No overlay layer with that identifier.');
  return updated;
}

export function deleteOverlayObject(access: AccessContext, owner: string, id: string, objectId: string): OverlayLayer {
  requirePermission(access, 'overlay.edit');
  ownedOr404(owner, id);
  const updated = overlayStore.deleteObject(id, objectId);
  if (!updated) throw notFound('No such object in that overlay layer.');
  return updated;
}
