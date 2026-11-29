import type { AccessContext, Settings, SettingsCategory } from '../domain.ts';
import { notFound, permissionDenied, validationError } from '../http/errors.ts';
import { settingsStore } from '../store/settingsStore.ts';
import { requirePermission } from './access.ts';

/**
 * Settings context.
 *
 * Field availability depends on permissions: a field whose required permission
 * the caller lacks is omitted on read (its absence is not a value) and refused
 * on write with a typed denial rather than a silent partial update.
 */

function resolveCategory(category: string): SettingsCategory {
  if (!settingsStore.hasCategory(category)) {
    throw notFound(`No settings category named "${category}".`);
  }
  return category;
}

export function getSettings(access: AccessContext, category: string): Settings {
  requirePermission(access, settingsStore.requiredReadPermission());
  const c = resolveCategory(category);

  const visible = settingsStore.visibleFields(c, access.permissions);
  const all = settingsStore.read(c);
  const values: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(all)) {
    if (visible.has(name)) values[name] = value;
  }
  return { category: c, values };
}

export function updateSettings(access: AccessContext, category: string, input: unknown): Settings {
  requirePermission(access, settingsStore.requiredWritePermission());
  const c = resolveCategory(category);

  const body = input as { values?: Record<string, unknown> };
  if (!body || typeof body.values !== 'object' || body.values === null || Array.isArray(body.values)) {
    throw validationError([{ field: 'values', message: 'An object of settings is required.' }]);
  }

  const known = settingsStore.knownFields(c);
  const visible = settingsStore.visibleFields(c, access.permissions);

  const errors: Array<{ field: string; message: string }> = [];
  for (const name of Object.keys(body.values)) {
    if (!known.has(name)) {
      errors.push({ field: `values.${name}`, message: 'Not a recognised setting in this category.' });
    }
  }
  if (errors.length > 0) throw validationError(errors);

  // A write to a field the caller cannot see is a typed denial, never silent.
  for (const name of Object.keys(body.values)) {
    if (!visible.has(name)) {
      throw permissionDenied(`This role may not change the setting "${name}".`);
    }
  }

  const updated = settingsStore.write(c, body.values);

  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(updated)) {
    if (visible.has(name)) result[name] = value;
  }
  return { category: c, values: result };
}