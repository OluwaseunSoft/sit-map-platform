import type { AccessContext, Classification, PrincipalView, Role } from '../domain.ts';
import { conflict, notFound, validationError } from '../http/errors.ts';
import {
  KNOWN_CLEARANCES,
  KNOWN_PERMISSIONS,
  accessStore,
} from '../store/accessStore.ts';
import { requirePermission } from './access.ts';

/**
 * Access administration context (WS-03).
 *
 * Users, roles and permissions are configuration, so reading them requires
 * `access.read` and changing them requires `access.write` — neither is implied
 * by holding a role. The store is the single source of authorisation: a change
 * here takes effect on the affected principal's next call, because `resolveToken`
 * re-reads the store rather than trusting the token's claims.
 *
 * Identity itself (authentication) is delegated in production (ADR-02); this
 * surface governs *authorisation* — membership, permissions, clearance, layer
 * scope — which is what SitMap owns.
 */

export function listPrincipals(access: AccessContext): PrincipalView[] {
  requirePermission(access, 'access.read');
  return accessStore.list();
}

export function listRoles(access: AccessContext): Role[] {
  requirePermission(access, 'access.read');
  return accessStore.listRoles();
}

export function getPrincipal(access: AccessContext, id: string): PrincipalView {
  requirePermission(access, 'access.read');
  const all = accessStore.list();
  const found = all.find((p) => p.id === id);
  if (!found) throw notFound('No principal with that identifier.');
  return found;
}

function validatePermissions(permissions: unknown, field: string): string[] {
  if (!Array.isArray(permissions)) {
    throw validationError([{ field, message: 'Must be an array of permission names.' }]);
  }
  const unknown = permissions.filter(
    (p) => typeof p !== 'string' || !(KNOWN_PERMISSIONS as readonly string[]).includes(p),
  );
  if (unknown.length > 0) {
    throw validationError([
      { field, message: `Unknown permission(s): ${unknown.map((u) => String(u)).join(', ')}.` },
    ]);
  }
  return permissions as string[];
}

function validateLayers(layers: unknown): string[] {
  if (!Array.isArray(layers) || layers.some((l) => typeof l !== 'string' || l.trim().length === 0)) {
    throw validationError([{ field: 'allowed_layers', message: 'Must be an array of non-empty layer names.' }]);
  }
  return layers as string[];
}

function validateClearance(clearance: unknown): Classification {
  if (!KNOWN_CLEARANCES.includes(clearance as Classification)) {
    throw validationError([
      { field: 'clearance', message: `Must be one of ${KNOWN_CLEARANCES.join(', ')}.` },
    ]);
  }
  return clearance as Classification;
}

export function createPrincipal(access: AccessContext, input: unknown): PrincipalView {
  requirePermission(access, 'access.write');
  const body = (input ?? {}) as {
    id?: unknown;
    display_name?: unknown;
    roles?: unknown;
    clearance?: unknown;
    allowed_layers?: unknown;
    permissions?: unknown;
    org_id?: unknown;
  };

  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.id !== 'string' || !/^usr_[a-z0-9_]+$/.test(body.id)) {
    errors.push({ field: 'id', message: 'Must match ^usr_[a-z0-9_]+$.' });
  }
  if (typeof body.display_name !== 'string' || body.display_name.trim().length === 0) {
    errors.push({ field: 'display_name', message: 'Required.' });
  }
  if (!Array.isArray(body.roles) || body.roles.length === 0 || body.roles.some((r) => typeof r !== 'string')) {
    errors.push({ field: 'roles', message: 'At least one role name is required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const roleNames = body.roles as string[];
  const unknownRole = roleNames.find((r) => !accessStore.hasRole(r));
  if (unknownRole) {
    throw validationError([{ field: 'roles', message: `Unknown role: ${unknownRole}.` }]);
  }

  const created = accessStore.create({
    id: body.id as string,
    display_name: body.display_name as string,
    roles: roleNames,
    clearance: validateClearance(body.clearance),
    allowed_layers: validateLayers(body.allowed_layers),
    permissions: validatePermissions(body.permissions, 'permissions'),
    ...(typeof body.org_id === 'string' ? { org_id: body.org_id } : {}),
  });
  if (!created) throw conflict('A principal with that identifier already exists.');
  return created;
}

export function updatePrincipal(
  access: AccessContext,
  actorId: string,
  id: string,
  input: unknown,
): PrincipalView {
  requirePermission(access, 'access.write');
  const body = (input ?? {}) as {
    display_name?: unknown;
    roles?: unknown;
    active?: unknown;
    clearance?: unknown;
    allowed_layers?: unknown;
    permissions?: unknown;
  };

  const errors: Array<{ field: string; message: string }> = [];
  if (body.display_name !== undefined && (typeof body.display_name !== 'string' || body.display_name.trim().length === 0)) {
    errors.push({ field: 'display_name', message: 'Must not be empty.' });
  }
  if (body.active !== undefined && typeof body.active !== 'boolean') {
    errors.push({ field: 'active', message: 'Must be a boolean.' });
  }
  if (body.roles !== undefined) {
    if (!Array.isArray(body.roles) || body.roles.length === 0 || body.roles.some((r) => typeof r !== 'string')) {
      errors.push({ field: 'roles', message: 'At least one role name is required.' });
    } else {
      const unknownRole = (body.roles as string[]).find((r) => !accessStore.hasRole(r));
      if (unknownRole) errors.push({ field: 'roles', message: `Unknown role: ${unknownRole}.` });
    }
  }
  if (errors.length > 0) throw validationError(errors);

  // An administrator must not be able to lock themselves out by deactivating
  // their own principal: the change is refused rather than silently applied.
  if (id === actorId && body.active === false) {
    throw conflict('A principal cannot deactivate itself.');
  }

  const patch: Parameters<typeof accessStore.updatePrincipal>[1] = {
    ...(typeof body.display_name === 'string' ? { display_name: body.display_name } : {}),
    ...(Array.isArray(body.roles) ? { roles: body.roles as string[] } : {}),
    ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
  };
  const accessPatch: Partial<AccessContext> = {};
  if (body.clearance !== undefined) accessPatch.clearance = validateClearance(body.clearance);
  if (body.allowed_layers !== undefined) accessPatch.allowed_layers = validateLayers(body.allowed_layers);
  if (body.permissions !== undefined) accessPatch.permissions = validatePermissions(body.permissions, 'permissions');
  if (Object.keys(accessPatch).length > 0) patch.access = accessPatch;

  const updated = accessStore.updatePrincipal(id, patch);
  if (!updated) throw notFound('No principal with that identifier.');
  return updated;
}

export function upsertRole(access: AccessContext, name: string, input: unknown): Role {
  requirePermission(access, 'access.write');
  const body = (input ?? {}) as { description?: unknown; permissions?: unknown };

  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.description !== 'string' || body.description.trim().length === 0) {
    errors.push({ field: 'description', message: 'Required.' });
  }
  if (errors.length > 0) throw validationError(errors);

  return accessStore.upsertRole({
    name,
    description: body.description as string,
    permissions: validatePermissions(body.permissions, 'permissions'),
  });
}