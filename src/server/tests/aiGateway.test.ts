import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../http/server.ts';
import { AI_ROLE_ENV } from '../adapters/external.ts';
import type { AiModelRole } from '../domain.ts';

let base: string;
let server: ReturnType<typeof createApp>;

before(async () => {
  server = createApp();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api/v1`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function login(username: string): Promise<string> {
  const res = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'dev-password' }),
  });
  return (await res.json()).token;
}

async function invoke(token: string, body: Record<string, unknown>) {
  return fetch(`${base}/ai/gateway/invoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

type OpenAiStubCall = { model: string; authorization: string | undefined; imageUrl?: string };

async function startOpenAiStub() {
  const calls: OpenAiStubCall[] = [];
  const stub = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const request = JSON.parse(raw) as {
        model: string;
        messages: Array<{ content: string | Array<{ image_url?: { url: string } }> }>;
      };
      const content = request.messages[1].content;
      const imageUrl = Array.isArray(content) ? content.find((part) => part.image_url)?.image_url?.url : undefined;
      const authorization = req.headers.authorization;
      calls.push({
        model: request.model,
        authorization: Array.isArray(authorization) ? authorization[0] : authorization,
        ...(imageUrl ? { imageUrl } : {}),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: `served ${request.model}` } }],
        usage: { prompt_tokens: 2, completion_tokens: 3 },
      }));
    });
  });
  await new Promise<void>((resolve) => stub.listen(0, resolve));
  const { port } = stub.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    calls,
    close: () => new Promise<void>((resolve) => stub.close(() => resolve())),
  };
}

async function withOpenAiRole(role: AiModelRole, run: (stub: Awaited<ReturnType<typeof startOpenAiStub>>) => Promise<void>) {
  const env = AI_ROLE_ENV[role];
  const names = [env.url, env.key, env.model];
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const stub = await startOpenAiStub();
  const model = `test-${role.toLowerCase()}`;
  process.env[env.url] = stub.url;
  process.env[env.key] = `secret-${role}`;
  process.env[env.model] = model;
  try {
    await run(stub);
  } finally {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await stub.close();
  }
}

async function withNoAiRoles(run: () => Promise<void>) {
  const names = Object.values(AI_ROLE_ENV).flatMap(({ url, key, model }) => [url, key, model]);
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  try {
    await run();
  } finally {
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test('a configured FAST_MODEL uses its own real endpoint and returns a draft', async () => {
  await withOpenAiRole('FAST_MODEL', async (stub) => {
    const token = await login('usr_operator_dev');
    const res = await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('X-Audit-Id'));
    const body = await res.json();

    assert.equal(body.draft, true, 'AI output is always a draft');
    assert.equal(body.simulated, false);
    assert.equal(body.adapter, 'openai-compatible');
    assert.equal(body.role, 'FAST_MODEL');
    assert.equal(body.model, 'test-fast_model');
    assert.equal(body.output, 'served test-fast_model');
    assert.equal(body.destination_kind, 'local');
    assert.ok(body.destination_id && body.provider);
    assert.equal(typeof body.latency_ms, 'number');
    assert.deepEqual(stub.calls, [{ model: 'test-fast_model', authorization: 'Bearer secret-FAST_MODEL' }]);

    const policyResponse = await fetch(`${base}/ai/policies`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const policies = await policyResponse.json();
    assert.equal(
      policies.find((policy: { role: string }) => policy.role === 'FAST_MODEL').model,
      'test-fast_model',
      'the visible policy reflects the configured model ID',
    );
  });
});

test('the caller names a logical role, and a provider never leaks into the request', async () => {
  await withOpenAiRole('REASONING_MODEL', async (stub) => {
    const token = await login('usr_operator_dev');
    const res = await invoke(token, { role: 'REASONING_MODEL', classification: 'INTERNAL' });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.role, 'REASONING_MODEL');
    assert.equal(body.model, 'test-reasoning_model');
    assert.deepEqual(stub.calls.map((call) => call.model), ['test-reasoning_model']);
  });
});

test('policy is fail-closed: no matching policy denies the call', async () => {
  const token = await login('usr_operator_dev');
  // There is no policy row for RESTRICTED, so this must be denied, not defaulted.
  const res = await invoke(token, { role: 'FAST_MODEL', classification: 'RESTRICTED' });
  assert.equal(res.status, 403);
  const problem = await res.json();
  assert.equal(problem.code, 'policy_denied');
  assert.match(problem.detail, /fail-closed/i);
});

test('the router does not widen permission by substituting a destination', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, {
    role: 'FAST_MODEL',
    classification: 'INTERNAL',
    destination_id: 'some-cloud-endpoint',
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'policy_denied');
});

test('VISION_MODEL requires a vision-capable destination', async () => {
  await withOpenAiRole('VISION_MODEL', async (stub) => {
    const token = await login('usr_operator_dev');
    const ok = await invoke(token, { role: 'VISION_MODEL', classification: 'INTERNAL' });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.role, 'VISION_MODEL');
    assert.equal(body.model, 'test-vision_model');
    assert.deepEqual(stub.calls.map((call) => call.model), ['test-vision_model']);
  });
});

test('vision ingestion sends the image to the governed role and preserves draft provenance in citations', async () => {
  await withOpenAiRole('VISION_MODEL', async (stub) => {
    const token = await login('usr_operator_dev');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBQsAAAAASUVORK5CYII=';
    const uploaded = await fetch(`${base}/knowledge/documents`, {
      method: 'POST', headers,
      body: JSON.stringify({
        title: 'Vision fixture', classification: 'INTERNAL', layer: 'training-libya',
        checksum: 'vision-fixture', image_extractor: 'vision', media_type: 'image/png', image_base64: image,
      }),
    });
    assert.equal(uploaded.status, 201);
    const document = await uploaded.json();
    assert.equal(document.extraction_method, 'vision');
    assert.equal(document.simulated, false);
    assert.equal(stub.calls[0].imageUrl, `data:image/png;base64,${image}`);
    const retrieved = await fetch(`${base}/knowledge/retrieve`, {
      method: 'POST', headers, body: JSON.stringify({ query: 'served test-vision_model' }),
    });
    assert.equal(retrieved.status, 200);
    const { chunks } = await retrieved.json();
    assert.equal(chunks.find((chunk: { citation: { document_id: string } }) =>
      chunk.citation.document_id === document.id)?.citation.extraction_method, 'vision');
  });
});

test('a caller without ai.invoke is denied (viewer)', async () => {
  const viewer = await login('usr_viewer_dev');
  const res = await invoke(viewer, { role: 'FAST_MODEL', classification: 'INTERNAL' });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'permission_denied');
});

test('an unknown role is a validation error, not a policy denial', async () => {
  const token = await login('usr_operator_dev');
  const res = await invoke(token, { role: 'SUPER_MODEL', classification: 'INTERNAL' });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).code, 'validation_error');
});

test('the policy matrix lists explicit rows for the caller org only', async () => {
  const token = await login('usr_operator_dev');
  const res = await fetch(`${base}/ai/policies`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const rows = await res.json();
  assert.ok(Array.isArray(rows));
  assert.ok(rows.length >= 3);
  for (const row of rows) {
    assert.equal(row.org_id, 'org_training');
    assert.ok(['FAST_MODEL', 'REASONING_MODEL', 'VISION_MODEL'].includes(row.role));
  }
  const vision = rows.find((r: { role: string }) => r.role === 'VISION_MODEL');
  assert.equal(vision.vision, true, 'the vision row is explicitly vision-capable');
});

test('the gateway response never carries prompt or secret content', async () => {
  await withOpenAiRole('FAST_MODEL', async () => {
    const token = await login('usr_operator_dev');
    const res = await invoke(token, {
      role: 'FAST_MODEL',
      classification: 'INTERNAL',
      task: 'non-sensitive task label',
      prompt_digest: 'sha256:deadbeef',
    });
    const body = await res.json();
    const raw = JSON.stringify(body);
    assert.equal(res.status, 200);
    assert.equal(body.prompt, undefined);
    assert.equal(body.secret, undefined);
    assert.doesNotMatch(raw, /secret-FAST_MODEL/);
  });
});

// ---- Per-role adapters: real HTTP when configured, never a fallback --------

test('an unconfigured role returns 503 instead of a stub', async () => {
  await withNoAiRoles(async () => {
    const shared = await startOpenAiStub();
    const previous = process.env.SITMAP_AI_BASE_URL;
    process.env.SITMAP_AI_BASE_URL = shared.url;
    try {
      const token = await login('usr_operator_dev');
      const res = await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' });
      assert.equal(res.status, 503);
      const problem = await res.json();
      assert.equal(problem.code, 'not_configured');
      assert.match(problem.detail, /FAST_MODEL/);
      assert.deepEqual(shared.calls, [], 'a shared endpoint is not reused for unconfigured roles');
    } finally {
      if (previous === undefined) delete process.env.SITMAP_AI_BASE_URL;
      else process.env.SITMAP_AI_BASE_URL = previous;
      await shared.close();
    }
  });
});

test('a role never borrows another role endpoint', async () => {
  await withNoAiRoles(async () => {
    await withOpenAiRole('REASONING_MODEL', async (stub) => {
      const token = await login('usr_operator_dev');
      const res = await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL' });
      assert.equal(res.status, 503);
      assert.equal((await res.json()).code, 'not_configured');
      assert.deepEqual(stub.calls, []);
    });
  });
});

test('a configured but unreachable role fails closed', async () => {
  await withNoAiRoles(async () => {
    const env = AI_ROLE_ENV.FAST_MODEL;
    process.env[env.url] = 'http://127.0.0.1:9/v1';
    process.env[env.model] = 'fast-model';
    const token = await login('usr_operator_dev');
    const res = await invoke(token, { role: 'FAST_MODEL', classification: 'INTERNAL', task: 'analysis' });
    assert.equal(res.status, 503);
    const problem = await res.json();
    assert.equal(problem.code, 'not_configured');
  });
});
