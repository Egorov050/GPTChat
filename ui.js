'use strict';
import { openCapture } from './capture.mjs';
import { LiveReveal } from './live-reveal.mjs';
import { setupChatMenus } from './chat-menus.mjs';
import { setupNavigation } from './navigation.mjs';
import { setupImages } from './image-viewer.mjs';
import { setupShortcuts } from './shortcuts.mjs';
import { animatePlaceholder } from './animated-placeholder.mjs';
import { setupTerminologySettings } from './terminology-settings.mjs';
const $ = id => document.getElementById(id);
let markdown;
const formatterReady = import('./rendered/format.js').then(module => { markdown = module.renderMarkdown; }).catch(error => { console.error('Markdown:', error.message); });
const messageSources = new Map(), messageViews = new Map();
let state, renderedChat = '', recording = false, recordingSource = '', startingCapture = false, releasingAudio = false, acceptTranscript = false, audio, stream, processor, micSource, baseText = '', lastVoiceText = '', flushing;
let pendingDictation;
let hint, focusPending = false, recentPointer = 0;
function focusComposer() {
  if (focusPending) return;
  focusPending = true;
  requestAnimationFrame(() => { focusPending = false; if (!document.querySelector('main').inert && !document.querySelector('.chat-menu:not([hidden])')) $('prompt').focus({ preventScroll: true }); hint?.refresh(); });
}
document.addEventListener('pointerdown', () => { recentPointer = Date.now(); }, true);
document.addEventListener('composer-focus', focusComposer);
window.chat.listen('focus-composer', focusComposer);
window.addEventListener('focus', () => { requestAnimationFrame(() => { if (Date.now() - recentPointer > 200) focusComposer(); }); });
const svg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const captureIcons = {
  mic: svg('<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/>'),
  system: svg('<path d="M3 7v10M7 10v4M11 4v16M15 8v8M19 6v12M23 10v4"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>'),
  busy: svg('<circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="4" cy="12" r="2" fill="currentColor"/><circle cx="20" cy="12" r="2" fill="currentColor"/>')
};
function updateCaptureButtons() {
  for (const [id, source] of [['mic', 'mic'], ['system-audio', 'system']]) {
    const active = recording && recordingSource === source;
    const busy = startingCapture || (state?.voice && !recording);
    $(id).innerHTML = active ? captureIcons.stop : busy && recordingSource === source ? captureIcons.busy : captureIcons[source];
    $(id).disabled = !!(startingCapture || state?.asr === 'starting' || state?.working || (state?.voice && !recording) || (recording && recordingSource !== source));
    $(id).classList.toggle('recording', active); $(id).setAttribute('aria-pressed', String(active));
    $(id).title = active ? 'Закончить запись' : source === 'mic' ? 'Запись микрофона' : 'Запись звука ноутбука · Zoom и другие приложения';
    $(id).setAttribute('aria-label', $(id).title);
  }
  $('cancel-voice').hidden = !(recording || state?.voice);
  $('input-bar').classList.toggle('is-recording', recording);
}
updateCaptureButtons();
$('send').innerHTML = svg('<path d="M12 20V4M5 11l7-7 7 7"/>');
$('stop').innerHTML = captureIcons.stop;
function setStatus(text = '') {
  for (const id of ['status', 'profile-status', 'settings-status']) {
    const target = $(id); if (!target) continue;
    target.textContent = text;
    target.hidden = !text || /^(Готово|Первые слова ответа:|Диктовка завершена|Выполнен выход$|Войдите через ChatGPT$)/.test(text);
  }
}
async function command(name, value) { const result = await window.chat.command(name, value); if (result.error) setStatus(result.error); return result; }
const updateChatMenus = setupChatMenus({ modelButton: $('model'), effortButton: $('speed'), command });
const images = setupImages();
$('toggle-sidebar').innerHTML = svg('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>');
$('options').innerHTML = svg('<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="#15171b"/><circle cx="15" cy="12" r="2" fill="#15171b"/><circle cx="9" cy="18" r="2" fill="#15171b"/>');
const windowOptions = document.createElement('div'); windowOptions.className = 'window-options'; windowOptions.append($('pin'), $('protect')); $('settings').prepend(windowOptions);
const speechLabel = document.createElement('label'); speechLabel.textContent = 'Распознавание речи';
const speechModel = document.createElement('select'); speechModel.id = 'asr-model'; speechModel.setAttribute('aria-label', 'Модель распознавания речи'); speechLabel.append(speechModel); $('settings').append(speechLabel);
const languageLabel=document.createElement('label');languageLabel.textContent='Языки TinyASR';
const speechLanguage=document.createElement('select');speechLanguage.id='asr-languages';speechLanguage.setAttribute('aria-label','Языки TinyASR');
for(const [value,label] of [['en,ru','Русский + English'],['en,uk','Українська + English'],['en,ru,uk','RU / EN / UK'],['ru','Русский'],['en','English'],['uk','Українська']])speechLanguage.append(new Option(label,value));
languageLabel.append(speechLanguage);speechLanguage.onchange=()=>command('settings',{asrLanguages:speechLanguage.value});
$('settings').append($('mic-settings')); $('mic-settings').hidden = false;
$('vocabulary').closest('details').querySelector('summary').textContent='Подсказки для AI и Qwen';
const correctionLabel=document.createElement('label');correctionLabel.className='autosend';
const correctionToggle=document.createElement('input');correctionToggle.type='checkbox';correctionToggle.id='ai-correction';
correctionLabel.append(correctionToggle,'AI-коррекция диктовки');
const correctionHelp=document.createElement('small');correctionHelp.textContent='Исправляет пунктуацию и технические термины через подписку ChatGPT. Дополнительный запрос: до 4,5 с. При ошибке сохраняется исходный текст.';
const modeLabel=document.createElement('label');modeLabel.textContent='Режим коррекции';
const correctionMode=document.createElement('select');correctionMode.id='correction-mode';correctionMode.append(new Option('Быстро: один запрос','fast'),new Option('Точно: отдельная правка','precise'));modeLabel.append(correctionMode);
$('auto-send').closest('label').after(correctionLabel,modeLabel,correctionHelp);
correctionToggle.onchange=()=>command('settings',{aiCorrection:correctionToggle.checked});
correctionMode.onchange=()=>command('settings',{voiceCorrectionMode:correctionMode.value});
const privateLabel = document.createElement('label'); privateLabel.className = 'private-cursor-label';
const privateToggle = document.createElement('input'); privateToggle.type = 'checkbox'; privateToggle.id = 'cursor-privacy';
privateLabel.append(privateToggle, 'Приватный курсор · экспериментальный'); $('settings').append(privateLabel);
const privateHelp = document.createElement('small'); privateHelp.textContent = 'Системный указатель фиксируется у края активного окна, внутри работает виртуальный. Esc отключает режим. Поведение в Zoom требует отдельной проверки.'; $('settings').append(privateHelp);
function settingsGroup(title, nodes, open = false) {
  const group = document.createElement('details'); group.className = 'settings-group'; group.open = open;
  const summary = document.createElement('summary'); summary.textContent = title; group.append(summary, ...nodes); return group;
}
const appearance = [$('opacity').closest('label'), $('font-size').closest('label'), windowOptions];
const context = [$('context-messages').closest('label'), $('context-messages').closest('label').nextElementSibling];
const groups = [settingsGroup('Окно и оформление', appearance, true), settingsGroup('Диктовка и звук', [speechLabel, languageLabel, $('mic-settings')], true), settingsGroup('Контекст чата', context), settingsGroup('Приватный курсор', [privateLabel, privateHelp])];
const terminologySettings=setupTerminologySettings({command});
groups.splice(2,0,settingsGroup('Термины и произношения',[terminologySettings.element]));
const screenshotHelp = document.createElement('p'); screenshotHelp.className = 'screenshot-help';
screenshotHelp.textContent = '⌘⌥1 — снимок экрана под указателем. ⌘⌥2 — область: зажмите левую кнопку и протяните от одного угла к другому. Рамка выделения не рисуется. Esc — отмена. Снимок прикрепляется к текущему черновику без отправки. Запись звука продолжается.';
const screenPermissions = document.createElement('button'); screenPermissions.textContent = 'Разрешить доступ к экрану в macOS'; screenPermissions.onclick = () => command('screen-permission-request');
groups.push(settingsGroup('Снимки экрана', [screenshotHelp, screenPermissions]));
$('settings').replaceChildren(...groups);
const navigation = setupNavigation({ settings: $('settings'), profileContent: document.querySelector('.account'), options: $('options'), toggle: $('toggle-sidebar'), onSettings: () => { microphones().catch(() => {}); command('ready'); } });
document.querySelector('main>header').append($('status')); setStatus();
setupShortcuts({svg});
document.querySelector('.plan').remove();
$('mic-settings').append($('installation'));
$('welcome').querySelector('p').textContent = 'Начните новый чат. Подключить аккаунт и проверить подписку можно в профиле.';
const welcomeProfile = document.createElement('button'); welcomeProfile.textContent = 'Открыть профиль'; welcomeProfile.onclick = navigation.profile; $('welcome').append(welcomeProfile);
$('pin').textContent = 'Поверх приложений'; $('protect').textContent = 'Защита от захвата';
speechModel.onchange = () => command('settings', { asrModel: speechModel.value });
function updateSpeechModels(models = []) {
  speechModel.replaceChildren();
  for (const model of models) {
    const suffix = model.installed ? '' : model.downloading ? model.progress >= 100 ? ' · подготовка' : ` · загрузка ≈${model.progress}%` : ' · не установлена';
    const option = new Option(model.name + suffix, model.id); option.disabled = !model.installed; speechModel.append(option);
  }
  speechModel.value = state?.settings.asrModel || 'qwen'; speechModel.disabled = state?.voice || state?.working;
  languageLabel.hidden=state?.settings.asrModel!=='tinyasr';speechLanguage.value=state?.settings.asrLanguages||'en,ru';speechLanguage.disabled=state?.voice||state?.working;
}
window.chat.listen('speech-models', models => { if (state) state.speechModels = models; updateSpeechModels(models); });
privateToggle.onchange = () => command('settings', { cursorPrivacy: privateToggle.checked });
const virtualCursor = document.createElement('div'); virtualCursor.id = 'virtual-cursor'; virtualCursor.hidden = true; virtualCursor.setAttribute('aria-hidden', 'true'); document.body.append(virtualCursor);
const cursorShapes = {
  arrow: '<svg viewBox="0 0 20 26"><path d="M2 2v19l5-5 4 8 4-2-4-8h7Z" fill="#161b24" stroke="white" stroke-width="1.5"/></svg>',
  text: '<svg viewBox="0 0 20 26"><path d="M5 3h10M10 3v20M5 23h10" fill="none" stroke="white" stroke-width="3"/><path d="M5 3h10M10 3v20M5 23h10" fill="none" stroke="#18202c" stroke-width="1.2"/></svg>',
  hand: svg('<path d="M8 12V4a2 2 0 0 1 4 0v7M12 10a2 2 0 0 1 4 0v2M16 11a2 2 0 0 1 4 0v5c0 5-3 7-6 7h-2c-2 0-3-1-5-4l-3-5a2 2 0 0 1 3-2l2 3"/>')
};
window.chat.listen('pointer', pointer => {
  virtualCursor.hidden = !pointer.locked;
  if (!pointer.locked) return;
  virtualCursor.style.transform = `translate(${pointer.x}px,${pointer.y}px)`;
  const target = document.elementFromPoint(pointer.x, pointer.y);
  const shape = target?.closest('textarea,input:not([type=checkbox]):not([type=range]),[contenteditable=true]') ? 'text' : target?.closest('button,select,a,summary,[role=button]') ? 'hand' : 'arrow';
  if (virtualCursor.dataset.shape !== shape) { virtualCursor.dataset.shape = shape; virtualCursor.innerHTML = cursorShapes[shape]; }
});
document.documentElement.addEventListener('mouseenter', () => { if (state?.settings.cursorPrivacy) command('cursor-enter'); });
const attachmentTray = document.createElement('div'); attachmentTray.id = 'attachment-tray'; attachmentTray.hidden = true; $('input-bar').before(attachmentTray);
$('mic-options').title = 'Добавить файлы с компьютера'; $('mic-options').setAttribute('aria-label', $('mic-options').title); $('mic-options').removeAttribute('aria-expanded');
let attachmentSignature;
function showAttachments(files = []) {
  const signature=JSON.stringify([files.map(file=>file.id),state?.working,state?.auth.active]);
  if(signature===attachmentSignature)return;attachmentSignature=signature;
  attachmentTray.replaceChildren(); attachmentTray.hidden = !files.length;
  for (const file of files) {
    const chip = document.createElement('div'); chip.className = 'attachment-chip';
    const label = document.createElement('span'); label.textContent = file.name; label.title = file.name;
    const size = document.createElement('small'); size.textContent = file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(file.size / 1024)) + ' КБ';
    const remove = document.createElement('button'); remove.textContent = '×'; remove.title = 'Убрать ' + file.name; remove.setAttribute('aria-label', remove.title); remove.onclick = () => command('remove-attachment', file.id); remove.disabled = state?.working;
    if(file.kind==='image')chip.append(images.thumbnail(file));
    chip.append(label, size, remove); attachmentTray.append(chip);
  }
}
for (const name of ['login', 'cancel-login', 'logout', 'usage', 'stop']) $(name).onclick = () => command(name);
$('login').textContent = 'Войти через ChatGPT';
$('new').onclick = async () => { const result = await command('new'); if (!result.error) navigation.closeDrawer(); };
$('reauth').onclick = () => command('login', state?.auth.active);
$('accounts').onchange = () => command('account', $('accounts').value);
$('install-voice').onclick = () => command('install-voice');
$('opacity').oninput = () => command('settings', { opacity: Number($('opacity').value) / 100 });
$('font-size').oninput = () => command('settings', { fontSize: Number($('font-size').value) });
$('context-messages').onchange = () => command('settings', { contextMessages: Number($('context-messages').value) });
$('system-audio-settings').onclick = () => command('system-audio-settings');
function resizePrompt() { const prompt = $('prompt'); prompt.style.height = 'auto'; prompt.style.height = Math.min(132, prompt.scrollHeight) + 'px'; $('send').hidden = !!state?.working || (!prompt.value.trim() && !state?.attachments?.length) || recording || !!state?.voice; }
$('prompt').oninput = () => { pendingDictation=undefined;resizePrompt(); hint?.refresh(); };
async function microphones() {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  $('mic-device').replaceChildren(new Option('Системный микрофон', ''));
  for (const [index, device] of devices.entries()) if (device.deviceId && device.deviceId !== 'default') $('mic-device').append(new Option(device.label || `Микрофон ${index + 1}`, device.deviceId));
  $('mic-device').value = state?.settings.micDevice || '';
}
$('mic-device').onchange = () => command('settings', { micDevice: $('mic-device').value });
$('mic-options').onclick = () => command('attach-files');
$('auto-send').onchange = () => command('settings', { autoSend: $('auto-send').checked });
$('save-vocabulary').onclick = () => command('settings', { vocabulary: $('vocabulary').value });
for (const [id, key] of [['pin', 'pinned'], ['protect', 'protected']]) $(id).onclick = () => command('settings', { [key]: !state.settings[key] });
async function submit() {
  const text = $('prompt').value.trim(); if (!text && !state?.attachments?.length) return;
  const metadata=pendingDictation;
  const hints=metadata&&metadata.chat===state.selected&&metadata.account===state.auth.active&&metadata.text===text?metadata.hints:undefined;
  pendingDictation=undefined;
  followMessages = true;
  $('prompt').value = ''; resizePrompt();
  const result = await command('send', hints?.length?{text,dictationHints:hints}:text); if (result.error && !$('prompt').value) { $('prompt').value = text;pendingDictation=metadata; resizePrompt(); }
}
$('send').onclick = submit;
$('prompt').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!state?.working && !state?.voice) submit(); } };
let scrollPending = false, followMessages = true;
$('messages').addEventListener('scroll', () => { const el = $('messages'); if (el.scrollHeight - el.scrollTop - el.clientHeight < 3) followMessages = true; }, { passive: true });
$('messages').addEventListener('wheel', e => { if (e.deltaY < 0) followMessages = false; }, { passive: true });
$('messages').addEventListener('touchmove', () => { followMessages = false; }, { passive: true });
$('messages').addEventListener('pointerdown', e => { if (e.target === $('messages')) followMessages = false; });
$('messages').addEventListener('keydown', e => { if (['PageUp', 'Home', 'ArrowUp'].includes(e.key)) followMessages = false; });
function scroll() { if (followMessages && !scrollPending) { scrollPending = true; requestAnimationFrame(() => { if (followMessages) $('messages').scrollTop = $('messages').scrollHeight; scrollPending = false; }); } }
function paintMessage(id, final = false) {
  const view = messageViews.get(id); if (!view) return;
  const source = view.shown || '';
  if (markdown && view.role === 'assistant' && source) markdown(view.text, source, { final, external: url => command('external', url) });
  else view.text.textContent = source || (final ? '' : '…');
  view.formatter = markdown;
  view.article.classList.toggle('streaming', !final && view.role === 'assistant');
}
function appendMessage(message) {
  const article = document.createElement('article'); article.className = 'message ' + message.role; article.dataset.id = message.id;
  const who = document.createElement('div'); who.className = 'who'; who.textContent = message.role === 'user' ? 'ВЫ' : 'GPT';
  const text = document.createElement('div'); text.className = 'text';
  messageSources.set(message.id, message.text);
  article.append(who, text);
  const error = document.createElement('div'); error.className = 'error'; error.hidden = true; article.append(error);
  const copy = document.createElement('button'); copy.textContent = 'Копировать'; copy.onclick = () => navigator.clipboard.writeText(messageSources.get(message.id) || ''); article.append(copy);
  const retry = document.createElement('button'); retry.textContent = 'Повторить'; retry.hidden = true; retry.onclick = () => command('retry-message', message.id); article.append(retry);
  const repeat = document.createElement('button'); repeat.className = 'repeat-user'; repeat.innerHTML = svg('<path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 2M4 17l2 2a7 7 0 0 0 12-2"/>'); repeat.title = 'Отправить снова: «Следуй правилам, которые мы указали в чате»'; repeat.setAttribute('aria-label', 'Повторить сообщение с напоминанием правил'); repeat.hidden = message.role !== 'user'; repeat.onclick = () => command('repeat-user', message.id); article.append(repeat);
  if (message.attachments?.length) { const files = document.createElement('div'); files.className = 'message-files'; for (const file of message.attachments) { if(file.kind==='image'){const item=images.thumbnail(file);const caption=document.createElement('span');caption.textContent=file.name;item.append(caption);files.append(item);}else{const item = document.createElement('span'); item.textContent = '↳ ' + file.name; files.append(item);} } text.before(files); }
  const view = { article, text, error, retry, repeat, role: message.role, pending: message.pending, source: message.text, shown: message.text };
  messageViews.set(message.id, view);
  if (message.role === 'assistant' && message.pending) view.reveal = new LiveReveal({ initial: message.text || '', paint: (source, final) => { view.shown = source; paintMessage(message.id, final); scroll(); } });
  paintMessage(message.id, !message.pending);
  $('messages').append(article);
}
window.chat.listen('state', next => {
  state = next;
  terminologySettings.update(state);
  images.updateIdentity(state.auth.active);
  showAttachments(state.attachments); $('mic-options').disabled = state.working;
  updateSpeechModels(state.speechModels);
  privateToggle.checked = !!state.settings.cursorPrivacy; privateToggle.disabled = !state.cursorAvailable;
  document.body.classList.toggle('cursor-privacy', !!state.settings.cursorPrivacy);
  if (!state.settings.cursorPrivacy) virtualCursor.hidden = true;
  document.documentElement.style.setProperty('--message-size', (state.settings.fontSize || 13) + 'px');
  $('font-size').value = state.settings.fontSize || 13; $('font-value').textContent = $('font-size').value;
  $('context-messages').value = state.settings.contextMessages || 0;
  updateInstallation(state.install);
  if (recording && !state.voice) { acceptTranscript = false; recording = false; recordingSource = ''; releaseAudio(false); }
  setStatus(state.status);
  $('chats').replaceChildren();
  for (const c of state.chats.filter(c => c.account === state.auth.active)) { const button = document.createElement('button'); button.textContent = c.title; button.classList.toggle('selected', c.id === state.selected); button.disabled = state.voice; button.onclick = async () => { const result = await command('select', c.id); if (!result.error) navigation.closeDrawer(); }; $('chats').append(button); }
  const welcome = $('welcome');
  if (renderedChat !== state.selected) {
    pendingDictation=undefined;
    focusComposer();
    followMessages = true;
    for (const view of messageViews.values()) view.reveal?.stop();
    messageViews.clear(); messageSources.clear(); $('messages').replaceChildren();
    if (!state.messages.length && welcome) $('messages').append(welcome);
    renderedChat = state.selected;
  }
  if (state.messages.length) $('welcome')?.remove();
  for (const message of state.messages) {
    if (!messageViews.has(message.id)) appendMessage(message);
    const view = messageViews.get(message.id);
    const changed = view.source !== message.text || view.pending !== message.pending || (view.role === 'assistant' && view.formatter !== markdown);
    messageSources.set(message.id, message.text); view.source = message.text; view.pending = message.pending;
    if (changed) {
      if (view.reveal) view.reveal.update(message.text, !message.pending);
      else { view.shown = message.text; paintMessage(message.id, !message.pending); }
    }
    view.error.textContent = message.error || ''; view.error.hidden = !message.error;
    view.retry.hidden = message.role !== 'assistant' || !message.error || state.working;
    view.repeat.disabled = state.working || state.voice;
  }
  scroll();
  updateChatMenus(state);
  $('accounts').replaceChildren();
  for (const a of state.auth.accounts) { const option = document.createElement('option'); option.value = a.key; option.textContent = a.label + (a.signedIn ? '' : ' · выход'); $('accounts').append(option); }
  $('accounts').value = state.auth.active;
  $('accounts').disabled = state.working || state.voice || state.auth.connecting;
  $('login').disabled = state.auth.connecting || state.working || state.voice; $('cancel-login').hidden = !state.auth.connecting;
  $('reauth').disabled = !state.auth.active || state.auth.connecting || state.working || state.voice;
  $('logout').disabled = !state.auth.active || state.auth.connecting || state.working || state.voice;
  $('send').disabled = state.working || state.voice || !state.models.length;
  $('stop').hidden = !state.working;
  $('send').hidden = state.working || state.voice || (!$('prompt').value.trim() && !state.attachments?.length);
  $('pin').classList.toggle('on', state.settings.pinned); $('protect').classList.toggle('on', state.settings.protected);
  $('opacity').value = Math.round(state.settings.opacity * 100); $('percent').textContent = `${$('opacity').value}%`;
  $('auto-send').checked = state.settings.autoSend;
  correctionToggle.checked=!!state.settings.aiCorrection;correctionToggle.disabled=state.voice||state.working;
  correctionMode.value=state.settings.voiceCorrectionMode||'fast';correctionMode.disabled=state.voice||!state.settings.aiCorrection;
  correctionHelp.textContent=state.settings.voiceCorrectionMode==='precise'?'Отдельная правка через ChatGPT: до 4,5 с, затем отправка. При ошибке исходный текст сохраняется.':'При автоотправке термины исправляются локально, уточнение диктовки идёт вместе с ответом GPT — без отдельного запроса. Без автоотправки выполняется отдельная правка.';
  if (document.activeElement !== $('vocabulary')) $('vocabulary').value = state.settings.vocabulary;
  const vocabularyEnabled=['qwen','qwen17'].includes(state.settings.asrModel)||state.settings.aiCorrection;
  $('vocabulary').disabled = !vocabularyEnabled; $('save-vocabulary').disabled = !vocabularyEnabled;
  $('vocabulary').title = 'Словарь применяется в Qwen и AI-коррекции. TinyASR и GigaAM напрямую подсказку не используют.';
  $('profile-open').title = state.auth.accounts.find(a => a.key === state.auth.active)?.label || 'Профиль';
  $('profile-summary').textContent = state.auth.accounts.find(a => a.key === state.auth.active)?.label || 'Подключите аккаунт ChatGPT';
  updateCaptureButtons();
  hint?.refresh();
});
window.chat.listen('delta', value => {
  if (value.chat !== state.selected) return;
  const view = messageViews.get(value.id); if (!view?.pending) return;
  messageSources.set(value.id, (messageSources.get(value.id) || '') + value.delta);
  view.source = messageSources.get(value.id); view.reveal?.update(view.source, false);
});
function updateInstallation(value) {
  if (!value) return;
  $('installation').hidden = state?.asr === 'ready';
  if (state?.asr === 'ready') return;
  const percent = Math.min(100, Math.round(100 * (value.downloaded || 0) / (value.total || 1)));
  $('install-label').textContent = value.phase === 'warming' ? 'Файлы загружены · подготовка движка' : `Установка диктовки: ${percent}%`;
  $('install-progress').value = percent;
  $('install-detail').textContent = `${Math.round((value.downloaded || 0)/1e6)} / ${Math.round((value.total || 0)/1e6)} МБ · ${value.running ? 'идёт загрузка; при обрыве готовые части сохраняются' : value.phase === 'warming' ? 'первый прогрев может занять время' : 'загрузку можно продолжить кнопкой справа'}`;
  $('install-voice').disabled = value.running; $('install-voice').textContent = value.running ? 'Загружается…' : 'Продолжить установку';
}
window.chat.listen('install', updateInstallation);
window.chat.listen('status', setStatus);
window.chat.listen('limit', () => { setStatus('Достигнут лимит. Проверить ограничения можно в профиле → Лимиты подписки.'); });
window.chat.listen('transcript', async result => {
  if (!acceptTranscript) return;
  lastVoiceText = result.text;
  $('prompt').value = [baseText, result.text].filter(Boolean).join(baseText ? '\n' : '');
  resizePrompt();
  if (result.final) {
    pendingDictation=result.text.trim()?{text:$('prompt').value.trim(),chat:state.selected,account:state.auth.active,hints:result.dictationHints||[]}:undefined;
    acceptTranscript = false;
    recording = false; recordingSource = ''; updateCaptureButtons();
    setStatus();
    if (result.text.trim() && state.settings.autoSend && state.models.length) await submit();
  }
});
async function releaseAudio(flush, onFlushed) {
  if (releasingAudio) return;
  releasingAudio = true;
  try {
    if (processor && flush) await new Promise(resolve => {
      const deadline = setTimeout(() => { flushing = undefined; resolve(); }, 500);
      flushing = () => { clearTimeout(deadline); resolve(); }; processor.port.postMessage('flush');
    });
    processor?.disconnect(); micSource?.disconnect(); stream?.getTracks().forEach(track => track.stop());
    // PCM messages are queued before finish on the same IPC channel. Closing
    // CoreAudio can now happen in parallel with ASR finalization.
    onFlushed?.();
    if (audio && audio.state !== 'closed') await audio.close();
    processor = micSource = stream = audio = undefined;
  } finally { releasingAudio = false; }
}
async function finishCapture() {
  if (!recording || releasingAudio) return;
  recording = false; updateCaptureButtons(); setStatus('Завершаю диктовку…');
  let finish;
  await releaseAudio(true, () => { finish = command('voice-stop'); });
  await finish;
}
async function toggleCapture(source) {
  if (!state || startingCapture) return;
  if (recording) { if (recordingSource === source) await finishCapture(); return; }
  startingCapture = true; recordingSource = source; updateCaptureButtons();
  try {
    if (state.asr === 'error') { await command('retry-voice'); return; }
    stream = await openCapture(source, { mediaDevices: navigator.mediaDevices, micDevice: state.settings.micDevice, authorize: command });
    audio = new AudioContext({ sampleRate: 16000 });
    if (audio.sampleRate !== 16000) throw new Error('Аудиоустройство не поддерживает частоту 16 кГц');
    await audio.audioWorklet.addModule('pcm-worklet.js');
    processor = new AudioWorkletNode(audio, 'pcm-processor');
    processor.port.onmessage = event => { if (event.data === 'flushed') { flushing?.(); flushing = undefined; } else window.chat.pcm(event.data); };
    const started = await command('voice-start', source); if (started.error) throw new Error(started.error);
    baseText = $('prompt').value.trim(); lastVoiceText = ''; recording = true; acceptTranscript = true;
    micSource = audio.createMediaStreamSource(stream); micSource.connect(processor); processor.connect(audio.destination); await audio.resume();
    for (const track of stream.getAudioTracks()) track.onended = () => { if (!releasingAudio && recording) finishCapture().catch(error => { setStatus(error.message); }); };
    setStatus(source === 'system' ? 'Слушаю звук ноутбука' : 'Слушаю микрофон');
  } catch (e) {
    await releaseAudio(false); recording = false; recordingSource = ''; acceptTranscript = false; await command('voice-cancel'); setStatus(e.message);
  } finally { startingCapture = false; updateCaptureButtons(); }
}
$('mic').onclick = () => toggleCapture('mic');
$('system-audio').onclick = () => toggleCapture('system');
$('cancel-voice').onclick = async () => { acceptTranscript = false; await releaseAudio(false); recording = false; recordingSource = ''; $('prompt').value = baseText; resizePrompt(); await command('voice-cancel'); };
formatterReady.then(() => command('ready'));
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
hint = animatePlaceholder($('prompt'), { paused: () => recording || state?.voice || document.hidden || document.querySelector('main').inert, reduced: () => motionPreference.matches });
document.addEventListener('visibilitychange', () => hint.refresh());
document.addEventListener('navigation-open', () => requestAnimationFrame(() => hint.refresh()));
motionPreference.addEventListener('change', () => hint.refresh());
focusComposer();
