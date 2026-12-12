import type {
  AccessContext,
  AiInvokeRequest,
  AiInvokeResult,
  AiModelRole,
  AiPolicy,
} from '../domain.ts';
import { AI_MODEL_ROLES } from '../domain.ts';
import { policyDenied, notConfigured, validationError } from '../http/errors.ts';
import { aiPolicyStore } from '../store/aiPolicyStore.ts';
import {
  configuredAiModel,
  postJson,
  readAiRoleConfig,
  type AiRoleConfig,
} from '../adapters/external.ts';
import { requirePermission } from './access.ts';

/**
 * AI gateway (WS-10): Gateway → Policy → Router → Adapters.
 *
 * Design rules this module makes real:
 *  - Callers name a logical role, never a provider or model.
 *  - Policy is fail-closed: no matching row is a denial (`403 policy_denied`).
 *  - The router never widens permission: if a specific destination is demanded
 *    and policy names a different one, the call is denied rather than redirected.
 *  - A text destination is not vision: VISION_MODEL requires a vision-capable row.
 *  - Output is always a draft. Audit metadata only — never prompt or secret text.
 *
 * Each role has its own endpoint and model configuration. An absent or
 * unreachable destination fails closed; the router never uses another role.
 */

let counter = 0;
function nextInvocationId(): string {
  counter += 1;
  return `ai_${counter.toString(16).padStart(24, '0')}`;
}

function validate(input: unknown): AiInvokeRequest {
  const body = (input ?? {}) as Partial<AiInvokeRequest>;
  const errors: Array<{ field: string; message: string }> = [];
  if (!AI_MODEL_ROLES.includes(body.role as AiModelRole)) {
    errors.push({ field: 'role', message: `Must be one of ${AI_MODEL_ROLES.join(', ')}.` });
  }
  if (typeof body.classification !== 'string' || body.classification.length === 0) {
    errors.push({ field: 'classification', message: 'A classification is required.' });
  }
  if (errors.length > 0) throw validationError(errors);
  return body as AiInvokeRequest;
}

/**
 * Adapter layer. An adapter is selected by the policy's `destination_kind` and
 * provider. Each logical role has an independent OpenAI-compatible endpoint.
 *
 * Each role requires its own base URL and model ID (`SITMAP_AI_FAST_*`,
 * `SITMAP_AI_REASONING_*`, or `SITMAP_AI_VISION_*`); its API key is optional.
 * Missing configuration or an unreachable endpoint returns `503 not_configured`.
 */

interface AdapterResult {
  output: string;
  adapter: string;
  usage: { input_tokens: number; output_tokens: number };
}

/**
 * OpenAI-compatible chat-completions adapter. Real HTTP, real response parsing;
 * it does not run unless configured, and if configured but failing it throws so
 * the gateway denies rather than pretending.
 */
async function openAiCompatibleAdapter(
  request: AiInvokeRequest,
  cfg: AiRoleConfig,
  imageDataUrl?: string,
): Promise<AdapterResult> {
  const task = request.task ? `Task: ${request.task}` : 'Provide a draft analytical summary.';
  const json = await postJson<{
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  }>(
    cfg,
    '/chat/completions',
    {
      model: cfg.model,
      messages: [
        { role: 'system', content: `You are a ${request.role} assisting a controlled analytical workflow. Output a draft only.` },
        { role: 'user', content: imageDataUrl
          ? [{ type: 'text', text: task }, { type: 'image_url', image_url: { url: imageDataUrl } }]
          : task },
      ],
    },
    'AI destination',
  );

  const output = json.choices?.[0]?.message?.content;
  if (typeof output !== 'string' || output.trim().length === 0) {
    throw notConfigured('The configured AI destination returned no completion content.');
  }

  return {
    adapter: 'openai-compatible',
    output,
    usage: {
      input_tokens: json.usage?.prompt_tokens ?? 0,
      output_tokens: json.usage?.completion_tokens ?? 0,
    },
  };
}

export async function invokeAiGateway(access: AccessContext, input: unknown, imageDataUrl?: string): Promise<AiInvokeResult> {
  requirePermission(access, 'ai.invoke');
  const request = validate(input);
  if (imageDataUrl && request.role !== 'VISION_MODEL') {
    throw policyDenied('Images require the vision role.');
  }

  // Policy: fail-closed. No matching row (org × classification × role × dest) = deny.
  const matchedPolicy = aiPolicyStore.match({
    org_id: access.org_id,
    classification: request.classification,
    role: request.role,
    ...(request.destination_id ? { destination_id: request.destination_id } : {}),
  });

  if (!matchedPolicy) {
    throw policyDenied(
      'No AI policy permits this org, classification, role and destination. Policy is fail-closed.',
    );
  }
  const policy = {
    ...matchedPolicy,
    model: configuredAiModel(request.role) ?? matchedPolicy.model,
  };

  // The router never widens permission: a demanded destination must be the one
  // policy names. (match() already enforces this; re-asserted for clarity.)
  if (request.destination_id && request.destination_id !== policy.destination_id) {
    throw policyDenied(
      `Destination ${request.destination_id} is not permitted for this role; the router does not substitute a different destination.`,
    );
  }

  // A text destination is not vision.
  if (request.role === 'VISION_MODEL' && !policy.vision) {
    throw policyDenied('VISION_MODEL requires a vision-capable policy destination.');
  }

  // RESTRICTED must never reach cloud without explicit authorisation.
  if (request.classification === 'RESTRICTED' && policy.destination_kind === 'cloud' && !policy.restricted_cloud_authorized) {
    throw policyDenied('RESTRICTED may not use a cloud destination without explicit authorisation.');
  }

  const config = readAiRoleConfig(request.role);
  if (!config) {
    throw notConfigured(
      `${request.role} requires its own OpenAI-compatible base URL and model ID; no other role is used as a fallback.`,
    );
  }

  const started = Date.now();
  const { output, adapter, usage } = await openAiCompatibleAdapter(request, config, imageDataUrl);
  const latency_ms = Math.max(0, Date.now() - started);

  return {
    id: nextInvocationId(),
    role: request.role,
    draft: true,
    simulated: false,
    adapter,
    destination_id: policy.destination_id,
    destination_kind: policy.destination_kind,
    provider: policy.provider,
    model: policy.model,
    output,
    usage,
    latency_ms,
    created_at: new Date().toISOString(),
  };
}

export function listAiPolicies(access: AccessContext): AiPolicy[] {
  requirePermission(access, 'ai.policy.read');
  // Only the caller's own org's rows are visible.
  return aiPolicyStore.list()
    .filter((p) => p.org_id === access.org_id)
    .map((policy) => ({
      ...policy,
      model: configuredAiModel(policy.role) ?? policy.model,
    }));
}
