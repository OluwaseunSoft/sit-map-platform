import type { OverlayCreate, OverlayLayer, OverlayObject, OverlayObjectCreate } from '../domain.ts';

/**
 * Overlay layer store.
 *
 * An overlay layer is a user-created container of drawing objects, separate from
 * a report's handling layer. The two separation rules the plan fixes are enforced
 * here: visibility is a display flag that never deletes objects, and objects are
 * independent so one can be deleted without touching the others.
 *
 * In-memory placeholder pending the Gate G1 data-store decision.
 */

let layerCounter = 0;
let objectCounter = 0;

function nextLayerId(): string {
  layerCounter += 1;
  return `ovl_${layerCounter.toString(16).padStart(24, '0')}`;
}
function nextObjectId(): string {
  objectCounter += 1;
  return `obj_${objectCounter.toString(16).padStart(24, '0')}`;
}

export class OverlayStore {
  private readonly layers = new Map<string, OverlayLayer>();

  create(input: OverlayCreate, owner: string, now = new Date().toISOString()): OverlayLayer {
    const layer: OverlayLayer = {
      id: nextLayerId(),
      name: input.name,
      visible: input.visible ?? true,
      owner,
      objects: [],
      created_at: now,
    };
    this.layers.set(layer.id, layer);
    return structuredClone(layer);
  }

  get(id: string): OverlayLayer | undefined {
    const l = this.layers.get(id);
    return l ? structuredClone(l) : undefined;
  }

  list(owner: string): OverlayLayer[] {
    return [...this.layers.values()]
      .filter((l) => l.owner === owner)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((l) => structuredClone(l));
  }

  update(id: string, patch: { name?: string; visible?: boolean }): OverlayLayer | undefined {
    const layer = this.layers.get(id);
    if (!layer) return undefined;
    const updated: OverlayLayer = {
      ...layer,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.visible !== undefined ? { visible: patch.visible } : {}),
    };
    this.layers.set(id, updated);
    return structuredClone(updated);
  }

  addObject(id: string, input: OverlayObjectCreate, now = new Date().toISOString()): OverlayLayer | undefined {
    const layer = this.layers.get(id);
    if (!layer) return undefined;
    const object: OverlayObject = {
      id: nextObjectId(),
      kind: input.kind,
      positions: input.positions ?? [],
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.sidc !== undefined ? { sidc: input.sidc } : {}),
      ...(input.preset_id !== undefined ? { preset_id: input.preset_id } : {}),
      ...(input.label !== undefined ? { label: input.label } : {}),
      created_at: now,
    };
    const updated: OverlayLayer = { ...layer, objects: [...layer.objects, object] };
    this.layers.set(id, updated);
    return structuredClone(updated);
  }

  /** Delete one object. Returns undefined if the layer or the object is absent. */
  deleteObject(id: string, objectId: string): OverlayLayer | undefined {
    const layer = this.layers.get(id);
    if (!layer) return undefined;
    if (!layer.objects.some((o) => o.id === objectId)) return undefined;
    const updated: OverlayLayer = { ...layer, objects: layer.objects.filter((o) => o.id !== objectId) };
    this.layers.set(id, updated);
    return structuredClone(updated);
  }
}

export const overlayStore = new OverlayStore();
