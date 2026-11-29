import type { Place, PlaceResolution } from '../domain.ts';

/**
 * Place directory (gazetteer).
 *
 * The plan says a town anchor may be suggested "from a local place directory",
 * and that accepting the suggestion is an explicit authorized action. This store
 * is that directory: a local, owner-supplied index of places. It deliberately
 * does **not** invent coordinates — resolution searches only what has been
 * registered, and ambiguity is reported as ambiguity rather than silently
 * picking the first match.
 *
 * In-memory placeholder pending the Gate G1 data-store decision; the owner-server
 * target loads this from a local dataset.
 */

let counter = 0;

function nextId(): string {
  counter += 1;
  return `plc_${counter.toString(16).padStart(24, '0')}`;
}

/** Normalise a name for comparison: lower-case, strip diacritics/punctuation. */
function normalise(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Great-circle distance in metres, for "nearby" grouping. */
export function haversineMetres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export class PlaceStore {
  private readonly places = new Map<string, Place>();

  /** Register a place. Used to load the owner's local dataset. */
  register(input: Omit<Place, 'id'>, id = nextId()): Place {
    const place: Place = { id, ...input };
    this.places.set(place.id, place);
    return structuredClone(place);
  }

  get(id: string): Place | undefined {
    const p = this.places.get(id);
    return p ? structuredClone(p) : undefined;
  }

  list(): Place[] {
    return [...this.places.values()].map((p) => structuredClone(p));
  }

  /**
   * Resolve a free-text or partial place name. Returns every match plus an
   * explicit `ambiguous` flag. An optional country narrows the search.
   *
   * Resolution is deliberately conservative: a query that matches nothing
   * returns `matches: []` with a note, never a fabricated nearest guess.
   */
  resolve(query: string, country?: string): PlaceResolution {
    const notes: string[] = [];
    const q = normalise(query ?? '');
    if (q.length === 0) {
      return {
        query: query ?? '',
        matches: [],
        ambiguous: false,
        notes: ['An empty query matches nothing; provide a place name to search.'],
      };
    }

    const countryNorm = country ? normalise(country) : undefined;
    const pool = this.list().filter((p) => !countryNorm || normalise(p.country) === countryNorm);
    if (countryNorm && pool.length === 0) {
      notes.push(`No places are registered for country "${country}".`);
    }

    const exact: Place[] = [];
    const prefix: Place[] = [];
    for (const p of pool) {
      const names = [p.name, ...p.aliases].map(normalise);
      if (names.includes(q)) {
        exact.push(p);
      } else if (names.some((n) => n.startsWith(q))) {
        prefix.push(p);
      }
    }

    const matches = exact.length > 0 ? exact : prefix;
    if (matches.length === 0) {
      notes.push(
        'No matching place is registered in this directory. Register the place, or anchor the report explicitly with coordinates and a basis note.',
      );
    } else if (matches.length > 1) {
      notes.push(
        `${matches.length} places match; choose one explicitly. Accepting town coordinates is an authorized action and the incident site may still be unknown.`,
      );
    } else {
      notes.push('One place matched. Accepting its coordinates is an explicit action, not an automatic resolution.');
    }

    return {
      query: query ?? '',
      matches,
      ambiguous: matches.length > 1,
      notes,
    };
  }
}

export const placeStore = new PlaceStore();

/**
 * A small seed directory, enough to make the resolution path real and testable.
 * The owner replaces this with their local dataset; the code path is identical.
 */
function seed(): void {
  const places: Array<Omit<Place, 'id'>> = [
    { name: 'Tripoli', aliases: ['Tarabulus', 'Ṭarābulus'], country: 'Libya', region: 'Tripoli', latitude: 32.8872, longitude: 13.1913, precision_m: 5000 },
    { name: 'Benghazi', aliases: ['Bengasi', 'Benghasi'], country: 'Libya', region: 'Benghazi', latitude: 32.1167, longitude: 20.0667, precision_m: 5000 },
    { name: 'Misrata', aliases: ['Misurata'], country: 'Libya', region: 'Misrata', latitude: 32.3754, longitude: 15.0925, precision_m: 5000 },
    { name: 'Sabha', aliases: ['Sabah', 'Sebha'], country: 'Libya', region: 'Sabha', latitude: 27.0377, longitude: 14.4283, precision_m: 8000 },
    { name: 'Zawiya', aliases: ['Az Zawiyah'], country: 'Libya', region: 'Zawiya', latitude: 32.7561, longitude: 12.7275, precision_m: 5000 },
    { name: 'Sirte', aliases: ['Surt'], country: 'Libya', region: 'Sirte', latitude: 31.1994, longitude: 16.5887, precision_m: 5000 },
    { name: 'Tobruk', aliases: ['Tubruq'], country: 'Libya', region: 'Butnan', latitude: 32.0892, longitude: 23.9539, precision_m: 5000 },
    { name: 'Derna', aliases: ['Darnah'], country: 'Libya', region: 'Derna', latitude: 32.7673, longitude: 22.6366, precision_m: 5000 },
    { name: 'Sabratha', aliases: ['Sabratah'], country: 'Libya', region: 'Zawiya', latitude: 32.7933, longitude: 12.4886, precision_m: 5000 },
    { name: 'Gharyan', aliases: ['Gharian'], country: 'Libya', region: 'Jabal al Gharbi', latitude: 32.1725, longitude: 13.02, precision_m: 5000 },
    { name: 'Khoms', aliases: ['Al Khums', 'Homs'], country: 'Libya', region: 'Murqub', latitude: 32.6486, longitude: 14.2619, precision_m: 5000 },
    { name: 'Ubari', aliases: ['Awbari'], country: 'Libya', region: 'Wadi al Hayaa', latitude: 26.5903, longitude: 12.7789, precision_m: 8000 },
  ];
  for (const p of places) placeStore.register(p);
}

seed();