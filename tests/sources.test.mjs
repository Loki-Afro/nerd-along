import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLoader } from './helpers/load-source.mjs';
import { article } from './helpers/fixtures.mjs';

const config = { enabled: true, endpoint: 'https://example.org/chat', model: 'configured-model', interests: ['railway'], articleTextConsent: true };

test('narration endpoints reject credentials, HTTP, queries and fragments', () => {
  const { narrationUrl } = sourceLoader()('src/sources.ts');
  for (const url of ['http://example.org/chat', 'https://user:pass@example.org/chat',
    'https://example.org/chat?token=secret', 'https://example.org/chat#fragment']) {
    assert.throws(() => narrationUrl(url), /HTTPS endpoint/);
  }
  assert.equal(narrationUrl(' https://example.org/chat '), config.endpoint);
});

test('AI receives configured interests and article passages including distant keyword matches', async () => {
  let request;
  const { narrate } = sourceLoader({}, {
    fetch: async (url, options) => {
      request = { url, ...options };
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'A railway fact.' } }] }) };
    },
  })('src/sources.ts');
  const body = 'General history and landscape. '.repeat(2_000) + 'This railway once carried minerals.';
  assert.equal(await narrate(article(), body, config, 'user-token'), 'A railway fact.');
  assert.equal(request.url, config.endpoint);
  assert.equal(request.headers.Authorization, 'Bearer user-token');
  const payload = JSON.parse(request.body);
  const data = JSON.parse(payload.messages[1].content);
  assert.equal(payload.model, config.model);
  assert.deepEqual(data.interests, ['railway']);
  assert.ok(data.passages.join(' ').includes('This railway once carried minerals.'));
  assert.ok(data.passages.join(' ').length <= 24_000);
});

test('empty AI output and HTTP errors are rejected for discovery to handle', async () => {
  for (const response of [{ ok: false, status: 503 }, { ok: true, json: async () => ({ choices: [] }) }]) {
    const { narrate } = sourceLoader({}, { fetch: async () => response })('src/sources.ts');
    await assert.rejects(narrate(article(), 'Downloaded text.', config, null), /HTTP 503|no narration/);
  }
});
