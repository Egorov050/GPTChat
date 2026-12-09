export function setupShortcuts({ svg }) {
  const button=document.createElement('button');button.id='shortcuts';button.title='Команды и горячие клавиши';button.setAttribute('aria-label',button.title);button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','shortcuts-menu');button.setAttribute('aria-haspopup','dialog');
  button.innerHTML=svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 8.5a2.5 2.5 0 0 1 5 .5c0 2-2.5 2-2.5 4M12 17h.01"/>');
  const header=document.querySelector('main>header');header.append(button);
  const panel=document.createElement('section');panel.id='shortcuts-menu';panel.className='chat-menu';panel.hidden=true;panel.inert=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Команды и горячие клавиши');document.body.append(panel);
  const sections=[
    ['Горячие клавиши', [['Показать / скрыть приложение','⌘⇧Space'],['Новый чат','⌘N'],['Снимок экрана под указателем','⌘⌥1'],['Снимок области без рамки','⌘⌥2'],['Отправить сообщение','Enter'],['Новая строка','Shift Enter'],['Назад / закрыть / отменить выделение','Esc'],['Скрыть приложение','⌘H'],['Завершить приложение','⌘Q']]],
    ['Редактирование', [['Копировать / вставить','⌘C / ⌘V'],['Вырезать / выделить всё','⌘X / ⌘A'],['Отменить / повторить ввод','⌘Z / ⌘⇧Z']]]
  ];
  for(const [heading,rows] of sections){const label=document.createElement('h3');label.textContent=heading;panel.append(label);for(const [name,key] of rows){const row=document.createElement('div');row.className='shortcut-row';const text=document.createElement('span');text.textContent=name;const hint=document.createElement('kbd');hint.textContent=key;row.append(text,hint);panel.append(row);}}
  const note=document.createElement('p');note.textContent='Снимки и показ приложения работают из других приложений. Область: зажмите мышь, протяните и отпустите. При приватном курсоре Esc также отключает его.';panel.append(note);
  panel.tabIndex=-1;
  function hide(){panel.hidden=true;panel.inert=true;button.setAttribute('aria-expanded','false');}
  button.onclick=()=>{if(!panel.hidden){hide();return;}document.dispatchEvent(new Event('navigation-open'));panel.hidden=false;panel.inert=false;button.setAttribute('aria-expanded','true');const rect=button.getBoundingClientRect();panel.style.top=(rect.bottom+8)+'px';panel.style.right='10px';panel.style.maxHeight=Math.max(120,innerHeight-rect.bottom-20)+'px';panel.focus({preventScroll:true});};
  document.addEventListener('pointerdown',e=>{if(!panel.contains(e.target)&&!button.contains(e.target))hide();});
  document.addEventListener('keydown',e=>{if(!panel.hidden&&e.key==='Escape'){hide();document.dispatchEvent(new Event('composer-focus'));}});
  document.addEventListener('navigation-open',hide);window.addEventListener('resize',hide);
}
