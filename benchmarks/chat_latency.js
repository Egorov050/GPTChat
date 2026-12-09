'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { LocalVault } = require('../vault');
const { Auth } = require('../auth');
const { ChatService } = require('../chat');
const { reasoningEffort } = require('../protocol');
const { httpFetch } = require('../transport');
async function main() {
  const directory = path.join(require('node:os').homedir(), 'Library/Application Support/GPT Chat');
  const auth = new Auth({ directory, filename: 'accounts-local.enc', secureStorage: new LocalVault(directory), fetch: httpFetch });
  const service = new ChatService(auth, httpFetch);
  const stored = JSON.parse(fs.readFileSync(path.join(directory, 'chats.json')));
  const messages = stored.chats.find(c => c.id === stored.selected)?.messages || [];
  console.log(JSON.stringify({ phase: 'local-history', messages: messages.length, characters: messages.reduce((sum, m) => sum + m.text.length, 0), selectedModel: stored.settings.model, speed: stored.settings.speed }));
  const models = await service.models();
  const historyMode = process.argv.includes('--history');
  const candidates = [...new Set([stored.settings.model, ...(historyMode ? [] : models.slice(0, 2).map(m => m.id))])].map(id => models.find(m => m.id === id)).filter(Boolean);
  const results = [];
  for (const model of candidates) {
    const started = performance.now(); let first, headers, chunks = 0, retries = 0;
    const measured = new ChatService(auth, async (...args) => { const r = await httpFetch(...args); headers = performance.now() - started; return r; });
    try {
      const input = [...(historyMode ? messages.filter(m => m.text && !m.error && !m.pending) : []), { role: 'user', text: 'Зачем нужны декораторы в Python? Ответь одним коротким предложением.' }];
      const text = await measured.stream({ model: model.id, effort: reasoningEffort(model, 'fast'), messages: input, signal: AbortSignal.timeout(45000),
        onFirstToken: () => { first = performance.now() - started; }, onDelta: () => chunks++, onRetry: () => retries++ });
      const result = { model: model.id, effort: reasoningEffort(model, 'fast'), headersMs: Math.round(headers), firstTokenMs: Math.round(first), totalMs: Math.round(performance.now() - started), characters: text.length, chunks, retries };
      results.push(result); console.log(JSON.stringify(result));
    } catch (error) { console.log(JSON.stringify({ model: model.id, failed: true, code: error.code, message: error.message })); }
  }
  fs.writeFileSync(path.join(__dirname, historyMode ? 'chat-history-latency-results.json' : 'chat-latency-results.json'), JSON.stringify({ date: new Date().toISOString(), results }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => process.exit(process.exitCode || 0));
