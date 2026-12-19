import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import pino from 'pino';
import { createStream } from 'rotating-file-stream';

const context = new AsyncLocalStorage<string>();
const options = {
  timestamp: pino.stdTimeFunctions.isoTime,
  mixin: () => ({ requestId: context.getStore() }),
  redact: ['authorization', 'cookie', 'password', 'token', 'apiKey', 'prompt', 'headers', 'body'],
};
export let log = pino(options);
let audit = log;

// Only the server entry point opens files. Library consumers keep stdout.
export function configureLogging() {
  const path = process.env.SITMAP_LOG_DIR || 'data/logs';
  const maxFiles = Number(process.env.SITMAP_LOG_RETENTION ?? 14);
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1) throw new Error('Invalid SITMAP_LOG_RETENTION');
  function file(name: string) {
    const stream = createStream(name, {
      path, interval: '1d', intervalBoundary: true, maxFiles, mode: 0o600,
    });
    stream.on('error', () => console.error('Log file unavailable', name));
    return stream;
  }
  const level = process.env.LOG_LEVEL?.trim().toLowerCase() || 'info';
  log = pino({ ...options, level }, pino.multistream([
    { level: 'trace', stream: process.stdout },
    { level: 'trace', stream: file('server.log') },
  ]));
  audit = pino(options, file('audit.log'));
}

export function recordAudit(entry: { id: string; actor: string; action: string; outcome: string; code?: string }) {
  // Denial actions include raw paths. Summaries and targets may contain user input.
  const { id, actor, action, outcome, code } = entry;
  audit.info({ event: 'audit', auditId: id, actor, outcome, code,
    action: outcome === 'denied' ? 'access.denied' : action });
}

export function withRequest(req: IncomingMessage, res: ServerResponse, handle: () => Promise<void>) {
  const requestId = randomUUID();
  return context.run(requestId, () => {
    const start = performance.now();
    const path = req.url?.split(/[?#]/, 1)[0].replace(/^\/api\/v1(?=\/|$)/, '') || '/';
    const resource = path.split('/')[1];
    const route = /^(health|auth|reports|ai|audit|settings|access|products|places|collation-runs|workflow-runs|rfis|web|layers|incidents|overlays|knowledge|symbols|server|presentation|login|register)$/.test(resource)
      ? '/' + resource : path === '/' ? '/' : 'other';
    const fields = { requestId, method: req.method, route };
    log.debug({ ...fields, event: 'http.start' });
    res.once('close', () => {
      const completed = res.writableFinished;
      const status = completed ? res.statusCode : undefined;
      const level = !completed ? 'warn' : res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      log[level]({ ...fields, event: completed ? 'http.finish' : 'http.abort',
        status, durationMs: Math.round(performance.now() - start) });
    });
    return handle();
  });
}

export function safeFrames(error: unknown) {
  return error instanceof Error ? error.stack?.split('\n').filter(line => /^    at /.test(line)).slice(0, 12) : undefined;
}

export async function timedAi<T>(operation: string, run: () => Promise<T>) {
  const start = performance.now();
  let success = false;
  try {
    const result = await run();
    success = true;
    return result;
  } finally {
    log[success ? 'info' : 'warn']({ event: 'ai.gateway', operation, success,
      durationMs: Math.round(performance.now() - start) });
  }
}
