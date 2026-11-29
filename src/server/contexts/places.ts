import type { AccessContext, Place, PlaceResolution } from '../domain.ts';
import { conflict, notFound, validationError } from '../http/errors.ts';
import { placeStore } from '../store/placeStore.ts';
import { requirePermission } from './access.ts';

/**
 * Place directory context (WS-04, location resolution).
 *
 * The directory is the local gazetteer the plan refers to. Resolving a report to
 * a town means *choosing* a directory entry: this context offers candidates and
 * reports ambiguity, and it never writes coordinates onto a report. That is the
 * separate, authorised `POST /reports/{reportId}/location` action, so a search
 * result can never silently become an incident's position.
 *
 * Reading the directory is open to any reader (it is reference data). Adding an
 * entry changes what future resolutions can find, so it requires the location
 * editing permission and is treated as a configuration change.
 */

export function listPlaces(access: AccessContext, query: Record<string, string | undefined>): Place[] {
  requirePermission(access, 'report.read');
  const all = placeStore.list();
  const country = query.country?.toLowerCase();
  return all
    .filter((p) => (country ? p.country.toLowerCase() === country : true))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getPlace(access: AccessContext, id: string): Place {
  requirePermission(access, 'report.read');
  const place = placeStore.get(id);
  if (!place) throw notFound('No place with that identifier in the directory.');
  return place;
}

/** Resolve a free-text query to candidate directory entries. */
export function resolvePlace(access: AccessContext, query: Record<string, string | undefined>): PlaceResolution {
  requirePermission(access, 'report.read');
  const q = query.q ?? query.name ?? '';
  return placeStore.resolve(q, query.country);
}

export function createPlace(access: AccessContext, input: unknown): Place {
  requirePermission(access, 'location.edit');
  const body = (input ?? {}) as Partial<Place>;

  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    errors.push({ field: 'name', message: 'Required.' });
  }
  if (typeof body.country !== 'string' || body.country.trim().length === 0) {
    errors.push({ field: 'country', message: 'Required.' });
  }
  if (typeof body.latitude !== 'number' || body.latitude < -90 || body.latitude > 90) {
    errors.push({ field: 'latitude', message: 'Must be a valid latitude.' });
  }
  if (typeof body.longitude !== 'number' || body.longitude < -180 || body.longitude > 180) {
    errors.push({ field: 'longitude', message: 'Must be a valid longitude.' });
  }
  if (typeof body.precision_m !== 'number' || body.precision_m <= 0) {
    errors.push({ field: 'precision_m', message: 'A positive default precision is required.' });
  }
  if (body.aliases !== undefined && (!Array.isArray(body.aliases) || body.aliases.some((a) => typeof a !== 'string'))) {
    errors.push({ field: 'aliases', message: 'Must be an array of strings.' });
  }
  if (errors.length > 0) throw validationError(errors);

  // A duplicate name in the same country makes resolution permanently ambiguous;
  // refuse it rather than let the directory accumulate indistinguishable entries.
  const clash = placeStore
    .list()
    .find(
      (p) =>
        p.name.toLowerCase() === (body.name as string).trim().toLowerCase() &&
        p.country.toLowerCase() === (body.country as string).trim().toLowerCase(),
    );
  if (clash) {
    throw conflict(`A place named "${body.name}" already exists in ${body.country}.`);
  }

  return placeStore.register({
    name: (body.name as string).trim(),
    aliases: (body.aliases as string[] | undefined) ?? [],
    country: (body.country as string).trim(),
    latitude: body.latitude as number,
    longitude: body.longitude as number,
    ...(typeof body.region === 'string' ? { region: body.region } : {}),
    precision_m: body.precision_m as number,
  });
}