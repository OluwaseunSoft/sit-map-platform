import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createApp } from '../http/server.ts';
import { loadAiSettings } from '../store/aiSettings.ts';
import { reportStore } from '../store/reportStore.ts';

test('Administrator configures, tests and disables a role without leaking credentials', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'sitmap-ai-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  loadAiSettings(relative(process.cwd(), dir));
  const calls: Array<[string | undefined, string | undefined]> = [];
  let payload = '';
  let limitCode = '';
  const provider = createServer(async (req, res) => {
    payload = '';
    for await (const chunk of req) payload += chunk;
    if (limitCode) {
      res.writeHead(429, { 'Retry-After': '30' });
      res.end(JSON.stringify({ error: { code: limitCode, message: 'private provider detail' } }));
      return;
    }
    if (req.url === '/denied/models') {
      res.writeHead(401).end('private provider detail');
      return;
    }
    calls.push([req.url, req.headers.authorization]);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url?.endsWith('/models')
      ? { data: [{ id: 'demo' }] } : { choices: [{ message: { content: 'draft' } }] }));
  });
  const app = createApp();
  for (const server of [provider, app]) {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.close(); });
  }
  const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port + '/api/v1';
  const url = 'http://127.0.0.1:' + (provider.address() as AddressInfo).port + '/v1';
  async function request(path: string, token: string, body?: unknown, method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function login(username: string) {
    return (await (await request('/auth/session', '', { username, password: 'dev-password' })).json()).token;
  }
  const admin = await login('usr_admin_dev');
  const user = await login('usr_operator_dev');
  const path = '/ai/settings';
  const role = { provider: 'custom', url, role: 'FAST_MODEL', model: 'demo', classifications: ['INTERNAL'] };
  const secret = 'private-key-fixture';
  const save = (roles: unknown[], enabled = true) => request(path, admin, { enabled, roles }, 'PUT');
  const invoke = (classification = 'INTERNAL') => request('/ai/gateway/invoke', user, { role: role.role, classification });
  assert.equal((await request(path, user)).status, 403);
  assert.equal((await request(path, user, {}, 'PUT')).status, 403);
  assert.equal((await request(path + '/test', user, role)).status, 403);
  assert.equal((await save([{ ...role, url: 'http://untrusted.example' }])).status, 422);
  assert.equal((await save([{ ...role, url: 'https://api.openai.com/v1', classifications: ['RESTRICTED'] }])).status, 422);
  assert.equal((await save([role, role])).status, 422);
  assert.equal(calls.length, 0);
  const result = await save([{ ...role, apiKey: secret }]);
  assert.equal(result.status, 200);
  assert.ok(!(await result.text()).includes(secret));
  assert.ok(!readFileSync(join(dir, 'gateway.enc')).includes(secret));
  loadAiSettings(dir);
  const settings = await (await request(path, admin)).json();
  assert.equal(settings.roles[0].hasKey, true);
  assert.equal(settings.roles[0].apiKey, undefined);
  assert.equal((await request(path + '/test', admin, role)).status, 200);
  assert.equal((await invoke()).status, 200);
  assert.deepEqual(calls, [['/v1/models', 'Bearer ' + secret], ['/v1/chat/completions', 'Bearer ' + secret]]);
  const denied = await request(path + '/test', admin, { ...role, url: url.replace('/v1', '/denied'), apiKey: secret });
  assert.equal(denied.status, 503);
  const failure = await denied.text();
  assert.match(failure, /Authentication failed \(401\)/);
  assert.doesNotMatch(failure, /private provider detail|private-key-fixture/);
  const missing = await request(path + '/test', admin, { ...role, model: 'missing' });
  assert.match((await missing.json()).detail, /exact model ID/);
  assert.equal((await invoke('PUBLIC')).status, 403);
  assert.equal((await save([], false)).status, 200);
  loadAiSettings(dir);
  assert.equal((await invoke()).status, 503);
  await request('/health', '');
  assert.equal(calls.length, 3);
  const replacement = 'replacement-key-fixture';
  const rotated = await save([{ ...role, apiKey: replacement }]);
  assert.equal(rotated.status, 200);
  assert.ok(!(await rotated.text()).includes(replacement));
  loadAiSettings(dir);
  assert.equal((await invoke()).status, 200);
  assert.deepEqual(calls.at(-1), ['/v1/chat/completions', 'Bearer ' + replacement]);
  const cleared = await save([{ ...role, provider: 'openai', url: '', model: '', apiKey: '' }], false);
  assert.equal(cleared.status, 200);
  loadAiSettings(dir);
  assert.equal((await (await request(path, admin)).json()).roles[0].hasKey, false);
  assert.equal((await save([{ ...role, url: url + '/other', classifications: ['PUBLIC'] }])).status, 200);
  assert.equal((await invoke()).status, 403);
  assert.equal((await invoke('PUBLIC')).status, 200);
  assert.deepEqual(calls.at(-1), ['/v1/other/chat/completions', undefined]);
  const make = (classification: 'PUBLIC' | 'INTERNAL' | 'RESTRICTED', layer = 'training-libya') =>
    reportStore.create({
      created_by: 'fixture', status: 'pending', location: { kind: 'unplaced' },
      handling: { layer, classification, criticality: 'routine', reliability: 'B', credibility: '2' },
      provenance: { original_text: 'account-' + classification, sender: 'hidden-sender', source_category: 'field_report' },
    }).id;
  const visible = make('PUBLIC');
  const ask = (report_ids: string[], token = user) => request('/ai/copilot', token, {
    role: role.role, question: 'Summarize', report_ids, classification: 'PUBLIC',
  });
  const before = calls.length;
  assert.equal((await ask([], user)).status, 422);
  assert.equal((await ask([visible], await login('usr_reviewer_dev'))).status, 403);
  assert.equal((await ask([visible, make('RESTRICTED')])).status, 404);
  assert.equal((await ask([make('PUBLIC', 'private')])).status, 404);
  const internal = make('INTERNAL');
  assert.equal((await ask([internal])).status, 403);
  assert.equal((await ask([visible, internal])).status, 422);
  assert.equal(calls.length, before);
  const answer = await (await ask([visible])).json();
  assert.equal(answer.output, 'draft');
  assert.deepEqual(answer.sources, [{ id: visible, revision: 1 }]);
  assert.match(payload, /account-PUBLIC/);
  assert.doesNotMatch(payload, /hidden-sender|account-INTERNAL|account-RESTRICTED/);
  for (const [code, expected] of Object.entries({
    credit_balance_exhausted: /credits are exhausted/,
    insufficient_quota: /quota exhausted/,
    rate_limit_exceeded: /at least 30 seconds/,
    unknown: /HTTP 429/,
  })) {
    limitCode = code;
    const response = await ask([visible]);
    assert.equal(response.status, 503);
    const detail = (await response.json()).detail;
    assert.match(detail, expected);
    assert.doesNotMatch(detail, /private provider detail/);
  }
});
