import type { AccessContext, Classification, PrincipalView, Role } from '../domain.ts';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const hashPassword = promisify(scrypt);

/**
 * Access administration store (WS-03).
 *
 * The plan's governance model reads as a set of *configured* roles and
 * principals: an administrator grants membership, permissions, clearance and
 * layer scope, and the server enforces them. This store is the owner of that
 * configuration so it can be read and changed through the API instead of living
 * as a hard-coded table.
 *
 * It holds development credentials and salted password hashes for local
 * self-service accounts so the in-memory slice stays self-contained. In
 * production the credential check delegates to the owner's identity service
 * (ADR-02) and only the *authorisation* half — membership, permissions,
 * clearance, layer scope — lives here.
 */

export interface StoredPrincipal {
  id: string;
  display_name: string;
  roles: string[];
  external_id?: string;
  local_roles?: boolean;
  local_permissions?: boolean;
  active: boolean;
  /** Plaintext is retained only for seeded development principals and admin-created dev accounts. */
  password?: string;
  password_salt?: string;
  password_hash?: string;
  access: AccessContext;
}

const LAYER_DEFAULT = 'training-libya';

function principal(
  id: string,
  display_name: string,
  roles: string[],
  clearance: Classification,
  permissions: string[],
): StoredPrincipal {
  return {
    id,
    display_name,
    roles,
    active: true,
    password: 'dev-password',
    access: { org_id: 'org_training', clearance, allowed_layers: [LAYER_DEFAULT], permissions },
  };
}

/**
 * Default roles. Permissions are grouped by responsibility so a custom role can
 * be composed from them; the enforcement point is `requirePermission`, not the
 * role name, so renaming a role changes nothing about what is allowed.
 */
export const DEFAULT_ROLES: Role[] = [
  {
    name: 'administrator',
    description: 'Configuration and access administration.',
    permissions: [
      'settings.read', 'settings.write', 'access.read', 'access.write',
      'audit.read', 'report.read', 'overlay.read', 'knowledge.read', 'ai.policy.read',
      'symbols.manage',
    ],
  },
  {
    name: 'operator',
    description: 'Report capture, location and overlay authoring.',
    permissions: [
      'report.ingest', 'report.read', 'report.translate', 'location.edit',
      'workflow.run', 'product.generate', 'product.review', 'product.export',
      'collation.run', 'rfi.create', 'rfi.read', 'overlay.read', 'overlay.edit', 'knowledge.read',
      'knowledge.upload',
    ],
  },
  {
    name: 'analyst',
    description: 'Assessment, analysis and product drafting.',
    permissions: [
      'report.read', 'report.translate', 'location.edit', 'assessment.write',
      'workflow.run', 'product.generate', 'product.review', 'product.export',
      'collation.run', 'rfi.create', 'rfi.read', 'rfi.answer',
      'ai.invoke', 'ai.policy.read', 'overlay.read', 'overlay.edit',
      'knowledge.read', 'knowledge.upload', 'settings.read',
    ],
  },
  {
    name: 'reviewer',
    description: 'Version-bound approval of reports, products and RFI answers.',
    permissions: [
      'report.read', 'report.approve', 'product.approve', 'rfi.read', 'rfi.approve',
      'ai.policy.read', 'settings.read', 'overlay.read', 'knowledge.read', 'audit.read',
    ],
  },
  {
    name: 'viewer',
    description: 'Read-only access within clearance and layer scope.',
    permissions: ['report.read', 'rfi.read', 'overlay.read', 'knowledge.read'],
  },
];

/** Every permission the platform enforces. Used to validate role/principal edits. */
export const KNOWN_PERMISSIONS = [
  'report.ingest', 'report.read', 'report.translate', 'report.approve', 'location.edit',
  'assessment.write', 'workflow.run', 'product.generate', 'product.review',
  'product.approve', 'product.export', 'collation.run', 'rfi.create', 'rfi.read',
  'rfi.answer', 'rfi.approve', 'ai.invoke', 'ai.policy.read', 'settings.read',
  'settings.write', 'overlay.read', 'overlay.edit', 'knowledge.upload',
  'knowledge.read', 'access.read', 'access.write', 'audit.read', 'symbols.manage',
] as const;

export const KNOWN_CLEARANCES: Classification[] = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];

export class AccessStore {
  private readonly principals = new Map<string, StoredPrincipal>();
  private readonly oidcPrincipals = new Map<string, string>();
  private readonly roles = new Map<string, Role>();

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults(): void {
    for (const role of DEFAULT_ROLES) this.roles.set(role.name, { ...role, permissions: [...role.permissions] });

    const operator = principal('usr_operator_dev', 'Operator (Dev)', ['operator'], 'INTERNAL', [
      'report.ingest', 'report.read', 'location.edit', 'assessment.write', 'workflow.run',
      'product.generate', 'product.review', 'product.export', 'collation.run',
      'rfi.create', 'rfi.read', 'rfi.answer', 'ai.invoke', 'ai.policy.read',
      'settings.read', 'settings.write', 'overlay.read', 'overlay.edit',
      'knowledge.upload', 'knowledge.read', 'report.translate', 'audit.read',
    ]);
    const reviewer = principal('usr_reviewer_dev', 'Reviewer (Dev)', ['reviewer'], 'CONFIDENTIAL', [
      'report.read', 'report.approve', 'product.approve', 'rfi.read', 'rfi.approve',
      'ai.policy.read', 'settings.read', 'overlay.read', 'knowledge.read', 'audit.read',
    ]);
    const viewer = principal('usr_viewer_dev', 'Viewer (Dev)', ['viewer'], 'PUBLIC', [
      'report.read', 'rfi.read', 'overlay.read', 'knowledge.read',
    ]);
    const admin = principal('usr_admin_dev', 'Administrator (Dev)', ['administrator'], 'CONFIDENTIAL', [
      'settings.read', 'settings.write', 'access.read', 'access.write', 'audit.read',
      'report.read', 'overlay.read', 'knowledge.read', 'ai.policy.read', 'rfi.read',
      'symbols.manage',
    ]);

    for (const p of [operator, reviewer, viewer, admin]) this.principals.set(p.id, p);
  }

  /** Find by id or display name, for the dev credential check. */
  find(username: string): StoredPrincipal | undefined {
    const normalized = username.trim().toLowerCase();
    const direct = this.principals.get(username) ?? this.principals.get(`usr_${normalized}`);
    if (direct) return structuredClone(direct);
    for (const p of this.principals.values()) {
      if (p.display_name === username) return structuredClone(p);
    }
    return undefined;
  }

  get(id: string): StoredPrincipal | undefined {
    const p = this.principals.get(id);
    return p ? structuredClone(p) : undefined;
  }

  findByExternalId(externalId: string): StoredPrincipal | undefined {
    const id = this.oidcPrincipals.get(externalId);
    return id ? this.get(id) : undefined;
  }

  /** Register an identity-provider subject after authentication. SitMap owns its access context. */
  registerOidc(input: {
    external_id: string;
    id: string;
    display_name: string;
    roles: string[];
  }): StoredPrincipal {
    const existingId = this.oidcPrincipals.get(input.external_id);
    const current = existingId ? this.principals.get(existingId) : undefined;
    const mappedRoles = input.roles.filter((role) => this.roles.has(role));
    const roles = current?.local_roles ? current.roles
      : mappedRoles.length > 0 ? [...new Set(mappedRoles)] : ['viewer'];
    const permissions = [...new Set(roles.flatMap((role) => this.roles.get(role)?.permissions ?? []))];
    if (current) {
      current.display_name = input.display_name;
      current.roles = roles;
      if (!current.local_permissions) current.access.permissions = permissions;
      return structuredClone(current);
    }

    const stored: StoredPrincipal = {
      id: input.id,
      display_name: input.display_name,
      external_id: input.external_id,
      roles,
      active: true,
      access: {
        org_id: 'org_training',
        clearance: 'PUBLIC',
        allowed_layers: [LAYER_DEFAULT],
        permissions,
      },
    };
    this.principals.set(stored.id, stored);
    this.oidcPrincipals.set(input.external_id, stored.id);
    return structuredClone(stored);
  }

  list(): PrincipalView[] {
    return [...this.principals.values()]
      .map((p) => ({
        id: p.id,
        display_name: p.display_name,
        roles: p.roles,
        active: p.active,
        org_id: p.access.org_id,
        clearance: p.access.clearance,
        allowed_layers: p.access.allowed_layers,
        permissions: p.access.permissions,
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  listRoles(): Role[] {
    return [...this.roles.values()].map((r) => ({ ...r, permissions: [...r.permissions] }));
  }

  hasRole(name: string): boolean {
    return this.roles.has(name);
  }

  /**
   * Replace a principal's authorisation. Returns the updated view, or undefined
   * when the principal does not exist. The caller (context) validates first.
   */
  updatePrincipal(
    id: string,
    patch: Partial<Pick<StoredPrincipal, 'display_name' | 'roles' | 'active'>> & {
      access?: Partial<AccessContext>;
    },
  ): PrincipalView | undefined {
    const p = this.principals.get(id);
    if (!p) return undefined;
    if (patch.display_name !== undefined) p.display_name = patch.display_name;
    if (patch.roles !== undefined) p.roles = patch.roles;
    if (patch.active !== undefined) p.active = patch.active;
    if (patch.access) p.access = { ...p.access, ...patch.access };
    if (p.external_id) {
      if (patch.roles !== undefined) p.local_roles = true;
      if (patch.access?.permissions !== undefined) p.local_permissions = true;
      else if (patch.roles !== undefined && !p.local_permissions) {
        p.access.permissions = [...new Set(p.roles.flatMap((role) => this.roles.get(role)?.permissions ?? []))];
      }
    }
    const view = this.list().find((v) => v.id === id);
    return view;
  }

  /** Create a principal (admin). Dev credential is fixed; identity is delegated in production. */
  create(input: {
    id: string;
    display_name: string;
    roles: string[];
    clearance: Classification;
    allowed_layers: string[];
    permissions: string[];
    org_id?: string;
  }): PrincipalView | undefined {
    if (this.principals.has(input.id)) return undefined;
    const stored: StoredPrincipal = {
      id: input.id,
      display_name: input.display_name,
      roles: input.roles,
      active: true,
      password: 'dev-password',
      access: {
        org_id: input.org_id ?? 'org_training',
        clearance: input.clearance,
        allowed_layers: input.allowed_layers,
        permissions: input.permissions,
      },
    };
    this.principals.set(stored.id, stored);
    return this.list().find((v) => v.id === input.id);
  }

  /** Create a least-privilege self-service account with a one-way password hash. */
  async register(input: { username: string; display_name: string; password: string }): Promise<PrincipalView | undefined> {
    const id = `usr_${input.username}`;
    if (this.principals.has(id)) return undefined;
    const password_salt = randomBytes(16).toString('hex');
    const password_hash = ((await hashPassword(input.password, password_salt, 64)) as Buffer).toString('hex');
    if (this.principals.has(id)) return undefined;
    const viewer = this.roles.get('viewer');
    if (!viewer) throw new Error('The required viewer role is not configured.');

    const stored: StoredPrincipal = {
      id,
      display_name: input.display_name,
      roles: ['viewer'],
      active: true,
      password_salt,
      password_hash,
      access: {
        org_id: 'org_training',
        clearance: 'PUBLIC',
        allowed_layers: [LAYER_DEFAULT],
        permissions: [...viewer.permissions],
      },
    };
    this.principals.set(id, stored);
    return this.list().find((p) => p.id === id);
  }

  async verifyPassword(principal: StoredPrincipal, password: string): Promise<boolean> {
    if (principal.password_hash && principal.password_salt) {
      const actual = (await hashPassword(password, principal.password_salt, 64)) as Buffer;
      const expected = Buffer.from(principal.password_hash, 'hex');
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    }
    return principal.password === password;
  }

  upsertRole(role: Role): Role {
    this.roles.set(role.name, { ...role, permissions: [...role.permissions] });
    return { ...role, permissions: [...role.permissions] };
  }

  /** Reset to the seeded defaults (test isolation). */
  reset(): void {
    this.principals.clear();
    this.oidcPrincipals.clear();
    this.roles.clear();
    this.seedDefaults();
  }
}

export const accessStore = new AccessStore();
