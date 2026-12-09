const labels = { none: 'Без рассуждений', minimal: 'Минимальная', low: 'Низкая', medium: 'Средняя', high: 'Высокая', xhigh: 'Очень высокая', max: 'Максимальная', ultra: 'Ultra' };
const order = Object.keys(labels);
function effortFor(state, model) {
  if (model?.efforts?.includes(state.settings.effort)) return state.settings.effort;
  const preferences = { fast: ['none', 'minimal', 'low', 'medium', 'high'], normal: ['medium', model?.defaultEffort, 'low', 'high', 'minimal', 'none'], deep: ['high', 'xhigh', 'max', 'ultra', 'medium', 'low'], maximum: ['ultra', 'max', 'xhigh', 'high', 'medium', 'low'] };
  return (preferences[state.settings.speed || 'fast'] || []).find(e => model?.efforts?.includes(e));
}
export function setupChatMenus({ modelButton, effortButton, command }) {
  const panel = document.createElement('div'); panel.className = 'chat-menu'; panel.hidden = true; panel.setAttribute('role', 'menu'); document.body.append(panel);
  const sub = document.createElement('div'); sub.className = 'chat-menu model-submenu'; sub.hidden = true; sub.setAttribute('role', 'menu'); document.body.append(sub);
  let state, anchor, signature;
  const close = () => { panel.hidden = sub.hidden = true; panel.inert = sub.inert = true; modelButton.setAttribute('aria-expanded', 'false'); effortButton.setAttribute('aria-expanded', 'false'); };
  function item(host, label, checked, click) {
    const button = document.createElement('button'); button.type = 'button'; button.setAttribute('role', 'menuitemradio'); button.setAttribute('aria-checked', String(checked));
    const text = document.createElement('span'); text.textContent = label; const mark = document.createElement('span'); mark.textContent = checked ? '✓' : ''; mark.setAttribute('aria-hidden', 'true'); button.append(text, mark);
    button.onclick = () => { close(); anchor.focus(); click?.(); }; host.append(button); return button;
  }
  function place(host, button, adjacent = false) {
    const rect = button.getBoundingClientRect(); const width = Math.min(260, innerWidth - 20);
    host.style.width = width + 'px'; host.style.maxHeight = Math.max(100, innerHeight - 24) + 'px';
    const left = adjacent ? rect.right + 4 + width <= innerWidth - 10 ? rect.right + 4 : Math.max(10, rect.left - width - 4) : rect.left;
    host.style.left = Math.max(10, Math.min(left, innerWidth - width - 10)) + 'px';
    host.style.top = Math.max(10, Math.min(adjacent ? rect.top : rect.bottom + 7, innerHeight - host.offsetHeight - 10)) + 'px';
  }
  function open(kind) {
    const button = kind === 'model' ? modelButton : effortButton;
    if (!panel.hidden && anchor === button) { close(); return; }
    close(); anchor = button; button.setAttribute('aria-expanded', 'true'); panel.replaceChildren(); sub.replaceChildren();
    const chosen = state.models.find(m => m.id === state.settings.model);
    if (kind === 'model') {
      item(panel, chosen?.name || 'Выберите модель', true);
      const more = item(panel, 'Другие модели', false); more.setAttribute('role', 'menuitem'); more.removeAttribute('aria-checked'); more.setAttribute('aria-haspopup', 'menu'); more.lastChild.textContent = '›';
      for (const model of state.models) item(sub, model.name, model.id === chosen?.id, () => command('settings', { model: model.id }));
      const showSub = () => { sub.hidden = false; sub.inert = false; more.setAttribute('aria-expanded', 'true'); place(sub, panel, true); };
      more.onpointerenter = showSub; more.onfocus = showSub; more.onclick = showSub;
      more.onkeydown = e => { if (e.key === 'ArrowRight') { e.preventDefault(); showSub(); sub.querySelector('button')?.focus(); } };
      const refresh = item(panel, 'Обновить список', false, () => command('models')); refresh.setAttribute('role', 'menuitem'); refresh.removeAttribute('aria-checked');
    } else {
      const efforts = [...(chosen?.efforts || [])].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      for (const effort of efforts) item(panel, labels[effort] || effort, effort === effortFor(state, chosen), () => command('settings', { effort }));
    }
    panel.hidden = false; panel.inert = false; place(panel, button);
  }
  for (const [button, kind] of [[modelButton, 'model'], [effortButton, 'effort']]) {
    button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false'); button.onclick = () => open(kind);
    button.onkeydown = e => { if (e.key === 'ArrowDown') { e.preventDefault(); open(kind); panel.querySelector('button')?.focus(); } };
  }
  document.addEventListener('pointerdown', e => { if (!panel.contains(e.target) && !sub.contains(e.target) && e.target !== modelButton && e.target !== effortButton && !modelButton.contains(e.target) && !effortButton.contains(e.target)) close(); });
  document.addEventListener('keydown', e => {
    if (panel.hidden) return;
    if (e.key === 'Escape') { close(); anchor.focus(); }
    if (e.key === 'Tab') close();
    const menu = e.target.closest('.chat-menu');
    if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault(); const buttons = [...menu.querySelectorAll('button')]; const index = buttons.indexOf(document.activeElement);
      buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  });
  window.addEventListener('resize', close);
  document.addEventListener('navigation-open', close);
  return value => {
    state = value; const model = state.models.find(m => m.id === state.settings.model);
    const next = JSON.stringify([state.models, state.settings.model, state.settings.speed, state.settings.effort, state.voice, state.working]);
    if (signature === next) return; signature = next; close();
    modelButton.textContent = model?.name || 'Выберите модель'; modelButton.disabled = state.working || state.voice || !state.models.length;
    effortButton.textContent = labels[effortFor(state, model)] || 'Авто'; effortButton.disabled = state.working || state.voice || !model?.efforts?.length;
    effortButton.title = 'Глубина рассуждений: меньший уровень обычно даёт ответ быстрее';
  };
}
