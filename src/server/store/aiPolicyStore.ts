import type { AiPolicy } from '../domain.ts';
import { isLocal, roleSettings } from './aiSettings.ts';

/**
 * AI policy store (WS-10).
 *
 * The policy matrix is explicit and fail-closed: a call is permitted only if a
 * row matches the caller's org, classification, role and requested destination.
 * An absent row is a denial, never a default-allow. Rows are seeded here as a
 * local placeholder; in the owner-server target this is authoritative config
 * under the policy authority's control (see the programme plan, D5).
 */

const localFast: AiPolicy = {
  id: 'pol_local_fast',
  org_id: 'org_training',
  classification: 'INTERNAL',
  role: 'FAST_MODEL',
  destination_id: 'local-fast-1',
  destination_kind: 'local',
  provider: 'local',
  model: 'fast-local',
};

const localReasoning: AiPolicy = {
  id: 'pol_local_reasoning',
  org_id: 'org_training',
  classification: 'INTERNAL',
  role: 'REASONING_MODEL',
  destination_id: 'local-reasoning-1',
  destination_kind: 'local',
  provider: 'local',
  model: 'reasoning-local',
};

// A vision destination is a separate policy row: a text model is not vision.
const localVision: AiPolicy = {
  id: 'pol_local_vision',
  org_id: 'org_training',
  classification: 'INTERNAL',
  role: 'VISION_MODEL',
  destination_id: 'local-vision-1',
  destination_kind: 'local',
  provider: 'local',
  model: 'vision-local',
  vision: true,
};

export class AiPolicyStore {
  private readonly policies: AiPolicy[] = [localFast, localReasoning, localVision];

  list(): AiPolicy[] {
    return this.policies.flatMap((p): AiPolicy[] => {
      const config = roleSettings(p.role);
      const cloud = config.url && !isLocal(config.url);
      return config.classifications.map(classification => ({
        ...p, classification,
        id: classification === 'INTERNAL' ? p.id : p.id + '_' + classification,
        destination_kind: cloud ? 'cloud' : 'local',
        destination_id: cloud ? p.destination_id.replace('local-', 'cloud-') : p.destination_id,
        provider: config.url ? config.provider : p.provider,
        model: config.model || p.model,
      }));
    });
  }

  /**
   * Find the single policy row that permits this call. Returns undefined when no
   * row matches — including when a specific destination was demanded but the
   * matching row names a different one. Undefined means deny.
   */
  match(input: {
    org_id: string;
    classification: string;
    role: string;
    destination_id?: string;
  }): AiPolicy | undefined {
    return this.list().find(
      (p) =>
        p.org_id === input.org_id &&
        p.classification === input.classification &&
        p.role === input.role &&
        (input.destination_id ? p.destination_id === input.destination_id : true),
    );
  }
}

export const aiPolicyStore = new AiPolicyStore();
