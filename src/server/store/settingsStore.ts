import type { SettingsCategory } from '../domain.ts';

/**
 * Settings store.
 *
 * Settings are configuration, not operational data: changing them never alters
 * report scope, classification or approvals. Each field may declare a permission
 * it `requires`; a caller lacking that permission does not see the field on read
 * and cannot write it. Field availability therefore depends on permissions, as
 * the programme plan requires (Settings endpoints).
 *
 * In-memory placeholder; the owner-server target persists this as configuration.
 */

interface FieldDef {
  /** Permission required to see and write this field. Undefined = visible to any reader. */
  requires?: string;
  default: unknown;
}

interface CategoryDef {
  fields: Record<string, FieldDef>;
}

const CATEGORIES: Record<SettingsCategory, CategoryDef> = {
  display: {
    fields: {
      // LTR base direction and right alignment are independent settings (plan D6).
      base_direction: { default: 'ltr' },
      alignment: { default: 'right' },
      language: { default: 'en' },
    },
  },
  intake_rules: {
    fields: {
      require_basis_note: { default: true },
      duplicate_check: { default: true },
      default_classification: { requires: 'report.read', default: 'INTERNAL' },
    },
  },
  ai_policy_visibility: {
    fields: {
      show_destinations: { requires: 'ai.policy.read', default: false },
      show_model_names: { requires: 'ai.policy.read', default: false },
    },
  },
};

const REQUIRED_READ_PERMISSION = 'settings.read';
const REQUIRED_WRITE_PERMISSION = 'settings.write';

export class SettingsStore {
  private readonly values = new Map<SettingsCategory, Record<string, unknown>>();

  constructor() {
    for (const [category, def] of Object.entries(CATEGORIES) as Array<[SettingsCategory, CategoryDef]>) {
      const seed: Record<string, unknown> = {};
      for (const [name, field] of Object.entries(def.fields)) seed[name] = field.default;
      this.values.set(category, seed);
    }
  }

  hasCategory(category: string): category is SettingsCategory {
    return Object.prototype.hasOwnProperty.call(CATEGORIES, category);
  }

  /** Fields the caller may see, filtered by the field's required permission. */
  visibleFields(category: SettingsCategory, permissions: string[]): Set<string> {
    const def = CATEGORIES[category];
    return new Set(
      Object.entries(def.fields)
        .filter(([, field]) => !field.requires || permissions.includes(field.requires))
        .map(([name]) => name),
    );
  }

  knownFields(category: SettingsCategory): Set<string> {
    return new Set(Object.keys(CATEGORIES[category].fields));
  }

  read(category: SettingsCategory): Record<string, unknown> {
    return { ...this.values.get(category)! };
  }

  write(category: SettingsCategory, patch: Record<string, unknown>): Record<string, unknown> {
    const current = this.values.get(category)!;
    const updated = { ...current, ...patch };
    this.values.set(category, updated);
    return { ...updated };
  }

  requiredReadPermission(): string {
    return REQUIRED_READ_PERMISSION;
  }

  requiredWritePermission(): string {
    return REQUIRED_WRITE_PERMISSION;
  }
}

export const settingsStore = new SettingsStore();