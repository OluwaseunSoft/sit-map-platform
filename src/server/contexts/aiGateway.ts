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
import { postJson, readConfig, SERVICE_ENV } from '../adapters/external.ts';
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
 * NOTE: no live model adapter is wired in this slice. The policy and routing
 * decisions are real and exercised; the text comes from a deterministic stub
 * adapter, and the result is marked `simulated: true` so a caller can never
 * mistake it for model output.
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
 * provider. In the owner-server target these are local models; here the seam is
 * real and the default is a clearly-marked stub.
 *
 * Configuration: set `SITMAP_AI_BASE_URL` (and optionally `SITMAP_AI_API_KEY`)
 * to point at an OpenAI-compatible endpoint. When configured, the gateway sends a
 * real request; when not, it returns a deterministic draft marked
 * `simulated: true`. A configured but unreachable endpoint fails closed with
 * `503 not_configured` rather than silently falling back to the stub — a caller
 * must never mistake a stub for a real model because the network blipped.
 */

interface AdapterResult {
  output: string;
  simulated: boolean;
  adapter: string;
  usage: { input_tokens: number; output_tokens: number };
}

/** Deterministic stub: the honest default while no model is wired. */
function stubAdapter(policy: AiPolicy, request: AiInvokeRequest): AdapterResult {
  return {
    adapter: 'stub',
    simulated: true,
    output:
      `[simulated draft — ${policy.provider}/${policy.model} via ${policy.destination_kind} destination]\n` +
      `Role: ${request.role}. Task: ${request.task ?? 'unspecified'}. ` +
      'This boundary is real; no live model served this text.',
    usage: { input_tokens: 0, output_tokens: 0 },
  };
}

/** True when an OpenAI-compatible endpoint has been configured for this process. */
export function adapterConfigured(): boolean {
  return readConfig(SERVICE_ENV.ai.url, SERVICE_ENV.ai.key) !== null;
}

/**
 * OpenAI-compatible chat-completions adapter. Real HTTP, real response parsing;
 * it does not run unless configured, and if configured but failing it throws so
 * the gateway denies rather than pretending.
 */
async function openAiCompatibleAdapter(
  policy: AiPolicy,
  request: AiInvokeRequest,
): Promise<AdapterResult> {
  const cfg = readConfig(SERVICE_ENV.ai.url, SERVICE_ENV.ai.key)!;

  const json = await postJson<{
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  }>(
    cfg,
    '/chat/completions',
    {
      model: policy.model,
      messages: [
        { role: 'system', content: `You are a ${request.role} assisting a controlled analytical workflow. Output a draft only.` },
        { role: 'user', content: request.task ? `Task: ${request.task}` : 'Provide a draft analytical summary.' },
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
    simulated: false, // a real model served this text.
    output,
    usage: {
      input_tokens: json.usage?.prompt_tokens ?? 0,
      output_tokens: json.usage?.completion_tokens ?? 0,
    },
  };
}

async function runAdapter(policy: AiPolicy, request: AiInvokeRequest): Promise<AdapterResult> {
  if (adapterConfigured()) {
    return openAiCompatibleAdapter(policy, request);
  }
  return stubAdapter(policy, request);
}

export async function invokeAiGateway(access: AccessContext, input: unknown): Promise<AiInvokeResult> {
  requirePermission(access, 'ai.invoke');
  const request = validate(input);

  // Policy: fail-closed. No matching row (org × classification × role × dest) = deny.
  const policy = aiPolicyStore.match({
    org_id: access.org_id,
    classification: request.classification,
    role: request.role,
    ...(request.destination_id ? { destination_id: request.destination_id } : {}),
  });

  if (!policy) {
    throw policyDenied(
      'No AI policy permits this org, classification, role and destination. Policy is fail-closed.',
    );
  }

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

  const started = Date.now();
  const { output, simulated, adapter, usage } = await runAdapter(policy, request);
  const latency_ms = Math.max(0, Date.now() - started);

  return {
    id: nextInvocationId(),
    role: request.role,
    draft: true,
    simulated,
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
  return aiPolicyStore.list().filter((p) => p.org_id === access.org_id);
}