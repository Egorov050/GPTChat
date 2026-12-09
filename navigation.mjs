export function setupNavigation({ settings, profileContent, options, toggle, onSettings }) {
  const main = document.querySelector('main'), drawer = document.querySelector('aside');
  let route = 'chat', parent = 'drawer', returnFocus;
  const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg>';
  const lineIcon = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  function action(button, label, path) {
    button.classList.add('drawer-action'); button.replaceChildren();
    const mark = document.createElement('span'); mark.className = 'drawer-action-icon'; mark.innerHTML = lineIcon(path);
    const text = document.createElement('span'); text.textContent = label; button.append(mark, text);
  }
  function backButton(id, action) {
    const button = document.createElement('button'); button.id = id; button.className = 'navigation-back'; button.innerHTML = icon; button.title = 'Назад'; button.setAttribute('aria-label', 'Назад'); button.onclick = action; return button;
  }
  const scrim = document.createElement('button'); scrim.id = 'drawer-scrim'; scrim.hidden = true; scrim.setAttribute('aria-label', 'Закрыть список чатов'); document.body.append(scrim);
  const drawerHead = document.createElement('div'); drawerHead.className = 'drawer-heading';
  const title = document.createElement('h2'); title.id = 'drawer-title'; title.textContent = 'Чаты';
  drawerHead.append(title, backButton('drawer-back', () => go('chat')));
  drawer.querySelector('.brand').replaceWith(drawerHead);
  const links = document.createElement('nav'); links.className = 'drawer-links'; links.setAttribute('aria-label', 'Аккаунт и приложение');
  const profileLink = document.createElement('button'); profileLink.id = 'profile-open'; profileLink.textContent = 'Профиль'; profileLink.onclick = () => go('profile');
  action(profileLink, 'Профиль', '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>');
  action(options, 'Настройки', '<path d="m9 3-.5 2a8 8 0 0 0-2 1L4.5 5.5l-2 3.5L4 10.5a8 8 0 0 0 0 3L2.5 15l2 3.5 2-.5a8 8 0 0 0 2 1L9 21h6l.5-2a8 8 0 0 0 2-1l2 .5 2-3.5-1.5-1.5a8 8 0 0 0 0-3L21.5 9l-2-3.5-2 .5a8 8 0 0 0-2-1L15 3Z"/><circle cx="12" cy="12" r="3"/>');
  action(document.getElementById('new'), 'Новый чат', '<path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 4l4 4M10 14l1-4 7-7a2.8 2.8 0 0 1 4 4l-7 7Z"/>');
  options.onclick = () => go('settings'); links.append(profileLink, options); drawer.append(links);
  function page(id, title, content) {
    const host = document.createElement('section'); host.id = id; host.className = 'navigation-page'; host.hidden = true; host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true');
    const heading = document.createElement('div'); heading.className = 'page-heading'; const label = document.createElement('h1'); label.id = id + '-title'; label.textContent = title;
    host.setAttribute('aria-labelledby', label.id); heading.append(backButton(id + '-back', () => go(parent)), label);
    const body = document.createElement('div'); body.className = 'page-body'; body.append(content); host.append(heading, body); document.body.append(host); return host;
  }
  const profile = page('profile-page', 'Профиль', profileContent);
  const settingsPage = page('settings-page', 'Настройки', settings); settings.hidden = false;
  for (const [host, id] of [[profile, 'profile-status'], [settingsPage, 'settings-status']]) {
    const status = document.createElement('p'); status.id = id; status.className = 'page-status'; status.setAttribute('role', 'status'); status.hidden = true; host.querySelector('.page-body').prepend(status);
  }
  const summary = document.createElement('p'); summary.id = 'profile-summary'; summary.className = 'profile-summary'; profileContent.prepend(summary);
  drawer.hidden = true; drawer.setAttribute('role', 'dialog'); drawer.setAttribute('aria-modal', 'true'); drawer.setAttribute('aria-labelledby', 'drawer-title');
  function go(next) {
    if (next === 'settings' || next === 'profile') { parent = route === 'drawer' ? 'drawer' : 'chat'; }
    if (route === 'chat' && next !== 'chat') returnFocus = document.activeElement;
    route = next; document.dispatchEvent(new Event('navigation-open'));
    drawer.hidden = next !== 'drawer'; scrim.hidden = next !== 'drawer';
    settingsPage.hidden = next !== 'settings'; profile.hidden = next !== 'profile';
    drawer.inert = drawer.hidden; scrim.inert = scrim.hidden; settingsPage.inert = settingsPage.hidden; profile.inert = profile.hidden;
    main.inert = next !== 'chat'; toggle.setAttribute('aria-expanded', String(next === 'drawer'));
    document.body.dataset.page = next;
    if (next === 'settings') { onSettings(); settingsPage.querySelector('.navigation-back').focus(); }
    else if (next === 'profile') profile.querySelector('.navigation-back').focus();
    else if (next === 'drawer') (parent === 'drawer' && returnFocus?.closest('aside') ? returnFocus : drawer.querySelector('.navigation-back')).focus();
    else { document.dispatchEvent(new Event('composer-focus')); }
  }
  toggle.onclick = () => go(route === 'drawer' ? 'chat' : 'drawer');
  toggle.setAttribute('aria-controls', 'chat-drawer'); toggle.setAttribute('aria-expanded', 'false'); drawer.id = 'chat-drawer';
  scrim.onclick = () => go('chat');
  document.addEventListener('keydown', e => {
    if (route === 'chat') return;
    if (e.key === 'Escape') { e.preventDefault(); go(route === 'drawer' ? 'chat' : parent); }
    if (e.key === 'Tab') {
      const host = route === 'drawer' ? drawer : route === 'settings' ? settingsPage : profile;
      const buttons = [...host.querySelectorAll('button,select,input,textarea,summary,a[href]')].filter(el => !el.disabled && el.getClientRects().length);
      const first = buttons[0], last = buttons.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
  });
  return { closeDrawer: () => go('chat'), profile: () => go('profile') };
}
