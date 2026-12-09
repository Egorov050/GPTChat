'use strict';
const https = require('node:https');
const http = require('node:http');
const dns = require('node:dns');
const { Readable, PassThrough } = require('node:stream');
const { spawn } = require('node:child_process');
dns.setDefaultResultOrder('ipv4first');
const agent = new https.Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 1000 });
function nativeFetch(address, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(address), headers = { ...options.headers };
    let body = options.body;
    if (body instanceof URLSearchParams) { body = body.toString(); headers['Content-Type'] ||= 'application/x-www-form-urlencoded'; }
    if (body != null) headers['Content-Length'] = Buffer.byteLength(body);
    const client = url.protocol === 'https:' ? https : http;
    if (!['https:', 'http:'].includes(url.protocol)) return reject(new Error('Unsupported transport'));
    const request = client.request(url, { method: options.method || 'GET', headers, agent: url.protocol === 'https:' ? agent : undefined }, response => {
      clearTimeout(connectTimer);
      response.once('close', () => options.signal?.removeEventListener('abort', abort));
      const noBody = options.method === 'HEAD' || [204, 205, 304].includes(response.statusCode);
      resolve(new Response(noBody ? null : Readable.toWeb(response), { status: response.statusCode, statusText: response.statusMessage, headers: response.headers }));
    });
    const fail = () => { const error = new Error('Соединение не ответило вовремя'); error.code = 'ETIMEDOUT'; request.destroy(error); };
    const connectTimer = setTimeout(fail, options.connectTimeout || 8000);
    const abort = () => request.destroy(options.signal.reason || Object.assign(new Error('Остановлено'), { name: 'AbortError' }));
    if (options.signal?.aborted) { clearTimeout(connectTimer); abort(); }
    else options.signal?.addEventListener('abort', abort, { once: true });
    request.setTimeout(options.idleTimeout || 45000, fail);
    request.on('socket', socket => socket.setNoDelay(true));
    request.on('error', error => { clearTimeout(connectTimer); options.signal?.removeEventListener('abort', abort); reject(error); });
    request.end(body);
  });
}
// macOS curl uses the system TLS/HTTP stack and streams SSE without Chromium's
// intermittent connection resets. Secrets and request data go through stdin,
// never command-line arguments, shell commands or temporary files.
function curlFetch(address, options = {}, spawnProcess = spawn) {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(options.signal.reason);
    const url = new URL(address);
    if (url.protocol !== 'https:') return reject(new Error('System transport requires HTTPS'));
    const quote = value => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n') + '"';
    const headers = { ...options.headers };
    let payload = options.body;
    if (payload instanceof URLSearchParams) { payload = payload.toString(); headers['Content-Type'] ||= 'application/x-www-form-urlencoded'; }
    const configuration = ['url = ' + quote(url.href), 'request = ' + quote(options.method || 'GET'), 'header = "Expect:"'];
    for (const [key, value] of Object.entries(headers)) configuration.push('header = ' + quote(key + ': ' + value));
    if (payload != null) configuration.push('data-binary = ' + quote(payload));
    const child = spawnProcess('/usr/bin/curl', ['--config', '-', '--silent', '--show-error', '--no-buffer', '--include', '--suppress-connect-headers', '--proto', '=https', '--connect-timeout', String((options.connectTimeout || 8000) / 1000)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const body = new PassThrough(); body.on('error', () => {});
    let header = Buffer.alloc(0), receivedHeaders = false, diagnostic = '', stopped = false;
    let headerTimer, idleTimer;
    const cleanup = () => { clearTimeout(headerTimer); clearTimeout(idleTimer); options.signal?.removeEventListener('abort', abort); };
    const fail = error => { if (stopped) return; stopped = true; cleanup(); child.kill(); body.destroy(error); reject(error); };
    const timedOut = () => fail(Object.assign(new Error('Соединение не ответило вовремя'), { code: 'ETIMEDOUT' }));
    headerTimer = setTimeout(timedOut, options.connectTimeout || 8000);
    const abort = () => fail(options.signal.reason || Object.assign(new Error('Остановлено'), { name: 'AbortError' }));
    options.signal?.addEventListener('abort', abort, { once: true });
    child.on('error', fail); child.stdin.on('error', error => { if (error.code !== 'EPIPE') fail(error); });
    child.stderr.on('data', data => { diagnostic = (diagnostic + data.toString()).slice(-2000); });
    function write(data) { if (data.length && !body.write(data)) { child.stdout.pause(); body.once('drain', () => child.stdout.resume()); } }
    child.stdout.on('data', data => {
      if (receivedHeaders) { clearTimeout(idleTimer); idleTimer = setTimeout(timedOut, options.idleTimeout || 45000); }
      if (receivedHeaders) return write(data);
      header = Buffer.concat([header, data]);
      if (header.length > 128 * 1024) return fail(new Error('Слишком большой HTTP-заголовок'));
      let boundary;
      while ((boundary = header.indexOf('\r\n\r\n')) >= 0) {
        const block = header.subarray(0, boundary).toString('latin1'); header = header.subarray(boundary + 4);
        const lines = block.split('\r\n'); const match = /^HTTP\/\S+ (\d{3})(?: (.*))?$/.exec(lines.shift());
        if (!match) return fail(new Error('Некорректный ответ сетевого транспорта'));
        const status = Number(match[1]); if (status < 200) continue;
        const responseHeaders = new Headers();
        for (const line of lines) { const colon = line.indexOf(':'); if (colon > 0) responseHeaders.append(line.slice(0, colon), line.slice(colon + 1).trim()); }
        receivedHeaders = true;
        clearTimeout(headerTimer); idleTimer = setTimeout(timedOut, options.idleTimeout || 45000);
        const noBody = options.method === 'HEAD' || [204, 205, 304].includes(status);
        resolve(new Response(noBody ? null : Readable.toWeb(body), { status, statusText: match[2] || '', headers: responseHeaders }));
        write(header); header = Buffer.alloc(0); break;
      }
    });
    child.on('close', code => {
      cleanup();
      if (stopped) return;
      if (code !== 0 || !receivedHeaders) {
        const error = new Error(code === 28 ? 'Соединение не ответило вовремя' : 'Сетевое соединение прервано' + (diagnostic ? ': ' + diagnostic.trim() : ''));
        error.code = code === 28 ? 'ETIMEDOUT' : 'ECONNRESET'; fail(error);
      } else { stopped = true; body.end(); }
    });
    body.on('close', () => { if (!stopped) { stopped = true; cleanup(); child.kill(); } });
    child.stdin.end(configuration.join('\n') + '\n');
  });
}
let systemPreferred = false;
async function httpFetch(address, options = {}) {
  if (process.platform !== 'darwin' || new URL(address).protocol !== 'https:') return nativeFetch(address, options);
  // Catalog/discovery reads can safely race both stacks. Remember the winner so
  // an actual generation uses the working route without duplicate generation.
  if (!options.method || options.method === 'GET') {
    const controllers = [new AbortController(), new AbortController()];
    try {
      const winner = await Promise.any([nativeFetch, curlFetch].map((fetch, index) => fetch(address, { ...options,
        signal: options.signal ? AbortSignal.any([options.signal, controllers[index].signal]) : controllers[index].signal
      }).then(async response => {
        const bytes = await response.arrayBuffer();
        return { response: new Response([204, 205, 304].includes(response.status) ? null : bytes, { status: response.status, statusText: response.statusText, headers: response.headers }), index };
      })));
      systemPreferred = winner.index === 1; controllers[1 - winner.index].abort();
      return winner.response;
    } catch (error) {
      controllers.forEach(controller => controller.abort());
      throw options.signal?.aborted ? options.signal.reason : error.errors?.at(-1) || error;
    }
  }
  const primary = systemPreferred ? curlFetch : nativeFetch;
  const fallback = systemPreferred ? nativeFetch : curlFetch;
  try { return await primary(address, options); }
  catch (error) {
    if (options.signal?.aborted) throw error;
    options.onReconnect?.();
    const response = await fallback(address, options);
    systemPreferred = !systemPreferred;
    return response;
  }
}
module.exports = { httpFetch, nativeFetch, curlFetch };
