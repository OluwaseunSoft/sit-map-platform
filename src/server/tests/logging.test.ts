import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('file logs correlate HTTP, AI and audit events without sensitive content', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sitmap-logs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { createServer } from 'node:http';
    import { configureLogging, withRequest, timedAi, log } from './src/server/logging.ts';
    import { auditStore } from './src/server/store/auditStore.ts';
    configureLogging();
    const app = createServer((req, res) => withRequest(req, res, async () => {
      log.info({ apiKey: 'SECRET' });
      auditStore.record({ actor: 'test', action: 'GET /SECRET', outcome: 'denied',
        target: 'SECRET', summary: 'SECRET' });
      await timedAi('models', async () => { throw Error('SECRET'); }).catch(() => {});
      res.writeHead(403).end();
    }));
    await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
    await fetch('http://127.0.0.1:' + app.address().port + '/api/v1/ai/SECRET?q=SECRET',
      { headers: { authorization: 'SECRET' } });
    app.close();
  `], { env: { ...process.env, SITMAP_LOG_DIR: dir, LOG_LEVEL: 'debug' }, encoding: 'utf8' });
  const server = readFileSync(join(dir, 'server.log'), 'utf8');
  const audit = readFileSync(join(dir, 'audit.log'), 'utf8');
  assert.doesNotMatch(stdout + server + audit, /SECRET/);
  const events = server.trim().split('\n').map(line => JSON.parse(line));
  const id = JSON.parse(audit).requestId;
  assert.ok(id);
  assert.ok(events.every(e => e.requestId === id));
  assert.ok(events.some(e => e.event === 'ai.gateway' && !e.success));
  assert.ok(events.some(e => e.event === 'http.finish' && e.status === 403 && e.route === '/ai'));
});
