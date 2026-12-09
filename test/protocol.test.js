const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { validateIDToken, consumeSSE, modelCatalog, reasoningEffort } = require('../protocol');
const { ChatService } = require('../chat');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256' };
function jwt(claims, header = {}) {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test', ...header })).toString('base64url');
  const b = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return h + '.' + b + '.' + crypto.sign('sha256', Buffer.from(h + '.' + b), privateKey).toString('base64url');
}
test('validates signature, identity, nonce, expiry and audience before accepting an account', () => {
  const claims = { iss: 'https://auth.openai.com', sub: 'account-1', aud: 'client-1', exp: 1000, nonce: 'nonce-1' };
  const expected = { clientID: 'client-1', nonce: 'nonce-1', now: 100, subject: 'account-1' };
  assert.equal(validateIDToken(jwt(claims), [jwk], expected).sub, 'account-1');
  for (const override of [{ iss: 'https://evil.example' }, { aud: 'another-client' }, { exp: 99 }, { nonce: 'wrong' }, { sub: 'another-account' }]) assert.throws(() => validateIDToken(jwt({ ...claims, ...override }), [jwk], expected));
  assert.throws(() => validateIDToken(jwt(claims, { alg: 'none' }), [jwk], expected));
});
test('handles UTF-8 and CRLF split across streamed chunks', async () => {
  const bytes = Buffer.from('data: {"type":"response.output_text.delta","delta":"Привет"}\r\n\r\ndata: {"type":"response.completed"}\r\n\r\n');
  async function* body() { for (const byte of bytes) yield new Uint8Array([byte]); }
  const events = []; await consumeSSE(body(), e => events.push(e));
  assert.equal(events[0].delta, 'Привет'); assert.equal(events[1].type, 'response.completed');
});
test('uses account catalog order and supported Responses subscription request contract', async () => {
  assert.deepEqual(modelCatalog({ models: [{ slug: 'b', display_name: 'B', visibility: 'hidden' }, { slug: 'a', display_name: 'A', visibility: 'list' }] }), [{ id: 'a', name: 'A' }]);
  let request;
  const service = new ChatService({ access: async () => 'test-token' }, async (url, opts) => { request = { url, opts }; return new Response('data: {"type":"response.output_text.delta","delta":"Yes"}\n\ndata: {"type":"response.completed"}\n\n'); });
  let text = '';
  await service.stream({ model: 'available-model', messages: [{ role: 'user', text: 'Hello' }], onDelta: d => text += d });
  assert.equal(text, 'Yes'); assert.equal(request.url, 'https://api.openai.com/v1/responses');
  assert.deepEqual(JSON.parse(request.opts.body), { model: 'available-model', input: [{ role: 'user', content: 'Hello' }], store: false, stream: true });
});
test('rejects interrupted streams and surfaces in-stream plan limit errors', async () => {
  const interrupted = new ChatService({ access: async () => 'x' }, async () => new Response('data: {"type":"response.output_text.delta","delta":"x"}\n\n'));
  await assert.rejects(interrupted.stream({ model: 'm', messages: [], onDelta: () => {} }), /прервано/);
  const limit = new ChatService({ access: async () => 'x' }, async () => new Response('data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n'));
  await assert.rejects(limit.stream({ model: 'm', messages: [], onDelta: () => {} }), e => e.code === 'subscription_sharing_usage_limit_exceeded');
});
test('maps speed only to reasoning levels advertised by the selected model', () => {
  const model = { efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' };
  assert.equal(reasoningEffort(model, 'fast'), 'low');
  assert.equal(reasoningEffort(model, 'normal'), 'medium');
  assert.equal(reasoningEffort(model, 'deep'), 'high');
  assert.equal(reasoningEffort(model, 'maximum'), 'xhigh');
  assert.equal(reasoningEffort(model, 'fast', 'xhigh'), 'xhigh');
  assert.equal(reasoningEffort(model, 'fast', 'ultra'), 'low');
  assert.equal(reasoningEffort({ efforts: ['none', 'high'] }, 'fast'), 'none');
  assert.equal(reasoningEffort({}, 'fast'), undefined);
  assert.deepEqual(modelCatalog({ models: [{ slug: 'm', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }], default_reasoning_level: 'low' }] })[0].efforts, ['low', 'high']);
});
test('sends selected reasoning effort in the actual subscription request', async () => {
  let body;
  const service = new ChatService({ access: async () => 'test' }, async (_url, options) => { body = JSON.parse(options.body); return new Response('data: {"type":"response.completed"}\n\n'); });
  await service.stream({ model: 'm', effort: 'low', messages: [], onDelta: () => {} });
  assert.deepEqual(body.reasoning, { effort: 'low' });
});
