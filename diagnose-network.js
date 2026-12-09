'use strict';
// Local diagnostics: credentials never leave memory or appear in output.
const fs = require('node:fs');
const path = require('node:path');
const { LocalVault } = require('./vault');
const { Auth } = require('./auth');
const { ChatService } = require('./chat');
const { httpFetch } = require('./transport');
async function main() {
  const directory = path.join(require('node:os').homedir(), 'Library/Application Support/GPT Chat');
  const auth = new Auth({ directory, filename: 'accounts-local.enc', secureStorage: new LocalVault(directory), fetch: httpFetch });
  const service = new ChatService(auth, httpFetch);
  let files;
  if (process.argv.includes('--attachments')) {
    const fixtureDirectory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'gpt-upload-check-'));
    const { AttachmentStore } = require('./attachments'); service.attachments = new AttachmentStore(fixtureDirectory);
    files = []; for (const file of require('./benchmarks/attachment-fixture').createFixtures(fixtureDirectory)) files.push(await service.attachments.add(file, files));
  }
  const started = Date.now();
  const catalog = await (await service.request('/models')).json();
  const { modelCatalog } = require('./protocol');
  const models = modelCatalog(catalog);
  if (process.argv.includes('--catalog')) console.log(JSON.stringify({ catalog: catalog.models?.map(m => ({ slug: m.slug, display_name: m.display_name, visibility: m.visibility, supported_reasoning_levels: m.supported_reasoning_levels, default_reasoning_level: m.default_reasoning_level })) }));
  console.log(JSON.stringify({ phase: 'models', count: models.length, milliseconds: Date.now() - started }));
  if (process.argv.includes('--reply')) {
    const settings = JSON.parse(fs.readFileSync(path.join(directory, 'chats.json'))).settings;
    const model = models.find(m => m.id === settings.model) || models[0];
    if (!model) throw new Error('No models available');
    const { reasoningEffort } = require('./protocol');
    let chunks = 0;
    const text = await service.stream({ model: model.id, effort: reasoningEffort(model, 'fast'), messages: [{ role: 'user', text: files ? 'Назови код из PDF и цвет картинки. Ответь кратко по-русски.' : 'Ответь одним словом: работает', ...(files ? { attachments: files } : {}) }],
      onFirstToken: () => console.log(JSON.stringify({ phase: 'first-token', milliseconds: Date.now() - started })),
      onDelta: () => chunks++, onRetry: value => console.log(JSON.stringify({ phase: 'retry', attempt: value.attempt })) });
    console.log(JSON.stringify({ phase: 'completed', model: model.id, chunks, characters: text.length, milliseconds: Date.now() - started }));
    if (files) { console.log(JSON.stringify({ phase: 'attachment-result', text })); if (!text.includes('cobalt-482') || !/син|blue/i.test(text)) throw new Error('Model did not read the expected fixture contents'); }
  }
}
main().catch(e => { console.error(JSON.stringify({ phase: 'failed', code: e.code, status: e.status, message: e.message })); process.exitCode = 1; }).finally(() => process.exit(process.exitCode || 0));
