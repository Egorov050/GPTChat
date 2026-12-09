const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { httpFetch } = require('../transport');
const { ChatService } = require('../chat');
const { curlFetch } = require('../transport');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
function fakeCurl(run) {
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => { child.killed = true; child.emit('close', null); };
  return { child, spawn: (_path, args) => { child.args = args; setImmediate(() => run?.(child)); return child; } };
}
const delta = text => `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: text })}\n\n`;
const done = 'data: {"type":"response.completed"}\n\n';
test('native transport delivers first SSE delta before the server finishes its response', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const server = http.createServer(async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(delta('Привет'));
    await gate; res.end(delta(' мир') + done);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { release(); server.closeAllConnections(); server.close(); });
  const service = new ChatService({ access: async () => 'test' }, (_url, options) => httpFetch(`http://127.0.0.1:${server.address().port}`, options));
  const chunks = []; let first;
  const firstChunk = new Promise(resolve => { first = resolve; });
  const timeout = setTimeout(() => { release(); first(); }, 1500); t.after(() => clearTimeout(timeout));
  const pending = service.stream({ model: 'test', messages: [], onDelta: value => { chunks.push(value); first(); } });
  await firstChunk;
  assert.deepEqual(chunks, ['Привет']); release();
  assert.equal(await pending, 'Привет мир');
});
test('retries Chromium connection-closed and timed-out failures immediately', async () => {
  let calls = 0; const retries = [];
  const service = new ChatService({ access: async () => 'test' }, async () => {
    if (++calls < 3) throw new Error(calls === 1 ? 'net::ERR_CONNECTION_CLOSED' : 'net::ERR_TIMED_OUT');
    return new Response(delta('ok') + done);
  });
  assert.equal(await service.stream({ model: 'm', messages: [], onDelta() {}, onRetry: value => retries.push(value) }), 'ok');
  assert.equal(calls, 3); assert.deepEqual(retries.map(r => r.attempt), [1, 2]);
});
test('reports partial attempt separately before retrying and respects user cancellation and quota', async () => {
  let calls = 0; const attempts = [''];
  const service = new ChatService({ access: async () => 'test' }, async () => new Response(++calls === 1 ? delta('partial') : delta('complete') + done));
  assert.equal(await service.stream({ model: 'm', messages: [], onDelta: d => { attempts[attempts.length - 1] += d; }, onRetry: value => { assert.equal(value.partial, 'partial'); attempts.push(''); } }), 'complete');
  assert.deepEqual(attempts, ['partial', 'complete']);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(service.stream({ model: 'm', messages: [], signal: controller.signal, onDelta() {} }), { name: 'AbortError' });
  assert.equal(calls, 2);
  let quotaCalls = 0;
  const quota = new ChatService({ access: async () => 'test' }, async () => { quotaCalls++; return new Response(JSON.stringify({ error: { code: 'subscription_sharing_usage_limit_exceeded' } }), { status: 429 }); });
  await assert.rejects(quota.stream({ model: 'm', messages: [], onDelta() {} }), e => e.status === 429);
  assert.equal(quotaCalls, 1);
});
test('system transport enforces a response-header deadline independently of TLS connect timeout', async () => {
  const { child, spawn } = fakeCurl();
  await assert.rejects(curlFetch('https://example.test/responses', { connectTimeout: 25, headers: { Authorization: 'Bearer private-test-token' }, body: '{"stream":true}' }, spawn), e => e.code === 'ETIMEDOUT');
  assert.equal(child.killed, true);
  assert.equal(child.args.some(arg => arg.includes('private-test-token')), false);
  assert.equal(child.args.includes('--max-time'), false);
});
test('system transport keeps active SSE streams alive while bounding silence and respecting abort', async () => {
  const { spawn } = fakeCurl(child => {
    child.stdout.write('HTTP/2 200\r\nContent-Type: text/event-stream\r\n\r\n' + delta('first'));
    const timer = setInterval(() => child.stdout.write(delta('next')), 15);
    setTimeout(() => { clearInterval(timer); child.stdout.write(done); child.stdout.end(); child.emit('close', 0); }, 90);
  });
  const response = await curlFetch('https://example.test/responses', { connectTimeout: 200, idleTimeout: 50 }, spawn);
  const text = await response.text(); assert.ok(text.includes('first')); assert.ok(text.includes('response.completed'));
  const silent = fakeCurl(child => child.stdout.write('HTTP/2 200\r\nContent-Type: text/event-stream\r\n\r\n'));
  const hanging = await curlFetch('https://example.test/responses', { connectTimeout: 200, idleTimeout: 25 }, silent.spawn);
  await assert.rejects(hanging.text(), e => e.code === 'ETIMEDOUT');
  const controller = new AbortController(); const cancel = fakeCurl();
  const pending = curlFetch('https://example.test/responses', { signal: controller.signal }, cancel.spawn);
  controller.abort(); await assert.rejects(pending, { name: 'AbortError' }); assert.equal(cancel.child.killed, true);
});
