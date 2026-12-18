import type { AccessContext, Classification } from '../domain.ts';
import { CLASSIFICATION_RANK } from '../domain.ts';
import { classificationDenied, layerScopeDenied, permissionDenied } from '../http/errors.ts';

/**
 * Server-side access enforcement. The UI reflects permissions but never defines
 * them; every boundary (API, retrieval, AI, export) re-checks scope here.
 */

export function requirePermission(access: AccessContext, permission: string): void {
  if (!access.permissions.includes(permission)) {
    throw permissionDenied(`This role lacks the ${permission} permission.`);
  }
}

export function requireLayer(access: AccessContext, layer: string): void {
  if (!access.allowed_layers.includes(layer)) {
    throw layerScopeDenied(`The layer "${layer}" is outside this membership's allowed layers.`);
  }
}

export function requireClearance(access: AccessContext, classification: Classification): void {
  if (CLASSIFICATION_RANK[classification] > CLASSIFICATION_RANK[access.clearance]) {
    throw classificationDenied(
      `Clearance does not cover the ${classification} classification.`,
    );
  }
}

/**
 * A caller may only see reports whose classification they are cleared for and
 * whose layer is within their allowed set.
 */
export function canSeeReport(access: AccessContext, report: {
  handling: { classification: Classification; layer: string };
}): boolean {
  if (CLASSIFICATION_RANK[report.handling.classification] > CLASSIFICATION_RANK[access.clearance]) {
    return false;
  }
  return access.allowed_layers.includes(report.handling.layer);
}