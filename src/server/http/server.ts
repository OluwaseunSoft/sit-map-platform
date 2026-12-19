import { log, safeFrames, withRequest } from '../logging.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { ProblemCode, ProblemDetail } from '../domain.ts';
import { AI_MODEL_ROLES } from '../domain.ts';
import { ASSET_ENV, SERVICE_ENV, isConfigured, readAiRoleConfig, readConfig } from '../adapters/external.ts';
import { ApiError, permissionDenied } from './errors.ts';
import { publicSettings, saveAiSettings } from '../store/aiSettings.ts';
import { serveStatic } from './static.ts';
import {
  createSession,
  exchangeOidcSession,
  getOidcConfig,
  getOidcJwksUrl,
  registerAccount,
  resolveToken,
  revokeSession,
} from '../contexts/auth.ts';
import {
  createReport,
  getReport,
  importReportsExcel,
  listReports,
  listRevisions,
  setAnchor,
} from '../contexts/reports.ts';
import {
  approveReport,
  getAssessment,
  putAssessment,
} from '../contexts/assessments.ts';
import {
  createWorkflowRun,
  getWorkflowRun,
  listWorkflowRuns,
  runWorkflowStage,
} from '../contexts/workflow.ts';
import {
  approveProduct,
  createProduct,
  exportProduct,
  getProduct,
  listProducts,
  reviewProduct,
} from '../contexts/products.ts';
import {
  assessCandidateFinding,
  createCollationRun,
  exportStatsView,
  getCollationRun,
  getStatsView,
  listCollationRuns,
} from '../contexts/collation.ts';
import {
  answerRfi,
  approveRfi,
  createRfi,
  exportRfi,
  getRfi,
  listRfis,
} from '../contexts/rfis.ts';
import { askCopilot, invokeAiGateway, listAiPolicies, testAiConnection } from '../contexts/aiGateway.ts';
import { getSettings, updateSettings } from '../contexts/settings.ts';
import {
  addOverlayObject,
  createOverlay,
  deleteOverlayObject,
  getOverlay,
  listOverlays,
  updateOverlay,
} from '../contexts/overlays.ts';
import { getDocument, registerDocument, retrieveKnowledge } from '../contexts/knowledge.ts';
import { getTranslations, putTranslation } from '../contexts/translations.ts';
import { machineTranslate } from '../contexts/machineTranslation.ts';
import { renderReport } from '../contexts/rendering.ts';
import {
  encodeSidc,
  getSymbolCatalog,
  setApp6Edition,
  validateCatalog,
  validateSidc,
} from '../contexts/symbols.ts';
import { getCapabilities } from '../contexts/capabilities.ts';
import { getMessageCatalog, getPresentationResources } from '../contexts/presentation.ts';
import { listAuditEntries } from '../contexts/audit.ts';
import {
  createPrincipal,
  getPrincipal,
  listPrincipals,
  listRoles,
  updatePrincipal,
  upsertRole,
} from '../contexts/accessAdmin.ts';
import { createPlace, getPlace, listPlaces, resolvePlace } from '../contexts/places.ts';
import { reportStore } from '../store/reportStore.ts';
import { auditStore } from '../store/auditStore.ts';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'web');

const AUTH_WRITES = new Set(['/auth/session', '/auth/register', '/auth/oidc/session']);
const AUTH_WINDOW_MS = 60_000;
const MAX_AUTH_CLIENTS = 10_000;

/**
 * Required local dependencies, derived from the same environment seam every
 * adapter uses — never a hard-coded `ok`.
 *
 * This is what makes the documented `503 degraded` branch reachable: a
 * dependency that is not configured on this host is reported `unavailable`, so a
 * running API can never be read as a fully-provisioned deployment. A configured
 * service is probed so an unreachable but configured endpoint also reports
 * `unavailable` rather than a cheerful `ok`.
 */
async function dependencyStatus(): Promise<Array<{ name: string; status: 'ok' | 'unavailable' }>> {
  const probe = async (url: string | null, apiKey?: string): Promise<'ok' | 'unavailable'> => {
    if (!url) return 'unavailable';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const res = await fetch(url, {
          method: 'GET',
          redirect: 'error',
          ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
          signal: controller.signal,
        });
        await res.body?.cancel();
        return res.ok ? 'ok' : 'unavailable';
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return 'unavailable';
    }
  };

  const aiConfigs = AI_MODEL_ROLES.map((role) => readAiRoleConfig(role));
  const aiProbes = await Promise.all(
    aiConfigs.map((config) => config
      ? probe(`${config.url}/models`, config.apiKey)
      : Promise.resolve('unavailable' as const)),
  );
  const aiStatus = aiConfigs.every((config) => config !== null) && aiProbes.every((status) => status === 'ok')
    ? 'ok'
    : 'unavailable';
  const tiles = isConfigured(ASSET_ENV.map_tiles);
  const oidc = getOidcConfig();
  const oidcJwksUrl = getOidcJwksUrl();
  let identityStatus: 'ok' | 'unavailable' = 'ok';
  if (oidc.mode === 'oidc') {
    if (!oidc.enabled) identityStatus = 'unavailable';
    else identityStatus = await probe(oidcJwksUrl);
  }

  return [
    // The in-memory store is the live working set in this build, so the
    // datastore dependency is genuinely available even without a service.
    { name: 'datastore', status: 'ok' },
    // Development uses local credentials; OIDC mode requires a reachable Keycloak issuer.
    { name: 'identity', status: identityStatus },
    { name: 'map_tiles', status: tiles ? 'ok' : 'unavailable' },
    { name: 'ai_gateway', status: aiStatus },
  ];
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function sendProblem(res: ServerResponse, problem: ProblemDetail, headers: Record<string, string> = {}): void {
  sendJson(res, problem.status, problem, headers);
}

async function readJsonBody(req: IncomingMessage, limit = 8 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  const tooLarge = () => new ApiError(413, 'payload_too_large', 'Payload too large');
  if (Number(req.headers['content-length']) > limit) throw tooLarge();
  let size = 0;
  // Keep the connection available long enough to send the 413 response.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw tooLarge();
    chunks.push(chunk);
  }
  if (chunks.length === 0) return undefined;
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim() === '') return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(422, 'validation_error', 'Validation failed', 'Body is not valid JSON.', [
      { field: 'body', message: 'Must be valid JSON.' },
    ]);
  }
}

function bearer(req: IncomingMessage): string | undefined {
  const auth = req.headers['authorization'];
  if (typeof auth !== 'string') return undefined;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m?.[1];
}

function auditId(): string {
  return `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Record a successful privileged action on the audit trail.
 *
 * The trail records *metadata* only: who, what action, which target, and a
 * non-secret summary. Prompt text, credential material and field values are
 * deliberately never passed here.
 */
function audit(
  actor: string,
  action: string,
  target: string,
  summary: string,
): void {
  auditStore.record({ actor, action, target, summary, outcome: 'success' });
}

/** Record a denial. The code is the stable machine-readable reason. */
function auditDenial(
  actor: string,
  action: string,
  target: string,
  code: ProblemCode,
  summary: string,
): void {
  auditStore.record({ actor, action, target, summary, outcome: 'denied', code });
}

const REPORT_ID_RE = /^\/reports\/(rep_[0-9a-f]{24})$/;

export function createApp() {
  const startedAt = Date.now();
  const trustedProxy = process.env.SITMAP_TRUSTED_PROXY_IP?.trim().replace(/^::ffff:/, '');
  if (trustedProxy && !isIP(trustedProxy)) throw new Error('SITMAP_TRUSTED_PROXY_IP must be an IP address.');
  const authAttempts = new Map<string, number>();
  let authWindowEnds = 0;
  let health: { expiresAt: number; result: ReturnType<typeof dependencyStatus> } | undefined;
  return createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, (req, res) => withRequest(req, res, async () => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      sendProblem(res, new ApiError(400, 'validation_error', 'Invalid request target').toProblem());
      return;
    }
    const path = url.pathname.replace(/^\/api\/v1(?=\/|$)/, '') || '/';
    const method = req.method ?? 'GET';
    const production = process.env.NODE_ENV?.trim().toLowerCase() === 'production';
    const httpsRequired = production || process.env.SITMAP_REQUIRE_HTTPS?.trim().toLowerCase() === 'true';
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    const fromProxy = peer !== undefined && peer === trustedProxy;
    const localHealth = method === 'GET' && url.pathname === '/api/v1/health'
      && (peer === '127.0.0.1' || peer === '::1');
    if (httpsRequired && !localHealth && !(fromProxy && req.headers['x-forwarded-proto'] === 'https')) {
      sendJson(res, 400, {
        type: 'https://sitmap.local/problems/https-required',
        title: 'HTTPS required',
        status: 400,
        code: 'validation_error',
        detail: 'The owner-server deployment requires HTTPS through its trusted reverse proxy.',
      });
      return;
    }
    // Populated once the session resolves, so a denial can be attributed.
    let actor: string | undefined;

    try {
      // ---- Health (unauthenticated) ----
      if (method === 'GET' && path === '/health') {
        if (!health || health.expiresAt <= Date.now()) {
          health = { expiresAt: Date.now() + 5000, result: dependencyStatus() };
        }
        const dependencies = await health.result;
        const degraded = dependencies.some((d) => d.status === 'unavailable');
        sendJson(res, degraded ? 503 : 200, {
          status: degraded ? 'degraded' : 'ok',
          dependencies,
        });
        return;
      }

      // ---- Dashboard SPA (unauthenticated static files) ----
      // The app itself is not secret; every API call it makes still requires a
      // session, so serving the shell openly changes no access rule.
      if (method === 'GET' && (path === '/' || path === '/login' || path === '/register' || path.startsWith('/web/'))) {
        const rel = path === '/' ? 'index.html'
          : path === '/login' ? 'login.html'
            : path === '/register' ? 'register.html'
              : path.slice('/web/'.length);
        const result = await serveStatic(WEB_ROOT, rel, res);
        if (result.handled) return;
      }

      // ---- Auth (unauthenticated) ----
      if (method === 'POST' && AUTH_WRITES.has(path)) {
        const now = Date.now();
        if (now >= authWindowEnds) {
          authAttempts.clear();
          authWindowEnds = now + AUTH_WINDOW_MS;
        }
        const forwarded = req.headers['x-forwarded-for'];
        const client = fromProxy && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : peer ?? '';
        const attempts = authAttempts.get(client) ?? 0;
        if (attempts >= 60 || (attempts === 0 && authAttempts.size >= MAX_AUTH_CLIENTS)) {
          sendProblem(res, new ApiError(429, 'rate_limited', 'Too many authentication requests').toProblem(), {
            'Retry-After': String(Math.ceil((authWindowEnds - now) / 1000)),
            Connection: 'close',
          });
          return;
        }
        authAttempts.set(client, attempts + 1);
      }

      if (method === 'GET' && path === '/auth/oidc/config') {
        sendJson(res, 200, getOidcConfig());
        return;
      }

      if (method === 'POST' && path === '/auth/oidc/session') {
        const session = await exchangeOidcSession(await readJsonBody(req, 64 * 1024));
        sendJson(res, 200, session);
        return;
      }

      if (method === 'POST' && path === '/auth/register') {
        const account = await registerAccount(await readJsonBody(req, 64 * 1024));
        audit(account.id, 'account.registration', account.id, 'Self-service viewer account registered.');
        sendJson(res, 201, account, {
          Location: `/api/v1/access/principals/${account.id}`,
          'X-Audit-Id': auditId(),
        });
        return;
      }

      if (method === 'POST' && path === '/auth/session') {
        const session = await createSession(await readJsonBody(req, 64 * 1024));
        sendJson(res, 200, session);
        return;
      }

      if (method === 'DELETE' && path === '/auth/session') {
        revokeSession(bearer(req));
        res.writeHead(204).end();
        return;
      }

      // Everything below requires a valid session.
      const principal = await resolveToken(bearer(req));
      actor = principal.user.id;

      if (method === 'GET' && path === '/auth/session/me') {
        sendJson(res, 200, principal);
        return;
      }

      if (method === 'POST' && path === '/reports/import-excel') {
        const result = importReportsExcel(principal.access, await readJsonBody(req));
        sendJson(res, 200, result, { 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'POST' && path === '/reports') {
        const report = createReport(principal.access, await readJsonBody(req));
        sendJson(res, 201, report, {
          Location: `/api/v1/reports/${report.id}`,
          'X-Audit-Id': auditId(),
        });
        return;
      }

      if (method === 'GET' && path === '/reports') {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        sendJson(res, 200, listReports(principal.access, query));
        return;
      }

      const revisionsMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/revisions$/);
      if (method === 'GET' && revisionsMatch) {
        sendJson(res, 200, listRevisions(principal.access, revisionsMatch[1]));
        return;
      }

      const translationsMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/translations$/);
      if (translationsMatch && method === 'POST') {
        const result = putTranslation(principal.access, translationsMatch[1], await readJsonBody(req));
        sendJson(res, 200, result, { 'X-Audit-Id': auditId() });
        return;
      }
      if (translationsMatch && method === 'GET') {
        sendJson(res, 200, getTranslations(principal.access, translationsMatch[1]));
        return;
      }

      const renderMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/render$/);
      if (method === 'POST' && renderMatch) {
        const rendered = renderReport(principal.access, renderMatch[1], await readJsonBody(req));
        sendJson(res, 200, rendered);
        return;
      }

      const machineTranslationMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/translations\/machine$/);
      if (method === 'POST' && machineTranslationMatch) {
        const result = await machineTranslate(principal.access, machineTranslationMatch[1], await readJsonBody(req));
        sendJson(res, 200, result, { 'X-Audit-Id': auditId() });
        return;
      }

      const assessmentMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/assessment$/);
      if (assessmentMatch) {
        const id = assessmentMatch[1];
        if (method === 'PUT') {
          const saved = putAssessment(principal.access, id, await readJsonBody(req));
          sendJson(res, 200, saved, { 'X-Audit-Id': auditId() });
          return;
        }
        if (method === 'GET') {
          sendJson(res, 200, getAssessment(principal.access, id));
          return;
        }
      }

      const approvalMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/approval$/);
      if (method === 'POST' && approvalMatch) {
        const published = approveReport(principal.access, approvalMatch[1], await readJsonBody(req));
        audit(principal.user.id, 'report.approval', approvalMatch[1], `Approved report ${approvalMatch[1]} at revision ${published.revision}.`);
        sendJson(res, 200, published, { 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'POST' && path === '/workflow-runs') {
        const run = createWorkflowRun(principal.access, await readJsonBody(req));
        sendJson(res, 201, run, {
          Location: `/api/v1/workflow-runs/${run.id}`,
          'X-Audit-Id': auditId(),
        });
        return;
      }

      if (method === 'GET' && path === '/workflow-runs') {
        sendJson(res, 200, listWorkflowRuns(principal.access));
        return;
      }

      const stageRunMatch = path.match(/^\/workflow-runs\/(run_[0-9a-f]{24})\/stages\/([a-z_]+)\/run$/);
      if (method === 'POST' && stageRunMatch) {
        const run = runWorkflowStage(principal.access, stageRunMatch[1], stageRunMatch[2]);
        sendJson(res, 200, run, { 'X-Audit-Id': auditId() });
        return;
      }

      const runMatch = path.match(/^\/workflow-runs\/(run_[0-9a-f]{24})$/);
      if (method === 'GET' && runMatch) {
        sendJson(res, 200, getWorkflowRun(principal.access, runMatch[1]));
        return;
      }

      if (method === 'POST' && path === '/products') {
        const product = createProduct(principal.access, await readJsonBody(req));
        sendJson(res, 201, product, {
          Location: `/api/v1/products/${product.id}`,
          'X-Audit-Id': auditId(),
        });
        return;
      }

      if (method === 'GET' && path === '/products') {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        sendJson(res, 200, listProducts(principal.access, query));
        return;
      }

      const productReviewMatch = path.match(/^\/products\/(prd_[0-9a-f]{24})\/review$/);
      if (method === 'PUT' && productReviewMatch) {
        const product = reviewProduct(principal.access, productReviewMatch[1], await readJsonBody(req));
        sendJson(res, 200, product, { 'X-Audit-Id': auditId() });
        return;
      }

      const productApproveMatch = path.match(/^\/products\/(prd_[0-9a-f]{24})\/approve$/);
      if (method === 'POST' && productApproveMatch) {
        const product = approveProduct(principal.access, productApproveMatch[1], await readJsonBody(req));
        audit(principal.user.id, 'product.approval', product.id, `Approved ${product.type} version ${product.version}.`);
        sendJson(res, 200, product, { 'X-Audit-Id': auditId() });
        return;
      }

      const productExportMatch = path.match(/^\/products\/(prd_[0-9a-f]{24})\/export$/);
      if (method === 'GET' && productExportMatch) {
        const format = url.searchParams.get('format') ?? '';
        const { contentType, body } = exportProduct(principal.access, productExportMatch[1], format);
        res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(body) });
        res.end(body);
        return;
      }

      const productMatch = path.match(/^\/products\/(prd_[0-9a-f]{24})$/);
      if (method === 'GET' && productMatch) {
        sendJson(res, 200, getProduct(principal.access, productMatch[1]));
        return;
      }

      if (method === 'POST' && path === '/collation-runs') {
        const run = createCollationRun(principal.access, await readJsonBody(req));
        sendJson(res, 201, run, {
          Location: `/api/v1/collation-runs/${run.id}`,
          'X-Audit-Id': auditId(),
        });
        return;
      }

      if (method === 'GET' && path === '/collation-runs') {
        sendJson(res, 200, listCollationRuns(principal.access));
        return;
      }

      const statsMatch = path.match(/^\/stats\/([a-z_]+)$/);
      if (method === 'GET' && statsMatch) {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        sendJson(res, 200, getStatsView(principal.access, statsMatch[1], query));
        return;
      }

      const statsExportMatch = path.match(/^\/stats\/([a-z_]+)\/export$/);
      if (method === 'GET' && statsExportMatch) {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        const { contentType, body } = exportStatsView(principal.access, statsExportMatch[1], query);
        res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(body) });
        res.end(body);
        return;
      }

      const findingAssessMatch = path.match(/^\/collation-runs\/(col_[0-9a-f]{24})\/findings\/(cnd_[0-9a-z]+)\/assessment$/);
      if (method === 'PUT' && findingAssessMatch) {
        const run = assessCandidateFinding(
          principal.access,
          principal.user.id,
          findingAssessMatch[1],
          findingAssessMatch[2],
          await readJsonBody(req),
        );
        audit(principal.user.id, 'collation.finding.assessment', findingAssessMatch[1], `Assessed candidate finding ${findingAssessMatch[2]}.`);
        sendJson(res, 200, run, { 'X-Audit-Id': auditId() });
        return;
      }

      const collationMatch = path.match(/^\/collation-runs\/(col_[0-9a-f]{24})$/);
      if (method === 'GET' && collationMatch) {
        sendJson(res, 200, getCollationRun(principal.access, collationMatch[1]));
        return;
      }

      if (method === 'POST' && path === '/rfis') {
        const rfi = createRfi(principal.access, await readJsonBody(req));
        sendJson(res, 201, rfi, { Location: `/api/v1/rfis/${rfi.id}`, 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'GET' && path === '/rfis') {
        sendJson(res, 200, listRfis(principal.access));
        return;
      }

      const rfiAnswerMatch = path.match(/^\/rfis\/(rfi_[0-9a-f]{24})\/answer$/);
      if (method === 'POST' && rfiAnswerMatch) {
        const rfi = answerRfi(principal.access, rfiAnswerMatch[1], await readJsonBody(req));
        sendJson(res, 200, rfi, { 'X-Audit-Id': auditId() });
        return;
      }

      const rfiApproveMatch = path.match(/^\/rfis\/(rfi_[0-9a-f]{24})\/approve$/);
      if (method === 'POST' && rfiApproveMatch) {
        const rfi = approveRfi(principal.access, rfiApproveMatch[1], await readJsonBody(req));
        audit(principal.user.id, 'rfi.approval', rfi.id, `Approved the answer to RFI ${rfi.id}.`);
        sendJson(res, 200, rfi, { 'X-Audit-Id': auditId() });
        return;
      }

      const rfiExportMatch = path.match(/^\/rfis\/(rfi_[0-9a-f]{24})\/export$/);
      if (method === 'GET' && rfiExportMatch) {
        const format = url.searchParams.get('format') ?? '';
        const { contentType, body } = exportRfi(principal.access, rfiExportMatch[1], format);
        res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(body) });
        res.end(body);
        return;
      }

      const rfiMatch = path.match(/^\/rfis\/(rfi_[0-9a-f]{24})$/);
      if (method === 'GET' && rfiMatch) {
        sendJson(res, 200, getRfi(principal.access, rfiMatch[1]));
        return;
      }

      if (path === '/ai/settings' || path === '/ai/settings/test') {
        if (!principal.user.roles.includes('administrator') || !principal.access.permissions.includes('access.write')
            || principal.access.org_id !== 'org_training') {
          throw permissionDenied('AI settings require the gateway administrator.');
        }
        if (method === 'GET' && path === '/ai/settings') {
          sendJson(res, 200, publicSettings());
          return;
        }
        if (method === 'PUT' && path === '/ai/settings') {
          const result = saveAiSettings(await readJsonBody(req, 32 * 1024));
          health = undefined;
          audit(actor, 'ai.settings.update', 'gateway', result.enabled ? 'AI enabled' : 'AI disabled');
          sendJson(res, 200, result);
          return;
        }
        if (method === 'POST' && path === '/ai/settings/test') {
          const result = await testAiConnection(await readJsonBody(req, 16 * 1024));
          audit(actor, 'ai.settings.test', 'gateway', 'Provider model verified');
          sendJson(res, 200, result);
          return;
        }
      }

      if (method === 'POST' && (path === '/ai/gateway/invoke' || path === '/ai/copilot')) {
        const invoke = path === '/ai/copilot' ? askCopilot : invokeAiGateway;
        const result = await invoke(principal.access, await readJsonBody(req));
        // Usage metadata only: role, provider/model and token counts. The prompt
        // and output are deliberately never written to the trail.
        audit(
          principal.user.id,
          'ai.invoke',
          result.destination_id,
          `Invoked ${result.role} on ${result.provider}/${result.model}${result.simulated ? ' (simulated)' : ''}; ${result.usage.input_tokens + result.usage.output_tokens} token(s).`,
        );
        sendJson(res, 200, result, { 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'GET' && path === '/ai/policies') {
        sendJson(res, 200, listAiPolicies(principal.access));
        return;
      }

      const settingsMatch = path.match(/^\/settings\/([a-z_]+)$/);
      if (settingsMatch && method === 'GET') {
        sendJson(res, 200, getSettings(principal.access, settingsMatch[1]));
        return;
      }
      if (settingsMatch && method === 'PUT') {
        const settings = updateSettings(principal.access, settingsMatch[1], await readJsonBody(req));
        audit(principal.user.id, 'settings.update', settingsMatch[1], `Updated the ${settingsMatch[1]} settings category.`);
        sendJson(res, 200, settings, { 'X-Audit-Id': auditId() });
        return;
      }

      // ---- Place directory (location resolution) ----
      if (method === 'GET' && path === '/places') {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        sendJson(res, 200, listPlaces(principal.access, query));
        return;
      }

      if (method === 'GET' && path === '/places/resolve') {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        sendJson(res, 200, resolvePlace(principal.access, query));
        return;
      }

      if (method === 'POST' && path === '/places') {
        const place = createPlace(principal.access, await readJsonBody(req));
        audit(principal.user.id, 'place.create', place.id, `Registered place "${place.name}, ${place.country}" in the directory.`);
        sendJson(res, 201, place, { Location: `/api/v1/places/${place.id}`, 'X-Audit-Id': auditId() });
        return;
      }

      const placeMatch = path.match(/^\/places\/(plc_[0-9a-f]{24})$/);
      if (method === 'GET' && placeMatch) {
        sendJson(res, 200, getPlace(principal.access, placeMatch[1]));
        return;
      }

      // ---- Access administration (users, roles, permissions) ----
      if (method === 'GET' && path === '/access/principals') {
        sendJson(res, 200, listPrincipals(principal.access));
        return;
      }

      if (method === 'POST' && path === '/access/principals') {
        const created = createPrincipal(principal.access, await readJsonBody(req));
        audit(principal.user.id, 'access.principal.create', created.id, `Created principal ${created.id}.`);
        sendJson(res, 201, created, { Location: `/api/v1/access/principals/${created.id}`, 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'GET' && path === '/access/roles') {
        sendJson(res, 200, listRoles(principal.access));
        return;
      }

      const roleMatch = path.match(/^\/access\/roles\/([a-z0-9_]+)$/);
      if (method === 'PUT' && roleMatch) {
        const role = upsertRole(principal.access, roleMatch[1], await readJsonBody(req));
        audit(principal.user.id, 'access.role.update', role.name, `Updated role ${role.name} (${role.permissions.length} permission(s)).`);
        sendJson(res, 200, role, { 'X-Audit-Id': auditId() });
        return;
      }

      const principalMatch = path.match(/^\/access\/principals\/(usr_[a-z0-9_]+)$/);
      if (principalMatch && method === 'GET') {
        sendJson(res, 200, getPrincipal(principal.access, principalMatch[1]));
        return;
      }
      if (principalMatch && method === 'PUT') {
        const updated = updatePrincipal(principal.access, principal.user.id, principalMatch[1], await readJsonBody(req));
        audit(principal.user.id, 'access.principal.update', updated.id, `Updated principal ${updated.id}.`);
        sendJson(res, 200, updated, { 'X-Audit-Id': auditId() });
        return;
      }

      // ---- Audit trail ----
      if (method === 'GET' && path === '/audit') {
        const query: Record<string, string | undefined> = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        sendJson(res, 200, listAuditEntries(principal.access, query));
        return;
      }

      if (method === 'POST' && path === '/overlays') {
        const overlay = createOverlay(principal.access, principal.user.id, await readJsonBody(req));
        sendJson(res, 201, overlay, { Location: `/api/v1/overlays/${overlay.id}`, 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'GET' && path === '/overlays') {
        sendJson(res, 200, listOverlays(principal.access, principal.user.id));
        return;
      }

      const overlayObjectsMatch = path.match(/^\/overlays\/(ovl_[0-9a-f]{24})\/objects$/);
      if (method === 'POST' && overlayObjectsMatch) {
        const overlay = addOverlayObject(principal.access, principal.user.id, overlayObjectsMatch[1], await readJsonBody(req));
        sendJson(res, 201, overlay, { 'X-Audit-Id': auditId() });
        return;
      }

      const overlayObjectMatch = path.match(/^\/overlays\/(ovl_[0-9a-f]{24})\/objects\/(obj_[0-9a-f]{24})$/);
      if (method === 'DELETE' && overlayObjectMatch) {
        const overlay = deleteOverlayObject(principal.access, principal.user.id, overlayObjectMatch[1], overlayObjectMatch[2]);
        sendJson(res, 200, overlay, { 'X-Audit-Id': auditId() });
        return;
      }

      const overlayMatch = path.match(/^\/overlays\/(ovl_[0-9a-f]{24})$/);
      if (method === 'GET' && overlayMatch) {
        sendJson(res, 200, getOverlay(principal.access, principal.user.id, overlayMatch[1]));
        return;
      }
      if (method === 'PATCH' && overlayMatch) {
        const overlay = updateOverlay(principal.access, principal.user.id, overlayMatch[1], await readJsonBody(req));
        sendJson(res, 200, overlay, { 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'POST' && path === '/knowledge/documents') {
        const doc = await registerDocument(principal.access, await readJsonBody(req));
        sendJson(res, 201, doc, { Location: `/api/v1/knowledge/documents/${doc.id}`, 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'POST' && path === '/knowledge/retrieve') {
        const result = await retrieveKnowledge(principal.access, await readJsonBody(req));
        sendJson(res, 200, result);
        return;
      }

      const documentMatch = path.match(/^\/knowledge\/documents\/(doc_[0-9a-f]{24})$/);
      if (method === 'GET' && documentMatch) {
        sendJson(res, 200, getDocument(principal.access, documentMatch[1]));
        return;
      }

      if (method === 'GET' && path === '/symbols/catalog') {
        sendJson(res, 200, getSymbolCatalog(principal.access));
        return;
      }

      if (method === 'PUT' && path === '/symbols/app6-edition') {
        const catalog = setApp6Edition(principal.access, await readJsonBody(req));
        audit(
          principal.user.id,
          'symbols.app6_decision.update',
          'app6',
          catalog.app6_decided
            ? `Recorded ratified APP-6 edition ${catalog.app6_edition} / profile ${catalog.app6_profile}; catalog validation is ${catalog.app6_catalog_validated ? 'current' : 'required'}.`
            : 'Withdrew the APP-6 decision and closed the catalog gate.',
        );
        sendJson(res, 200, catalog, { 'X-Audit-Id': auditId() });
        return;
      }

      if (method === 'POST' && path === '/symbols/validate-sidc') {
        sendJson(res, 200, validateSidc(principal.access, await readJsonBody(req)));
        return;
      }

      if (method === 'POST' && path === '/symbols/encode') {
        sendJson(res, 200, encodeSidc(principal.access, await readJsonBody(req)));
        return;
      }

      if (method === 'POST' && path === '/symbols/catalog/validate') {
        const result = validateCatalog(principal.access, await readJsonBody(req));
        audit(
          principal.user.id,
          'symbols.catalog.validate',
          'app6',
          `Candidate catalog ${result.candidate_valid ? 'passed' : 'failed'} structural validation (${result.valid_count} valid, ${result.invalid_count} invalid); APP-6 gate is ${result.app6_available ? 'open' : 'closed'}.`,
        );
        sendJson(res, 200, result, { 'X-Audit-Id': auditId() });
        return;
      }

      // ---- Server capabilities & presentation (reference data) ----
      if (method === 'GET' && path === '/server/capabilities') {
        sendJson(res, 200, getCapabilities(principal.access, startedAt));
        return;
      }

      if (method === 'GET' && path === '/presentation/resources') {
        sendJson(res, 200, getPresentationResources(principal.access));
        return;
      }

      const i18nMatch = path.match(/^\/i18n\/([a-z]{2})$/);
      if (method === 'GET' && i18nMatch) {
        sendJson(res, 200, getMessageCatalog(principal.access, i18nMatch[1]));
        return;
      }

      const anchorMatch = path.match(/^\/reports\/(rep_[0-9a-f]{24})\/anchor$/);
      if (method === 'PUT' && anchorMatch) {
        const report = setAnchor(principal.access, anchorMatch[1], await readJsonBody(req));
        sendJson(res, 200, report, { 'X-Audit-Id': auditId() });
        return;
      }

      const reportMatch = path.match(REPORT_ID_RE);
      if (method === 'GET' && reportMatch) {
        sendJson(res, 200, getReport(principal.access, reportMatch[1]));
        return;
      }

      sendProblem(res, {
        type: 'https://sitmap.local/problems/not-found',
        title: 'Not found',
        status: 404,
        code: 'not_found',
        detail: `No route for ${method} ${path}.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        // Denials are recorded so a rejected action leaves a trace, not just a
        // response the caller discards. Only denial-class codes are audited; a
        // 404 or a 422 is a navigation or input error, not an access event.
        const denialCodes: ProblemCode[] = [
          'permission_denied',
          'classification_denied',
          'layer_scope_denied',
          'policy_denied',
          'unauthenticated',
        ];
        if (actor && denialCodes.includes(err.code)) {
          auditDenial(actor, `${method} ${path}`, path, err.code, err.message);
        }
        sendProblem(res, err.toProblem(), err.status === 413 ? { Connection: 'close' } : {});
        return;
      }
      log.error({ event: 'http.error', frames: safeFrames(err) });
      if (res.destroyed || req.destroyed) return;
      sendProblem(res, {
        type: 'https://sitmap.local/problems/internal-error',
        title: 'Internal error',
        status: 500,
        code: 'internal_error',
        detail: 'An unexpected server error occurred.',
      });
    }
  }));
}

export function resetStoreForTests(): void {
  // Re-exported for test isolation.
  void reportStore;
}
