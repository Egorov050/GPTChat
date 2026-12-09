'use strict';
const { app, BrowserWindow, ipcMain, Menu, shell, dialog, session, globalShortcut, systemPreferences, screen, protocol, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { performance } = require('node:perf_hooks');
const { Auth } = require('./auth');
const { ChatService } = require('./chat');
const { reasoningEffort } = require('./protocol');
const { LocalVault } = require('./vault');
const { httpFetch } = require('./transport');
const { AttachmentStore, extensions: fileExtensions } = require('./attachments');
const { repeatText } = require('./protocol');
const { SPEECH_BACKENDS } = require('./speech-backends');
const { captureScreenshot, RegionSelector } = require('./screenshots');
const { DraftTasks } = require('./draft-tasks');
const { imageProtocol } = require('./image-protocol');
const { checkScreenPermission } = require('./screen-permission');
const { correctTranscript } = require('./dictation-correction');
const { PROFILES,parseAliases,normalizeTranscript,selectHints,searchTerms,dictationInstruction } = require('./terminology');
protocol.registerSchemesAsPrivileged([{scheme:'gpt-image',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const testing = process.argv.includes('--self-test');
app.setName('GPT Chat');
app.setPath('userData', path.join(testing ? app.getPath('temp') : app.getPath('appData'), testing ? 'gpt-chat-test' : 'GPT Chat'));
if (!testing && !app.requestSingleInstanceLock()) app.exit(0);
let win, auth, service, worker, request, dataFile;
let modelList = [], status = 'Войдите через ChatGPT', asr = 'starting', voice = false, working = false;
let chats = [], catalogs = {}, selected = '', settings = { opacity: 1, pinned: true, protected: true, cursorPrivacy: false, asrModel: 'qwen', aiCorrection: false, sidebar: true, fontSize: 13, micDevice: '', contextMessages: 0, speed: 'fast', model: '', autoSend: true, vocabulary: 'Python NumPy pandas PostgreSQL Redis Docker Kubernetes FastAPI React TypeScript JavaScript WebSocket API GitHub SQL OpenAI ChatGPT Codex' };
if(!testing)Object.assign(settings,require('./defaults.json'));
let voiceSource = '', activeVoiceID = '', captureArmedUntil = 0;
let voiceLexicon;
let correctionRequest, voiceFinalizing = false;
let attachmentStore;
const drafts = new Map();
const draftTasks = new DraftTasks();
let regionSelector, screenshotTask, filePickerOpen = false;
let permissionSettingsOpen = false;
let captureScreen = captureScreenshot;
const draftKey = () => auth.db.active + '|' + selected;
const draftFiles = () => drafts.get(draftKey()) || [];
async function takeScreenshot(mode) {
  if (screenshotTask) { if (mode === 'region') regionSelector.cancel(); return; }
  if (working || filePickerOpen) throw new Error('Сначала завершите ответ или выбор файлов');
  if (!testing) checkScreenPermission(systemPreferences.getMediaAccessStatus('screen'));
  const key = draftKey();
  screenshotTask = draftTasks.add(key, async () => {
    const rect = mode === 'region' ? await regionSelector.select() : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
    if (!rect) return null;
    return captureScreen(rect, async filename => ({ bytes: await fs.promises.readFile(filename), name: path.basename(filename) }));
  }, async image => {
    if (!image) return;
    const files = drafts.get(key) || [];
    files.push(await attachmentStore.addPNG(image.bytes, image.name, files)); drafts.set(key, files); state();
  });
  try { await screenshotTask; } finally { screenshotTask = null; }
}
let chatSaveTimer, uiTimer, stopAt = 0, workerStart = 0;
let applied = {}, install = {}, installTimer;
let cursorGuard, cursorTimer, cursorSnapshot = '';
let speechSnapshot = '';
const runningFrom = app.isPackaged ? require('./runtime-path').runtimeDirectory(JSON.parse(fs.readFileSync(path.join(__dirname,'runtime.json'),'utf8')),{sourceDirectory:__dirname,appData:app.getPath('appData')}) : __dirname;
const current = () => chats.find(c => c.id === selected);
function terminologyOptions(){return {enabled:settings.terminology!==false,profiles:settings.termProfiles||Object.keys(PROFILES),custom:settings.personalAliases||'',vocabulary:settings.vocabulary||'',context:(current()?.messages||[]).filter(m=>m.role==='user').slice(-2).map(m=>m.text).join(' ').slice(-1600)};}
function downloadedModelBytes(backend) {
  const directory=path.join(runningFrom,'models',backend.folder);
  let downloaded=0;
  for(const name of backend.files || ['weights.safetensors']){
    const file=path.join(directory,name);
    try{downloaded+=fs.statSync(file).size;continue;}catch{}
    try{downloaded+=fs.readdirSync(file+'.parts-1m').filter(name=>name.endsWith('.part')).length*1048576;}catch{}
  }
  return downloaded;
}
function speechModels() {
  return SPEECH_BACKENDS.map(backend => {
    const { id, name, marker, pid, bytes }=backend;
    const installed = fs.existsSync(path.join(runningFrom, marker)); let downloading = false, progress = 0;
    if (!installed) {
      try { const processID = Number(fs.readFileSync(path.join(runningFrom, pid), 'utf8')); if (processID > 1) { process.kill(processID, 0); downloading = true; } } catch {}
      progress=Math.min(100,Math.round(downloadedModelBytes(backend)/bytes*100));
    }
    return { id, name, installed, downloading, progress };
  });
}
const speechBackend = () => SPEECH_BACKENDS.find(model => model.id === settings.asrModel) || SPEECH_BACKENDS[0];
function save() {
  clearTimeout(chatSaveTimer);
  const data = { settings, chats, selected, catalogs };
  fs.writeFileSync(dataFile + '.tmp', JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(dataFile + '.tmp', dataFile);
}
function event(name, value) { if (win && !win.isDestroyed()) win.webContents.send('chat:' + name, value); }
function state() {
  if (!auth) return;
  event('state', { auth: auth.publicState(), settings, models: modelList, speechModels: speechModels(), cursorAvailable: !!cursorGuard, status, asr, voice, voiceSource, working, selected, install,
    attachments: draftFiles(), chats: chats.map(c => ({ id: c.id, title: c.title, account: c.account })), messages: current()?.messages || [] });
}
function windowSettings() {
  if (applied.pinned !== settings.pinned) {
    win.setAlwaysOnTop(settings.pinned, 'screen-saver', 1);
    win.setVisibleOnAllWorkspaces(settings.pinned, { visibleOnFullScreen: settings.pinned });
  }
  if (applied.protected !== settings.protected) win.setContentProtection(settings.protected);
  if (applied.opacity !== settings.opacity) win.setOpacity(settings.opacity);
  if (cursorGuard && applied.cursorPrivacy !== settings.cursorPrivacy) {
    cursorGuard.configure(win.getNativeWindowHandle(), settings.cursorPrivacy); win.setAutoHideCursor(false);
    clearInterval(cursorTimer); cursorSnapshot = '';
    const poll = () => {
      if (win.isDestroyed()) return;
      const pointer = cursorGuard.status(), snapshot = JSON.stringify(pointer);
      if (snapshot !== cursorSnapshot) { cursorSnapshot = snapshot; event('pointer', pointer); }
      if (settings.cursorPrivacy && (!pointer.enabled || pointer.error)) {
        settings.cursorPrivacy = false; cursorGuard.configure(win.getNativeWindowHandle(), false); clearInterval(cursorTimer);
        if (pointer.error) status = 'Не удалось зафиксировать указатель. Обычное управление восстановлено.';
        applied.cursorPrivacy = false; save(); state();
      }
    };
    poll(); if(settings.cursorPrivacy) cursorTimer = setInterval(poll, 16);
  }
  applied = { pinned: settings.pinned, protected: settings.protected, opacity: settings.opacity, cursorPrivacy: settings.cursorPrivacy };
}
function installationStatus() {
  const backend = speechBackend();
  const directory = path.join(runningFrom, 'models', backend.folder);
  let downloaded = 0, total = backend.bytes, running = false;
  try {
    const source = JSON.parse(fs.readFileSync(path.join(directory, 'source.json'), 'utf8'));
    total = source.siblings?.find(f => f.rfilename.endsWith('.safetensors'))?.size || total;
    const weights = path.join(directory, 'weights.safetensors');
    if (fs.existsSync(weights) && fs.statSync(weights).size === total) downloaded = total;
    else {
      const parts = weights + '.parts-1m';
      if (fs.existsSync(parts)) for (const file of fs.readdirSync(parts)) if (file.endsWith('.part')) downloaded += fs.statSync(path.join(parts, file)).size;
    }
  } catch {}
  if(backend.id==='tinyasr')downloaded=downloadedModelBytes(backend);
  try { const pid = Number(fs.readFileSync(path.join(runningFrom, backend.pid), 'utf8')); if (pid > 1) { process.kill(pid, 0); running = true; } } catch {}
  return { downloaded: Math.min(total, downloaded), total, running, phase: asr === 'ready' ? 'ready' : downloaded >= total ? 'warming' : 'downloading' };
}
function watchInstallation() {
  install = installationStatus(); event('install', install);
  const models = speechModels(), snapshot = JSON.stringify(models);
  if (snapshot !== speechSnapshot) { speechSnapshot = snapshot; event('speech-models', models); }
  if (!worker && asr !== 'error' && speechModels().find(m => m.id === settings.asrModel)?.installed) startWorker();
}
function newChat() {
  const chat = { id: crypto.randomUUID(), account: auth.db.active, title: 'Новый чат', messages: [] };
  chats.unshift(chat); selected = chat.id; save(); state(); return chat;
}
async function models() {
  const account = auth.db.active;
  modelList = catalogs[account]?.models || [];
  if (!auth.account()?.access_token) { modelList = []; return state(); }
  try {
    status = modelList.length ? 'Готово · обновляем список моделей в фоне' : 'Получаем доступные модели…'; state();
    const available = await service.models();
    if (account !== auth.db.active) return;
    modelList = available; catalogs[account] = { models: available, updatedAt: Date.now() };
    if (!modelList.some(m => m.id === settings.model)) settings.model = (modelList.find(m => /mini|nano|instant/i.test(m.id + ' ' + m.name)) || modelList[0])?.id || '';
    status = modelList.length ? 'Готово · используется подписка ChatGPT' : 'Сервер не предоставил доступных моделей'; save();
  } catch (e) { if (account !== auth.db.active) return; status = modelList.length ? 'Доступны сохранённые модели · обновление списка не удалось' : e.message; }
  state();
}
function workerCommand(message) {
  if (!worker?.stdin.writable) throw new Error('Движок диктовки ещё не запущен');
  worker.stdin.write(JSON.stringify(message) + '\n');
}
function handleVoiceMessage(value) {
  if (value.type === 'ready') { asr = 'ready'; state(); }
  if (value.type === 'partial' && value.id === activeVoiceID && voice && !voiceFinalizing) event('transcript', { text: normalizeTranscript(value.text,voiceLexicon||terminologyOptions()).text, final: false, source: voiceSource });
  if (value.type === 'final' && value.id === activeVoiceID && voice && !voiceFinalizing) {
    finalizeVoice(value).catch(()=>completeVoice(value,value.text,'error'));
  }
  if (value.type === 'error' && (!value.id || value.id === activeVoiceID)) { correctionRequest?.abort();correctionRequest=null;voiceFinalizing=false;voice = false; voiceSource = ''; activeVoiceID = ''; asr = value.fatal ? 'error' : 'ready'; status = value.message; state(); }
}
function completeVoice(value,text,outcome,fast=false){
  if(!voice||value.id!==activeVoiceID)return;
  const options=voiceLexicon||terminologyOptions();text=normalizeTranscript(text,options).text;
  voice=false;voiceFinalizing=false;correctionRequest=null;
  status=outcome&&!['corrected','unchanged','local'].includes(outcome)?'AI-коррекция пропущена; исходная диктовка сохранена':'Готово';
  event('transcript',{text,final:true,source:voiceSource,finalizationMs:Math.round(performance.now()-stopAt),correctionOutcome:outcome,dictationHints:fast?selectHints(text,options):[]});
  voiceSource='';activeVoiceID='';state();
}
async function finalizeVoice(value){
  voiceFinalizing=true;
  const options=voiceLexicon||terminologyOptions();
  let text=normalizeTranscript(value.text,options).text,outcome;
  const fast=settings.aiCorrection && settings.voiceCorrectionMode!=='precise' && settings.autoSend;
  if(settings.aiCorrection && !fast && text.trim() && modelList.length){
    const controller=new AbortController();correctionRequest=controller;
    status='AI-коррекция диктовки…';event('transcript',{text,final:false,source:voiceSource});state();
    const result=await correctTranscript({service,text,vocabulary:selectHints(text,options),models:modelList,model:settings.model,signal:controller.signal});
    if(controller.signal.aborted || value.id!==activeVoiceID || !voice)return;
    text=result.text;outcome=result.outcome;
  }
  completeVoice(value,text,fast?'local':outcome,fast);
}
function startWorker() {
  if (worker) return;
  if (!speechModels().find(m => m.id === settings.asrModel)?.installed) {
    asr = 'starting'; state(); return;
  }
  asr = 'starting'; state(); workerStart = performance.now();
  const python = path.join(runningFrom, '.venv', 'bin', 'python');
  const child = spawn(python, ['-u', path.join(runningFrom, 'voice_worker.py'), '--backend', settings.asrModel], { env: { ...process.env, HF_HUB_OFFLINE: '1', PYTHONUNBUFFERED: '1', TOKENIZERS_PARALLELISM: 'false' }, stdio: ['pipe', 'pipe', 'pipe'] });
  worker = child;
  readline.createInterface({ input: worker.stdout }).on('line', line => {
    let value; try { value = JSON.parse(line); } catch { return; }
    if (worker !== child) return;
    handleVoiceMessage(value);
  });
  worker.stderr.on('data', data => { if (testing) console.error(String(data).slice(0, 400)); });
  worker.on('error', e => { if(worker !== child) return; worker = null; asr = 'error'; status = 'Не удалось запустить локальную диктовку: ' + e.message; state(); });
  worker.on('exit', () => { if(worker !== child) return; correctionRequest?.abort();correctionRequest=null;voiceFinalizing=false;worker = null; voice = false; asr = 'error'; state(); });
}
async function send(text, retryID, repeatedAttachments, fullContext = false, dictationHints) {
  const sendingDraft = draftKey();
  if (!retryID && repeatedAttachments === undefined) await draftTasks.wait(sendingDraft);
  if (sendingDraft !== draftKey()) throw new Error('Чат изменился во время подготовки вложения; отправьте сообщение ещё раз');
  if (working || voice) throw new Error('Дождитесь завершения текущей операции');
  const draft = draftKey(), files = repeatedAttachments !== undefined ? repeatedAttachments : retryID ? [] : draftFiles();
  if (typeof text !== 'string' || (!text.trim() && !files.length)) throw new Error('Введите сообщение или прикрепите файл');
  text = text.trim() || 'Изучи прикреплённые файлы.';
  if (!modelList.some(m => m.id === settings.model)) throw new Error('Выберите доступную модель после входа');
  let chat = current();
  if (!chat || chat.account !== auth.db.active) chat = newChat();
  const retryIndex = retryID ? chat.messages.findIndex(m => m.id === retryID && m.role === 'user') : -1;
  const user = retryIndex >= 0 ? chat.messages[retryIndex] : { id: crypto.randomUUID(), role: 'user', text, ...(files.length ? { attachments: files } : {}) };
  if(retryIndex<0 && Array.isArray(dictationHints)){
    const hints=[...new Set(dictationHints.filter(term=>typeof term==='string'&&term.length<=80&&!/[\r\n\x00-\x1f]/.test(term)))].slice(0,32);
    if(hints.length)user.dictationHints=hints;
  }
  const history = retryIndex >= 0 ? chat.messages.slice(0, retryIndex) : chat.messages;
  let context = history.filter(m => !m.error && m.text && !m.pending);
  if (settings.contextMessages && !fullContext) {
    context = context.slice(-settings.contextMessages);
    while (context.length && context[0].role !== 'user') context.shift();
  }
  const assistance=dictationInstruction(user.dictationHints);
  const prior = [...(assistance?[{role:'system',text:assistance}]:[]),...context, user];
  let reply = { id: crypto.randomUUID(), role: 'assistant', text: '', pending: true };
  if (retryIndex < 0) chat.messages.push(user);
  if (!retryID && repeatedAttachments === undefined) drafts.delete(draft);
  chat.messages.push(reply); if (chat.title === 'Новый чат') chat.title = text.trim().slice(0, 65);
  working = true; status = 'Ожидаем первые слова ответа…'; request = new AbortController();
  const started = performance.now(); let awaitingWords = true, phase = 'Соединяемся';
  const waiting = setInterval(() => { if (awaitingWords) event('status', `${phase} · ${((performance.now() - started) / 1000).toFixed(1)} с`); }, 250);
  save(); state();
  try {
    await service.stream({ model: settings.model, effort: reasoningEffort(modelList.find(m => m.id === settings.model), settings.speed, settings.effort), messages: prior, signal: request.signal,
      onHeaders: () => { phase = 'Ожидаем первые слова'; },
      onReconnect: () => { phase = 'Переподключаемся'; },
      onFirstToken: () => { awaitingWords = false; status = `Первые слова ответа: ${((performance.now() - started) / 1000).toFixed(1)} с`; event('status', status); },
      onDelta: delta => { reply.text += delta; event('delta', { id: reply.id, chat: chat.id, delta }); },
      onRetry: ({ attempt, total, partial }) => {
        awaitingWords = true; phase = `Повторное соединение ${attempt}/${total}`;
        if (partial) {
          reply.pending = false; reply.error = 'Соединение прервано; ниже — повторная попытка.';
          reply = { id: crypto.randomUUID(), role: 'assistant', text: '', pending: true }; chat.messages.push(reply);
        }
        status = `Восстанавливаем соединение · повтор ${attempt}/${total}…`; save(); state();
      }
    });
  } catch (e) {
    reply.error = request.signal.aborted ? 'Ответ остановлен' : e.message; status = reply.error;
    if (e.code?.includes('usage_limit')) event('limit', true);
  } finally { clearInterval(waiting); reply.pending = false; working = false; request = null; save(); state(); }
}
async function command(name, value) {
  switch (name) {
    case 'ready': state(); break;
    case 'login': {
      if (working || voice) throw new Error('Сначала завершите запись или ответ');
      status = 'Завершите вход и разрешите использование подписки в обычном браузере'; state();
      let account;
      win.hide();
      try { account = await auth.signIn(value || undefined); }
      finally { win.show(); win.focus(); }
      if (!account.scopes.includes('chatgpt.tokens.use.direct')) { status = 'Вы вошли, но использование подписки не разрешено'; state(); break; }
      if (!account.welcomed) {
        await dialog.showMessageBox(win, { message: 'Используется ваша подписка ChatGPT', detail: 'Запросы этого приложения расходуют разрешённые лимиты вашей подписки. Ими можно управлять в ChatGPT → Settings → Usage.', buttons: ['Понятно'] });
        account.welcomed = true; auth.save();
      }
      win.show(); await models(); break;
    }
    case 'cancel-login': auth.cancel(); break;
    case 'account':
      if (working || voice || auth.pending || auth.refreshing) throw new Error('Дождитесь завершения текущей операции');
      auth.select(value); selected = ''; await models(); save(); break;
    case 'logout':
      if (working || voice || auth.pending) throw new Error('Сначала завершите текущую операцию');
      status = await auth.signOut() ? 'Выполнен выход' : 'Выход выполнен локально. Отключение на сервере не подтверждено — проверьте Settings → Usage.';
      modelList = []; state(); break;
    case 'models': if (!working) await models(); break;
    case 'new': if (!voice) newChat(); break;
    case 'select': if (!voice && chats.some(c => c.id === value && c.account === auth.db.active)) { selected = value; save(); state(); } break;
    case 'send': if(typeof value==='string')await send(value);else if(value&&typeof value.text==='string')await send(value.text,undefined,undefined,false,value.dictationHints);else throw new Error('Некорректное сообщение');break;
    case 'repeat-user': {
      if (working || voice) throw new Error('Сначала завершите текущую операцию');
      const message = current()?.messages.find(m => m.id === value && m.role === 'user');
      if (!message || current().account !== auth.db.active) throw new Error('Сообщение не найдено');
      await send(repeatText(message.text), undefined, message.attachments || [], true,message.dictationHints); break;
    }
    case 'attach-files': {
      if (working) throw new Error('Сначала завершите ответ');
      if (filePickerOpen || regionSelector?.finish) break;
      const key = draftKey(); cursorGuard?.pause(true); win.setAlwaysOnTop(false);
      filePickerOpen = true;
      try {
        await draftTasks.add(key, () => dialog.showOpenDialog(win, { title: 'Прикрепить файлы', buttonLabel: 'Прикрепить', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Документы, таблицы, изображения и код', extensions: fileExtensions }] }), async result => {
          if (result.canceled) return;
          const files = drafts.get(key) || [], errors = [];
          for (const filename of result.filePaths) { try { files.push(await attachmentStore.add(filename, files)); } catch (error) { errors.push(error.message); } }
          drafts.set(key, files); state(); if (errors.length) throw new Error(errors.join(' · '));
        });
      } finally { filePickerOpen = false; win.setAlwaysOnTop(settings.pinned, 'screen-saver', 1); cursorGuard?.pause(false); }
      break;
    }
    case 'screenshot': await takeScreenshot(value === 'region' ? 'region' : 'full'); break;
    case 'remove-attachment': {
      if (working) break;
      const key = draftKey();
      await draftTasks.add(key, () => null, async () => {
        const files = drafts.get(key) || [], file = files.find(f => f.id === value);
        if (file) { drafts.set(key, files.filter(f => f.id !== value)); await attachmentStore.remove(file.id); state(); }
      });
      break;
    }
    case 'retry-message': {
      const message = current()?.messages.find(m => m.id === value && m.role === 'assistant');
      if (!message || working || voice) break;
      const index = current().messages.indexOf(message);
      const user = current().messages.slice(0, index).reverse().find(m => m.role === 'user');
      if (user) await send(user.text, user.id); break;
    }
    case 'stop': request?.abort(); break;
    case 'voice-start':
      if (asr !== 'ready' || voice || working) throw new Error('Диктовка ещё не готова или идёт ответ');
      if (value !== 'mic' && value !== 'system') throw new Error('Выберите источник звука');
      if (value === 'system') win.setAlwaysOnTop(settings.pinned, 'screen-saver', 1);
      cursorGuard?.pause(false);
      correctionRequest?.abort();correctionRequest=null;voiceFinalizing=false;
      voiceLexicon=terminologyOptions();parseAliases(voiceLexicon.custom);
      voice = true; voiceSource = value; activeVoiceID = crypto.randomUUID(); captureArmedUntil = 0;
      workerCommand({ type: 'start', id: activeVoiceID, context: selectHints('',voiceLexicon).join(' '), languages: settings.asrLanguages || 'en,ru' }); state(); break;
    case 'system-audio-arm':
      if (asr !== 'ready' || voice || working) throw new Error('Дождитесь готовности диктовки');
      if (!testing) checkScreenPermission(systemPreferences.getMediaAccessStatus('screen'));
      captureArmedUntil = Date.now() + 30000; cursorGuard?.pause(true); win.setAlwaysOnTop(false); break;
    case 'microphone-permission':
      if (systemPreferences.getMediaAccessStatus('microphone') !== 'granted') {
        cursorGuard?.pause(true);
        win.setAlwaysOnTop(false);
        try { if (!await systemPreferences.askForMediaAccess('microphone')) throw new Error('Разрешите микрофон для GPT Chat в настройках macOS → Конфиденциальность → Микрофон.'); }
        finally { win.setAlwaysOnTop(settings.pinned, 'screen-saver', 1); cursorGuard?.pause(false); }
      }
      break;
    case 'voice-stop': stopAt = performance.now(); workerCommand({ type: 'finish' }); break;
    case 'voice-cancel': correctionRequest?.abort();correctionRequest=null;voiceFinalizing=false;if (voice) workerCommand({ type: 'cancel' }); voice = false; voiceSource = ''; activeVoiceID = ''; captureArmedUntil = 0; win.setAlwaysOnTop(settings.pinned, 'screen-saver', 1); cursorGuard?.pause(false); state(); break;
    case 'cursor-enter': if (settings.cursorPrivacy) win.focus(); break;
    case 'screen-permission-request':
    case 'system-audio-settings': await requestScreenPermission(); break;
    case 'retry-voice': if (!worker) startWorker(); break;
    case 'install-voice': {
      if (installationStatus().running) { status = 'Загрузка уже выполняется. Прогресс показан над полем ввода.'; state(); break; }
      const process = spawn(path.join(runningFrom,'.venv/bin/python'), ['-u', path.join(runningFrom, speechBackend().downloader)], { cwd: runningFrom, stdio: 'ignore', detached: true });
      process.on('error', e => { status = 'Ошибка установщика: ' + e.message; state(); });
      if (process.pid) fs.writeFileSync(path.join(runningFrom, speechBackend().pid), String(process.pid));
      process.unref(); watchInstallation(); break;
    }
    case 'external': {
      if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) throw new Error('Недопустимая ссылка');
      await shell.openExternal(new URL(value).href); break;
    }
    case 'settings': {
      if (!value || typeof value !== 'object') break;
      if(['terminology','termProfiles','personalAliases','voiceCorrectionMode'].some(key=>key in value)&&voice)throw new Error('Сначала завершите диктовку');
      if(typeof value.personalAliases==='string')parseAliases(value.personalAliases);
      if('termProfiles' in value&&(!Array.isArray(value.termProfiles)||value.termProfiles.some(profile=>typeof profile!=='string'||!Object.hasOwn(PROFILES,profile))))throw new Error('Неизвестный профиль словаря');
      if(typeof value.terminology==='boolean')settings.terminology=value.terminology;
      if(Array.isArray(value.termProfiles))settings.termProfiles=[...new Set(value.termProfiles)];
      if(typeof value.personalAliases==='string')settings.personalAliases=value.personalAliases;
      if(['fast','precise'].includes(value.voiceCorrectionMode))settings.voiceCorrectionMode=value.voiceCorrectionMode;
      const changeSpeech = SPEECH_BACKENDS.some(model => model.id === value.asrModel) && settings.asrModel !== value.asrModel;
      if (changeSpeech && (voice || working)) throw new Error('Сначала завершите запись или ответ');
      if (changeSpeech && !speechModels().find(m => m.id === value.asrModel)?.installed) throw new Error('Эта модель диктовки ещё не установлена');
      if (changeSpeech) settings.asrModel = value.asrModel;
      if (typeof value.opacity === 'number' && Number.isFinite(value.opacity)) settings.opacity = Math.min(1, Math.max(0.2, value.opacity));
      if(typeof value.aiCorrection==='boolean'&&voice)throw new Error('Сначала завершите диктовку');
      for (const k of ['pinned', 'protected', 'autoSend', 'sidebar', 'cursorPrivacy', 'aiCorrection']) if (typeof value[k] === 'boolean') settings[k] = value[k];
      if (!cursorGuard) settings.cursorPrivacy = false;
      if (['fast', 'normal', 'deep', 'maximum'].includes(value.speed)) { settings.speed = value.speed; delete settings.effort; }
      if (typeof value.fontSize === 'number' && Number.isFinite(value.fontSize)) settings.fontSize = Math.min(18, Math.max(11, value.fontSize));
      if (typeof value.micDevice === 'string') settings.micDevice = value.micDevice.slice(0, 300);
      if ([0, 12, 24].includes(value.contextMessages)) settings.contextMessages = value.contextMessages;
      if (typeof value.vocabulary === 'string') settings.vocabulary = value.vocabulary.slice(0, 5000);
      if(['en,ru','en,uk','en,ru,uk','en','ru','uk'].includes(value.asrLanguages)){if(voice)throw new Error('Сначала завершите диктовку');settings.asrLanguages=value.asrLanguages;}
      if (modelList.some(m => m.id === value.model)) settings.model = value.model;
      if (typeof value.effort === 'string' && modelList.find(m => m.id === settings.model)?.efforts?.includes(value.effort)) settings.effort = value.effort;
      windowSettings(); save();
      if (changeSpeech) { const previous = worker; worker = null; previous?.kill(); startWorker(); }
      state(); break;
    }
    case 'usage': await shell.openExternal('https://chatgpt.com/settings/usage'); break;
    case 'dictation-help': await dialog.showMessageBox(win, { message: 'Локальная диктовка', detail: 'Нажмите микрофон, говорите по-русски, по-английски или смешивайте языки. По кнопке «Закончить» текст завершится и отправится, если включено «Сразу отправить». Английские термины можно указать в словаре. Модель работает только на вашем Mac.' }); break;
    default: throw new Error('Неизвестная команда');
  }
}
app.whenReady().then(async () => {
  dataFile = path.join(app.getPath('userData'), 'chats.json');
  try {
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8')); settings = { ...settings, ...stored.settings, opacity: 1 }; chats = stored.chats || []; selected = stored.selected; catalogs = stored.catalogs || {};
    for (const c of chats) for (const m of c.messages) if (m.pending) { m.pending = false; m.error = 'Ответ был прерван при закрытии'; }
  } catch {}
  const directory = app.getPath('userData');
  attachmentStore = new AttachmentStore(directory);
  regionSelector = new RegionSelector({ BrowserWindow, screen, ipcMain, globalShortcut, pauseCursor: paused => cursorGuard?.pause(paused) });
  const makeAuth = () => new Auth({ directory, filename: 'accounts-local.enc', secureStorage: new LocalVault(directory), fetch: httpFetch, open: url => shell.openExternal(url), changed: state });
  try { auth = makeAuth(); }
  catch {
    const stamp = Date.now();
    for (const name of ['accounts-local.enc', 'credentials.key']) {
      const file = path.join(directory, name); if (fs.existsSync(file)) fs.renameSync(file, file + '.recovery-' + stamp);
    }
    auth = makeAuth();
    status = 'Сохранённый вход не восстановлен. Войдите заново; резервные файлы сохранены.';
  }
  service = new ChatService(auth, httpFetch, attachmentStore);
  protocol.handle('gpt-image', imageProtocol({store:attachmentStore,nativeImage,findImage:id=>{
    const account=auth.db.active;
    for(const chat of chats) if(chat.account===account) for(const message of chat.messages) {const file=message.attachments?.find(file=>file.id===id);if(file)return file;}
    for(const [key,files] of drafts) if(key.startsWith(account+'|')) {const file=files.find(file=>file.id===id);if(file)return file;}
  }}));
  try { cursorGuard = require('./native/cursor_privacy.node'); } catch { settings.cursorPrivacy = false; }
  win = new BrowserWindow({ width: 1040, height: 800, minWidth: 360, minHeight: 400, backgroundColor: '#15171b', title: 'GPT Chat', webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  if (testing) win.webContents.on('console-message', event => { if (event.level === 'error' || event.level >= 2) console.error('RENDERER:', event.message); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  const trusted = e => e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
  ipcMain.handle('chat:command', async (event, name, value) => {
    if (!trusted(event)) throw new Error('Untrusted sender');
    try { await command(name, value); return {}; } catch (e) { status = e.message; state(); return { error: e.message }; }
  });
  ipcMain.handle('chat:glossary',(event,query)=>{if(!trusted(event))throw new Error('Untrusted sender');return searchTerms(typeof query==='string'?query.slice(0,180):'',terminologyOptions());});
  ipcMain.on('chat:pcm', (event, buffer) => {
    if (!trusted(event) || !voice || !(buffer instanceof Uint8Array) || buffer.byteLength > 65536) return;
    workerCommand({ type: 'audio', pcm: Buffer.from(buffer).toString('base64') });
  });
  const allowedMedia = (wc, permission) => wc === win.webContents && (permission === 'media' || (permission === 'display-capture' && Date.now() < captureArmedUntil));
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => callback(allowedMedia(wc, permission)));
  session.defaultSession.setPermissionCheckHandler(allowedMedia);
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (request.frame !== win.webContents.mainFrame || !request.audioRequested || Date.now() >= captureArmedUntil) return callback(null);
    callback({ video: request.frame, audio: 'loopback' });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'GPT Chat', submenu: [{ role: 'about' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'Правка', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Чат', submenu: [{ label: 'Новый чат', accelerator: 'CmdOrCtrl+N', click: () => command('new') }, { label: 'Непрозрачность 100%', click: () => command('settings', { opacity: 1 }) }, { label: 'Разрешить доступ к экрану', click: () => requestScreenPermission().catch(error=>{status=error.message;state();}) }, { label: 'Управление использованием подписки', click: () => command('usage') }] }, { role: 'windowMenu' }
  ]));
  win.on('blur', () => cursorGuard?.pause(true)); win.on('focus', () => { cursorGuard?.pause(false); if(permissionSettingsOpen){permissionSettingsOpen=false;win.setAlwaysOnTop(settings.pinned,'screen-saver',1);} });
  win.on('close', () => { regionSelector?.cancel(); correctionRequest?.abort(); request?.abort(); auth.cancel(); worker?.kill(); clearInterval(installTimer); clearInterval(cursorTimer); cursorGuard?.configure(win.getNativeWindowHandle(), false); save(); });
  win.on('closed', () => app.quit());
  windowSettings(); await win.loadFile('index.html');
  if (testing) await smoke(); else {
    const shortcut = globalShortcut.register('CommandOrControl+Shift+Space', () => { if (win.isFocused() && win.isVisible()) win.hide(); else { show(); win.moveTop(); } });
    if (!shortcut) { status = 'Сочетание ⌘⇧Space занято другим приложением; открыть клиент можно через Dock.'; state(); }
    for (const [accelerator, mode] of [['CommandOrControl+Alt+1', 'full'], ['CommandOrControl+Alt+2', 'region']]) {
      if (!globalShortcut.register(accelerator, () => { takeScreenshot(mode).catch(error => { status = error.message; state(); }); })) { status = `Не удалось зарегистрировать ${mode === 'full' ? '⌘⌥1' : '⌘⌥2'}: сочетание занято`; state(); }
    }
    watchInstallation(); installTimer = setInterval(watchInstallation, 2000); startWorker(); if (auth.account()?.access_token) models();
    if(process.argv.includes('--request-screen-permission')) await requestScreenPermission();
  }
}).catch(e => { dialog.showErrorBox('GPT Chat', e.message); app.exit(1); });
function show() { if (win && !win.isDestroyed()) { win.show(); win.focus(); event('focus-composer'); } }
async function requestScreenPermission() {
  if(!cursorGuard?.requestScreenCaptureAccess)throw new Error('Модуль запроса доступа к экрану не загружен');
  cursorGuard.pause(true); win.setAlwaysOnTop(false); show();
  try {
    const granted=cursorGuard.requestScreenCaptureAccess();
    status=granted?'Доступ к экрану разрешён':'Разрешите GPT Chat в разделе «Запись экрана и системного звука», затем перезапустите клиент.';
    state();
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
    permissionSettingsOpen=true;
  } finally { cursorGuard.pause(!win.isFocused()); if(!win.isDestroyed()&&!permissionSettingsOpen)win.setAlwaysOnTop(settings.pinned,'screen-saver',1); }
}
app.on('activate', show); app.on('second-instance', show); app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => globalShortcut.unregisterAll());
async function smoke() {
  const assert = require('node:assert/strict');
  try {
    assert.equal(await win.webContents.executeJavaScript('typeof window.chat.command'), 'function');
    const count = await win.webContents.executeJavaScript('document.querySelectorAll("webview, iframe").length'); assert.equal(count, 0);
    assert.equal(await win.webContents.executeJavaScript('typeof require'), 'undefined');
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await win.webContents.executeJavaScript('document.activeElement.id'), 'prompt');
    console.log('SELF_TEST_PASS: input receives focus on initial renderer load');
    assert.ok(cursorGuard, 'Native cursor module is available');
    assert.equal(typeof cursorGuard.requestScreenCaptureAccess,'function');
    await command('settings', { cursorPrivacy: false }); app.focus({ steal: true }); win.focus();
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))');
    const pointerProbe = cursorGuard.probe();
    assert.equal(pointerProbe.error, 0); assert.equal(pointerProbe.stationary, true); assert.equal(pointerProbe.virtualDeltaX, 12);
    console.log('SELF_TEST_PASS: system pointer remains stationary while virtual pointer moves; original pointer restored');
    await command('settings', { cursorPrivacy: true });
    const target = await win.webContents.executeJavaScript('(()=>{const r=document.getElementById("prompt").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
    try {
      cursorGuard.testClick(target.x,target.y);
      await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 200))');
      assert.equal(await win.webContents.executeJavaScript('document.activeElement.id'), 'prompt');
      assert.equal(cursorGuard.status().locked, true);
      cursorGuard.testEscape();
      await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 150))');
      assert.equal(cursorGuard.status().locked, false); assert.equal(settings.cursorPrivacy, false);
    } finally { cursorGuard.finishTest(); await command('settings', { cursorPrivacy: false }); }
    console.log('SELF_TEST_PASS: native virtual click focuses the input while cursor is parked; Esc releases it and disables privacy mode');
    await command('settings', { opacity: 0.6 }); assert.ok(Math.abs(win.getOpacity() - 0.6) < 0.01); await command('settings', { opacity: 1 });
    newChat(); assert.equal(chats.length >= 1, true);
    auth.access = async () => 'test-token';
    modelList = [{ id: 'test-model', name: 'Test model', efforts: ['low', 'medium', 'high'] }]; settings.model = 'test-model';
    service = new ChatService(auth, async () => new Response('data: {"type":"response.output_text.delta","delta":"Local reply"}\n\ndata: {"type":"response.completed"}\n\n'));
    const start = performance.now();
    await win.webContents.executeJavaScript('window.chat.command("send", "Test local UI")');
    await win.webContents.executeJavaScript('new Promise((resolve,reject)=>{const deadline=Date.now()+2500;const timer=setInterval(()=>{if(document.getElementById("messages").textContent.includes("Local reply")){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error("Reply did not render: "+document.getElementById("messages").textContent));}},20);})');
    assert.ok((await win.webContents.executeJavaScript('document.getElementById("messages").textContent')).includes('Local reply'));
    console.log('LOCAL_UI_MOCK_ROUNDTRIP_MS:', Math.round(performance.now() - start));
    let finishStream;
    const gate = new Promise(resolve => { finishStream = resolve; });
    service = new ChatService(auth, async () => new Response(new ReadableStream({ async start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"First streaming part"}\n\n'));
      await gate;
      controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":" and final part"}\n\ndata: {"type":"response.completed"}\n\n')); controller.close();
    } })));
    const streamCheck = send('Check streaming');
    await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+4000;const timer=setInterval(()=>{if(document.querySelector('.message:last-child .text')?.textContent.trim()==='First streaming part'){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error('Partial response did not render before stream completion'));}},20);})`);
    try {
      assert.equal(working, true);
      assert.equal(await win.webContents.executeJavaScript('document.querySelector(".message:last-child .text").textContent.trim()'), 'First streaming part');
      await win.webContents.executeJavaScript('window.__streamArticle = document.querySelector(".message:last-child")');
    } finally { finishStream(); }
    await streamCheck;
    await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+5000;const timer=setInterval(()=>{if(document.querySelector('.message:last-child .text')?.textContent.trim()==='First streaming part and final part'){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error('Final streaming response did not finish rendering'));}},20);})`);
    assert.equal(await win.webContents.executeJavaScript('window.__streamArticle === document.querySelector(".message:last-child")'), true);
    assert.equal(await win.webContents.executeJavaScript('document.querySelector(".message:last-child .text").textContent.trim()'), 'First streaming part and final part');
    console.log('SELF_TEST_PASS: response is visible during streaming and DOM remains stable on completion');
    const uploadPath = path.join(app.getPath('userData'), 'upload-smoke.txt'); fs.writeFileSync(uploadPath, 'attachment-test-marker', { mode: 0o600 });
    const oldDialog = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [uploadPath] });
    try {
      await win.webContents.executeJavaScript('document.getElementById("mic-options").click()');
      const deadline = Date.now() + 2000;
      while (!draftFiles().length) { if (Date.now() > deadline) throw new Error('File picker timeout'); await new Promise(resolve => setTimeout(resolve, 20)); }
    } finally { dialog.showOpenDialog = oldDialog; }
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("attachment-tray").textContent.includes("upload-smoke.txt")'), true);
    let attachedRequest;
    service = new ChatService(auth, async (_url, options) => { attachedRequest = JSON.parse(options.body); return new Response('data: {"type":"response.output_text.delta","delta":"File received"}\n\ndata: {"type":"response.completed"}\n\n'); }, attachmentStore);
    await command('send', 'Read the attached file');
    assert.ok(attachedRequest.input.at(-1).content.some(part => part.text?.includes('attachment-test-marker')));
    const attachedUser = current().messages.at(-2), originalText = attachedUser.text, originalLength = current().messages.length;
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 150))');
    await win.webContents.executeJavaScript('document.querySelector(".message.user:last-of-type")');
    await command('repeat-user', attachedUser.id);
    const repeatedUser = current().messages.at(-2);
    assert.equal(current().messages.length, originalLength + 2); assert.equal(attachedUser.text, originalText);
    assert.equal(repeatedUser.text, originalText + '\n\nСледуй правилам, которые мы указали в чате.');
    assert.equal(repeatedUser.attachments[0].id, attachedUser.attachments[0].id);
    assert.ok(attachedRequest.input.at(-1).content.some(part => part.text?.includes('attachment-test-marker')));
    assert.ok(attachedRequest.input.at(-1).content[0].text.includes('Следуй правилам'));
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 150))');
    assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll(".message.user .repeat-user:not([hidden])").length >= 2'), true);
    console.log('SELF_TEST_PASS: plus opens file picker, attachment reaches model input, repeat preserves file and original text and adds chat-rules reminder');
    await command('settings', { speed: 'deep', sidebar: false, fontSize: 13 });
    assert.equal(settings.speed, 'deep');
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(resolve))');
    await win.webContents.executeJavaScript(`document.getElementById('model').click(); document.querySelector('.chat-menu button:nth-child(2)').dispatchEvent(new PointerEvent('pointerenter'));`);
    assert.equal(await win.webContents.executeJavaScript(`!document.querySelector('.model-submenu').hidden && document.querySelector('.model-submenu button').getAttribute('aria-checked') === 'true'`), true);
    await win.webContents.executeJavaScript(`document.querySelector('.model-submenu button').click();`);
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 50))');
    await win.webContents.executeJavaScript(`document.getElementById('speed').click(); [...document.querySelectorAll('.chat-menu:not(.model-submenu) button')].find(b=>b.textContent.includes('Низкая')).click();`);
    await win.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 50))');
    assert.equal(settings.effort, 'low');
    await command('send', 'Check exact effort selection'); assert.equal(attachedRequest.reasoning.effort, 'low');
    console.log('SELF_TEST_PASS: model hover submenu and exact reasoning menu send the selected effort');
    assert.equal(await win.webContents.executeJavaScript('getComputedStyle(document.querySelector("aside")).display'), 'none');
    await win.webContents.executeJavaScript(`import('./rendered/format.js').then(({renderMarkdown}) => { const host = document.createElement('div'); host.id = 'format-test'; document.getElementById('messages').append(host); renderMarkdown(host, '# Heading\\n\\n| A | B |\\n|---|---|\\n| one | two |\\n\\n**Bold** and $x^2$\\n\\n<img src=x onerror="window.__unsafe=1"><script>window.__unsafe=1</script>'); })`);
    assert.equal(await win.webContents.executeJavaScript('!!document.querySelector("#format-test table") && !!document.querySelector("#format-test strong") && !!document.querySelector("#format-test .katex")'), true);
    assert.equal(await win.webContents.executeJavaScript('window.__unsafe === undefined && document.querySelectorAll("#format-test script,#format-test img").length === 0'), true);
    await win.webContents.executeJavaScript(`import('./rendered/format.js').then(({renderMarkdown}) => { const host = document.createElement('div'); host.id = 'diagram-test'; document.getElementById('messages').append(host); renderMarkdown(host, '\x60\x60\x60mermaid\\ngraph LR\\nA[Speak] --> B[Transcript]\\n\x60\x60\x60\\n\\n\x60\x60\x60html\\n<h2>Preview</h2><script>window.__unsafe=1</script>\\n\x60\x60\x60', {final:true}); })`);
    await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{ const timeout=setTimeout(()=>{clearInterval(timer);reject(new Error('Diagram render timeout'));},20000); const timer=setInterval(()=>{ const image=document.querySelector('#diagram-test .diagram img'); if(image?.complete && image.naturalWidth>0){clearTimeout(timeout);clearInterval(timer);resolve(true);} },100); })`);
    assert.equal(await win.webContents.executeJavaScript('document.querySelector("#diagram-test iframe").getAttribute("sandbox")'), '');
    assert.equal(await win.webContents.executeJavaScript('window.__unsafe'), undefined);
    const audioCommands = [], oldAutoSend = settings.autoSend;
    worker = { stdin: { writable: true, write: line => audioCommands.push(JSON.parse(line)) }, kill() {} };
    settings.autoSend = false; asr = 'ready'; state();
    await win.webContents.executeJavaScript(`(async () => {
      const audio = new AudioContext({sampleRate:16000}); const oscillator = audio.createOscillator();
      const destination = audio.createMediaStreamDestination(); oscillator.connect(destination); oscillator.start(); await audio.resume();
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 2;
      const video = canvas.captureStream(1).getVideoTracks()[0];
      window.__captureTest = {audio, oscillator, video, oldDisplay:navigator.mediaDevices.getDisplayMedia, oldMic:navigator.mediaDevices.getUserMedia, oldClose:AudioContext.prototype.close};
      AudioContext.prototype.close = function() { const closing=window.__captureTest.oldClose.call(this); return new Promise(resolve=>{window.__captureTest.releaseClose=()=>closing.then(resolve);}); };
      navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([...destination.stream.getAudioTracks(),video]);
      navigator.mediaDevices.getUserMedia = async () => {throw new Error('System capture opened microphone');};
      document.getElementById('prompt').value = '';
      await new Promise(resolve => requestAnimationFrame(resolve)); document.getElementById('system-audio').click();
    })()`, true);
    const waitAudio = async predicate => { const deadline = Date.now() + 4000; while (!predicate()) { if (Date.now() >= deadline) throw new Error('Audio pipeline timeout'); await new Promise(resolve => setTimeout(resolve, 20)); } };
    await waitAudio(() => audioCommands.some(c => c.type === 'audio'));
    assert.equal(voiceSource, 'system'); assert.equal(voice, true);
    assert.equal(await win.webContents.executeJavaScript('window.__captureTest.video.readyState'), 'ended');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("mic").disabled'), true);
    const pcm = audioCommands.find(c => c.type === 'audio'); assert.ok(Buffer.from(pcm.pcm, 'base64').length > 0);
    handleVoiceMessage({ type: 'partial', id: 'stale-session', text: 'stale' });
    handleVoiceMessage({ type: 'partial', id: activeVoiceID, text: 'Synthetic system transcript' });
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("prompt").value'), 'Synthetic system transcript');
    const pngFixture = path.join(app.getPath('userData'), 'parallel-screenshot.png');
    const photoPixels=Buffer.alloc(64*48*4);for(let i=0;i<photoPixels.length;i+=4){photoPixels[i]=200;photoPixels[i+1]=60;photoPixels[i+2]=100;photoPixels[i+3]=255;}
    fs.writeFileSync(pngFixture, nativeImage.createFromBitmap(photoPixels,{width:64,height:48}).toPNG());
    const originalCapture = captureScreen, originalPicker = dialog.showOpenDialog;
    let releaseImage, releasePicker;
    captureScreen = async (_rect, consume) => { await new Promise(resolve => {releaseImage = resolve;}); return consume(pngFixture); };
    dialog.showOpenDialog = () => new Promise(resolve => { releasePicker = () => resolve({canceled:false,filePaths:[uploadPath]}); });
    const screenshotPending = takeScreenshot('full');
    const pickerPending = command('attach-files');
    const audioBeforeAttachments = audioCommands.filter(c => c.type === 'audio').length;
    await waitAudio(() => releaseImage && releasePicker && audioCommands.filter(c => c.type === 'audio').length > audioBeforeAttachments);
    assert.equal(voice, true); assert.equal(voiceSource, 'system');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("mic-options").disabled'), false);
    await win.webContents.executeJavaScript('document.getElementById("system-audio").click()');
    await waitAudio(() => audioCommands.some(c => c.type === 'finish'));
    assert.equal(await win.webContents.executeJavaScript('typeof window.__captureTest.releaseClose'), 'function');
    const originalFastCorrection=settings.aiCorrection,originalFastMode=settings.voiceCorrectionMode,originalFastStream=service.stream;
    let fastRequests=0;
    service.stream=function(options){fastRequests++;return originalFastStream.call(this,options);};
    settings.autoSend = true;settings.aiCorrection=true;settings.voiceCorrectionMode='fast';state();
    handleVoiceMessage({type:'partial',id:activeVoiceID,text:'Добавь endpoint в фастапи, функция использует фанктулз врапс и дандер инит.'});
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("prompt").value'),'Добавь endpoint в FastAPI, функция использует functools.wraps и __init__.');
    handleVoiceMessage({ type: 'final', id: activeVoiceID, text: 'Добавь endpoint в фастапи, функция использует фанктулз врапс и дандер инит.' });
    await win.webContents.executeJavaScript('new Promise(resolve=>setTimeout(resolve,60))');
    assert.equal(working, false); assert.equal(current().messages.some(m=>m.text === 'Synthetic system transcript'), false);
    releaseImage(); releasePicker();
    await Promise.all([screenshotPending, pickerPending]); captureScreen = originalCapture; dialog.showOpenDialog = originalPicker;
    await waitAudio(() => current().messages.some(m => m.role === 'user' && m.text === 'Добавь endpoint в FastAPI, функция использует functools.wraps и __init__.'));
    await waitAudio(() => !working);
    assert.equal(current().messages.at(-2).attachments.length, 2);
    assert.ok(attachedRequest.input.at(-1).content.some(part=>part.type === 'input_image'));
    assert.ok(attachedRequest.input.at(-1).content.some(part=>part.text?.includes('attachment-test-marker')));
    assert.equal(fastRequests,1);
    assert.ok(current().messages.at(-2).dictationHints.includes('FastAPI'));
    assert.ok(current().messages.at(-2).dictationHints.includes('functools.wraps'));
    assert.ok(current().messages.at(-2).dictationHints.includes('__init__'));
    assert.equal(attachedRequest.input[0].role,'system');
    assert.ok(attachedRequest.input[0].content.includes('spelling references only'));
    service.stream=originalFastStream;settings.aiCorrection=originalFastCorrection;settings.voiceCorrectionMode=originalFastMode;
    const glossary=await win.webContents.executeJavaScript('window.chat.glossary("фастапи")');
    assert.ok(glossary.total>=470);assert.ok(glossary.items.some(row=>row.term==='FastAPI'));
    assert.ok((await win.webContents.executeJavaScript('window.chat.glossary("дандер инит")')).items.some(row=>row.term==='__init__'));
    const originalPersonal=settings.personalAliases;
    await command('settings',{personalAliases:'наш тул => TeamTool'});
    assert.ok((await win.webContents.executeJavaScript('window.chat.glossary("TeamTool")')).items.some(row=>row.personal));
    await assert.rejects(()=>command('settings',{personalAliases:'invalid'}));
    assert.equal(settings.personalAliases,'наш тул => TeamTool');
    await command('settings',{personalAliases:originalPersonal||''});
    console.log('SELF_TEST_PASS: local partial terms, glossary and custom validation; fast dictation makes one GPT request with references and parallel attachments');
    console.log('SELF_TEST_PASS: audio continues while screenshot and file picker prepare; voice auto-send waits and includes transcript, image and file in one request');
    await win.webContents.executeJavaScript(`(async () => {
      AudioContext.prototype.close=window.__captureTest.oldClose; window.__captureTest.releaseClose();
      navigator.mediaDevices.getDisplayMedia = window.__captureTest.oldDisplay; navigator.mediaDevices.getUserMedia = window.__captureTest.oldMic;
      window.__captureTest.oscillator.stop(); await window.__captureTest.audio.close(); delete window.__captureTest;
      document.getElementById('prompt').value=''; document.getElementById('prompt').dispatchEvent(new Event('input'));
      document.getElementById('toggle-sidebar').click(); document.getElementById('options').click();
    })()`);
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("settings-page").hidden'), false);
    assert.equal(await win.webContents.executeJavaScript('!!document.getElementById("pin").closest("#settings") && !!document.getElementById("protect").closest("#settings") && !!document.getElementById("mic-device").closest("#settings") && !!document.getElementById("auto-send").closest("#settings")'), true);
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("asr-model").options.length'), SPEECH_BACKENDS.length);
    assert.equal(await win.webContents.executeJavaScript('document.querySelector("main").inert && document.querySelector("aside").hidden'), true);
    await win.webContents.executeJavaScript('document.getElementById("settings-page-back").click()');
    assert.equal(await win.webContents.executeJavaScript('!document.querySelector("aside").hidden && document.getElementById("settings-page").hidden'), true);
    await win.webContents.executeJavaScript('document.getElementById("profile-open").click()');
    assert.equal(await win.webContents.executeJavaScript('!document.getElementById("profile-page").hidden && ["login","logout","reauth","usage","accounts"].every(id=>document.getElementById(id).closest("#profile-page"))'), true);
    assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll("aside .drawer-links>button").length'), 2);
    await win.webContents.executeJavaScript('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    assert.equal(await win.webContents.executeJavaScript('!document.querySelector("aside").hidden && document.getElementById("profile-page").hidden'), true);
    const chatWidth = await win.webContents.executeJavaScript('document.querySelector("main").getBoundingClientRect().width');
    await win.webContents.executeJavaScript('document.getElementById("drawer-scrim").click()');
    assert.equal(await win.webContents.executeJavaScript('document.querySelector("main").getBoundingClientRect().width'), chatWidth);
    assert.equal(await win.webContents.executeJavaScript('document.querySelector("aside").hidden && !document.querySelector("main").inert'), true);
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('document.activeElement.id'), 'prompt');
    event('status', 'Переподключаемся · 1.2 с');
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('!document.getElementById("status").hidden && !!document.getElementById("status").closest("main>header") && !document.querySelector("#composer #status,#composer .plan")'), true);
    event('status', 'Готово · используется подписка ChatGPT');
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("status").hidden'), true);
    console.log('SELF_TEST_PASS: overlay drawer preserves chat width; profile and fullscreen settings have working Back/Escape; reconnect status appears in header without a composer footer');
    settings.autoSend = false;
    const originalCorrectionService=service, originalCorrectionSetting=settings.aiCorrection;
    settings.aiCorrection=true;
    await win.webContents.executeJavaScript('window.__correctionEvents=[];window.chat.listen("transcript",value=>window.__correctionEvents.push(value))');
    let releaseCorrection,correctionCall;
    service={stream:async options=>{correctionCall=options;await new Promise(resolve=>{releaseCorrection=resolve;});const result='Добавь endpoint в FastAPI.';options.onDelta(result);return result;}};
    const beforeCorrectionMessages=current().messages.length;
    await command('voice-start','mic');
    handleVoiceMessage({type:'final',id:activeVoiceID,text:'Добавь endpoint в fastapi.'});
    await waitAudio(()=>!!releaseCorrection);
    assert.equal(voice,true);assert.equal(voiceFinalizing,true);assert.equal(correctionCall.maxRetries,0);
    assert.equal(correctionCall.messages.length,2);assert.equal(correctionCall.messages[0].role,'system');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("cancel-voice").hidden'),false);
    releaseCorrection();await waitAudio(()=>!voice);
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('window.__correctionEvents.filter(value=>value.final).at(-1).text'),'Добавь endpoint в FastAPI.');
    assert.equal(current().messages.length,beforeCorrectionMessages);
    releaseCorrection=null;
    await command('voice-start','mic');handleVoiceMessage({type:'final',id:activeVoiceID,text:'Добавь endpoint в fastapi.'});
    await waitAudio(()=>!!releaseCorrection);await command('voice-cancel');releaseCorrection();
    await win.webContents.executeJavaScript('new Promise(resolve=>setTimeout(resolve,30))');
    assert.equal(await win.webContents.executeJavaScript('window.__correctionEvents.filter(value=>value.final).length'),1);
    service={stream:async()=>{throw new Error('synthetic network failure');}};
    await command('voice-start','mic');handleVoiceMessage({type:'final',id:activeVoiceID,text:'Исходный текст сохранён'});await waitAudio(()=>!voice);
    await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(resolve))');
    assert.equal(await win.webContents.executeJavaScript('window.__correctionEvents.filter(value=>value.final).at(-1).text'),'Исходный текст сохранён');
    service=originalCorrectionService;settings.aiCorrection=originalCorrectionSetting;
    settings.autoSend = oldAutoSend; worker = undefined; state();
    console.log('SELF_TEST_PASS: AI correction isolates transcript, blocks final send until ready, preserves failures and ignores results after cancellation');
    console.log('SELF_TEST_PASS: system audio streams PCM, ignores stale sessions, finishes and auto-sends before a delayed AudioContext close resolves');
    const previewDraft=await attachmentStore.add(pngFixture,draftFiles());drafts.set(draftKey(),[...draftFiles(),previewDraft]);state();
    await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+8000;const timer=setInterval(()=>{const image=document.querySelector('#attachment-tray .photo-thumb img');if(image?.complete&&image.naturalWidth>0){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error('Draft thumbnail did not load'));}},30);})`);
    await win.webContents.executeJavaScript(`document.getElementById('prompt').value='Unsent draft stays';document.querySelector('#attachment-tray .photo-thumb').click();`);
    await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+4000;const timer=setInterval(()=>{const image=document.querySelector('#image-viewer img');if(image?.complete&&image.naturalWidth===64){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error('Full image did not load'));}},30);})`);
    assert.equal(await win.webContents.executeJavaScript('!document.getElementById("image-viewer").hidden && document.querySelector("main").inert'),true);
    await win.webContents.executeJavaScript('Promise.all(document.getElementById("image-viewer").getAnimations().map(a=>a.finished.catch(()=>{})))');
    fs.writeFileSync(path.join(app.getPath('temp'),'gpt-image-preview.png'),(await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('document.getElementById("image-zoom").click()');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("image-viewer").classList.contains("original-size")'),true);
    await win.webContents.executeJavaScript('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("image-viewer").hidden && !document.querySelector("main").inert && document.getElementById("prompt").value === "Unsent draft stays"'),true);
    await win.webContents.executeJavaScript('document.querySelector(".message-files .photo-thumb").click()');
    assert.equal(await win.webContents.executeJavaScript('!document.getElementById("image-viewer").hidden'),true);
    await win.webContents.executeJavaScript('document.getElementById("image-close").click();document.getElementById("shortcuts").click()');
    assert.equal(await win.webContents.executeJavaScript('!document.getElementById("shortcuts-menu").hidden && ["⌘⌥1","⌘⌥2","⌘⇧Space","⌘N"].every(text=>document.getElementById("shortcuts-menu").textContent.includes(text)) && !["Ввод и ответы","Навигация","Кнопка +"].some(text=>document.getElementById("shortcuts-menu").textContent.includes(text))'),true);
    await win.webContents.executeJavaScript('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));document.getElementById("prompt").value="";document.getElementById("prompt").dispatchEvent(new Event("input"))');
    await command('remove-attachment',previewDraft.id);
    console.log('SELF_TEST_PASS: draft and sent photos open inside the app, full image and 1:1 zoom load, Escape preserves the draft, shortcuts list opens and closes');
    const regionResult = regionSelector.select();
    try {
      await waitAudio(()=>regionSelector.window?.isVisible());
      const layer = regionSelector.window;
      assert.equal(layer.isFocusable(), false);
      assert.equal(await layer.webContents.executeJavaScript('getComputedStyle(document.body).backgroundColor'), 'rgba(0, 0, 0, 0)');
      assert.equal(await layer.webContents.executeJavaScript('document.body.textContent.trim()'), '');
      layer.webContents.sendInputEvent({type:'mouseDown',x:40,y:40,button:'left',clickCount:1});
      layer.webContents.sendInputEvent({type:'mouseMove',x:150,y:120,button:'left'});
      layer.webContents.sendInputEvent({type:'mouseUp',x:150,y:120,button:'left',clickCount:1});
      const rect = await regionResult; assert.equal(rect.width,110); assert.equal(rect.height,80);
      assert.equal(regionSelector.window,null);
      const cancelResult = regionSelector.select(); await waitAudio(()=>regionSelector.window?.isVisible()); regionSelector.cancel(); assert.equal(await cancelResult,null);
      console.log('SELF_TEST_PASS: unpainted nonactivating region selector returns the dragged rectangle and cancellation cleans it up');
    } finally { regionSelector.cancel(); }
    const fence = String.fromCharCode(96).repeat(3);
    const savedMarkdown = { id: crypto.randomUUID(), role: 'assistant', text: '## Saved answer\n\n**Persistent bold** and $x^2$\n\n| A | B |\n|---|---|\n| one | two |\n\n' + fence + 'python\nprint("saved")\n' + fence + '\n\n' + fence + 'mermaid\ngraph LR\nA[Saved] --> B[Ready]\n' + fence };
    current().messages.push(savedMarkdown); save();
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).chats.find(c => c.id === selected).messages.at(-1).text, savedMarkdown.text);
    for (let reload = 0; reload < 2; reload++) {
      await win.loadFile('index.html'); state();
      const selector = '.message[data-id="' + savedMarkdown.id + '"]';
      await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+20000; const timer=setInterval(()=>{const host=document.querySelector(${JSON.stringify(selector)});const image=host?.querySelector('.diagram img');if(host?.querySelector('strong') && host.querySelector('table') && host.querySelector('.katex') && host.querySelector('pre code') && image?.complete && image.naturalWidth>0){clearInterval(timer);resolve();}else if(Date.now()>deadline){clearInterval(timer);reject(new Error('Saved Markdown did not restore'));}},30);})`);
      assert.equal(await win.webContents.executeJavaScript(`(()=>{const img=document.querySelector(${JSON.stringify(selector)}).querySelector('.diagram img');const xml=new DOMParser().parseFromString(decodeURIComponent(img.src.slice(img.src.indexOf(',')+1)),'image/svg+xml');return xml.querySelectorAll('text').length>=2 && xml.documentElement.textContent.includes('Saved') && xml.documentElement.textContent.includes('Ready');})()`), true);
    }
    console.log('SELF_TEST_PASS: saved Markdown, code, table, math and readable Mermaid labels survive two renderer reloads');
    win.setContentSize(400, 650);
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await win.webContents.executeJavaScript('document.documentElement.scrollWidth <= innerWidth'), true);
    const messageFont = Number(await win.webContents.executeJavaScript('parseFloat(getComputedStyle(document.querySelector(".message")).fontSize)'));
    assert.ok(messageFont >= 12 && messageFont <= 13);
    assert.ok(await win.webContents.executeJavaScript('document.getElementById("input-bar").getBoundingClientRect().height <= 46'));
    assert.equal(await win.webContents.executeJavaScript('!!document.getElementById("mic").closest("#input-bar")'), true);
    assert.equal(await win.webContents.executeJavaScript('!!document.getElementById("system-audio").closest("#input-bar")'), true);
    console.log('SELF_TEST_PASS: speed selection, collapsible sidebar, small-window layout, Markdown tables, math, HTML sanitization');
    console.log('SELF_TEST_PASS: Mermaid diagram renders and HTML preview is sandboxed');
    await win.webContents.executeJavaScript('document.getElementById("toggle-sidebar").click(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await win.webContents.executeJavaScript('matchMedia("(prefers-reduced-motion: reduce)").matches || parseFloat(getComputedStyle(document.getElementById("chat-drawer")).transitionDuration)>0'), true);
    await win.webContents.executeJavaScript('Promise.all(document.getElementById("chat-drawer").getAnimations().map(a=>a.finished.catch(()=>{}))).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
    assert.equal(await win.webContents.executeJavaScript('getComputedStyle(document.getElementById("chat-drawer")).opacity'), '1');
    assert.equal(await win.webContents.executeJavaScript(`(()=>{const a=document.getElementById('profile-open'),b=document.getElementById('options');const x=getComputedStyle(a),y=getComputedStyle(b);return a.querySelectorAll('svg').length===1&&b.querySelectorAll('svg').length===1&&x.fontSize===y.fontSize&&x.padding===y.padding&&a.getBoundingClientRect().x===b.getBoundingClientRect().x&&a.querySelector('span:last-child').getBoundingClientRect().x===b.querySelector('span:last-child').getBoundingClientRect().x&&getComputedStyle(document.getElementById('new')).backgroundColor==='rgba(0, 0, 0, 0)';})()`), true);
    fs.writeFileSync(path.join(app.getPath('temp'), 'gpt-drawer-preview.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('document.getElementById("options").click(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await win.webContents.executeJavaScript('matchMedia("(prefers-reduced-motion: reduce)").matches || parseFloat(getComputedStyle(document.getElementById("settings-page")).transitionDuration)>0'), true);
    assert.equal(await win.webContents.executeJavaScript('document.getElementById("chat-drawer").hidden && document.getElementById("chat-drawer").inert'), true);
    await win.webContents.executeJavaScript('new Promise(resolve=>setTimeout(resolve,280))');
    fs.writeFileSync(path.join(app.getPath('temp'), 'gpt-settings-preview.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript('document.getElementById("settings-page-back").click(); document.getElementById("drawer-back").click(); new Promise(resolve=>setTimeout(resolve,280))');
    assert.equal(await win.webContents.executeJavaScript('getComputedStyle(document.getElementById("chat-drawer")).display === "none" && !document.querySelector("main").inert'), true);
    console.log('SELF_TEST_PASS: animated drawer and settings, identical aligned profile/settings icons, flat new-chat action, and closing screens release input');
    fs.writeFileSync(path.join(app.getPath('temp'), 'gpt-chat-preview.png'), (await win.webContents.capturePage()).toPNG());
    console.log('SELF_TEST_PASS: local UI, isolation, no embedded website, chat persistence, opacity, streamed reply through IPC'); app.exit(0);
  } catch (e) { console.error(e); app.exit(1); }
}
