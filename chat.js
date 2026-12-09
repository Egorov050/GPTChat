'use strict';
const { consumeSSE, modelCatalog } = require('./protocol');
const ROOT = 'https://api.openai.com/v1';
function retryable(error) {
  if (error.code?.includes('usage_limit') || error.code?.includes('not_eligible')) return false;
  return [408, 500, 502, 503, 504].includes(error.status) || /TIMED_OUT|TIMEOUT|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR|ERR_CONNECTION_|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED|EPIPE|network|fetch failed|aborted|прерван|вовремя/i.test(error.code + ' ' + error.message + ' ' + (error.cause?.code || ''));
}
class ChatService {
  constructor(auth, fetch, attachments) { this.auth = auth; this.fetch = fetch; this.attachments = attachments; }
  async request(route, options = {}, attempt = 0) {
    try {
    const token = await this.auth.access();
    const res = await this.fetch(ROOT + route, { ...options, headers: { 'Authorization': 'Bearer ' + token, ...options.headers }, signal: options.signal || AbortSignal.timeout(30000) });
    if (!res.ok) {
      let body; try { body = await res.json(); } catch { body = {}; }
      const code = body.error?.code;
      const error = new Error(`HTTP ${res.status}: ${body.error?.message || body.detail || res.statusText}${code ? ' [' + code + ']' : ''}`);
      error.code = code; error.status = res.status; error.requestID = res.headers.get('x-request-id'); throw error;
    }
    return res;
    } catch (error) {
      if (options.signal?.aborted || (options.method && options.method !== 'GET') || attempt >= 2 || !retryable(error)) throw error;
      return this.request(route, options, attempt + 1);
    }
  }
  async models() { return modelCatalog(await (await this.request('/models')).json()); }
  async stream({ model, effort, messages, signal, onDelta, onFirstToken, onHeaders, onReconnect, onRetry, maxRetries = 2 }) {
    const input = this.attachments ? await this.attachments.messages(messages) : messages.map(m => ({ role: m.role, content: m.text }));
    const body = JSON.stringify({ model, ...(effort ? { reasoning: { effort } } : {}), input, store: false, stream: true });
    for (let attempt = 0; ; attempt++) {
      let completed = false, first = true, text = '';
      try {
        signal?.throwIfAborted();
        const response = await this.request('/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache' }, signal, body, onReconnect });
        onHeaders?.();
        await consumeSSE(response.body, event => {
          if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
            if (first) { first = false; onFirstToken?.(); }
            text += event.delta; onDelta(event.delta);
          } else if (event.type === 'response.completed') completed = true;
          else if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
            const detail = event.response?.error || event.error || event;
            const error = new Error(detail.message || detail.code || 'Ответ не завершён'); error.code = detail.code; throw error;
          }
        });
        if (!completed) throw new Error('Соединение прервано до завершения ответа');
        return text;
      } catch (error) {
        if (signal?.aborted || attempt >= maxRetries || !retryable(error)) throw error;
        onRetry?.({ attempt: attempt + 1, total: maxRetries, partial: text, message: error.message });
        if (attempt > 0) await new Promise((resolve, reject) => {
          const abort = () => { clearTimeout(timer); reject(signal.reason); };
          const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, 700);
          signal?.addEventListener('abort', abort, { once: true });
        });
      }
    }
  }
}
module.exports = { ChatService };
