export function setupTerminologySettings({command}){
  const element=document.createElement('div');element.className='terminology-settings';
  function toggle(id,text){const label=document.createElement('label');label.className='autosend';const input=document.createElement('input');input.type='checkbox';input.id=id;label.append(input,text);return {label,input};}
  const enabled=toggle('term-normalization','Исправлять произношения локально');
  const help=document.createElement('small');help.textContent='Python, ООП, NumPy и pandas входят в «Разработку». Работает во время диктовки без сети. Не меняет код, ссылки, числа и уже набранный текст. Неоднозначные слова исправляются только с контекстом.';
  const profiles=document.createElement('div');profiles.className='term-profiles';
  const controls=[];
  for(const [id,name] of [['development','Разработка'],['product','Продукт'],['analytics','Аналитика']]){const control=toggle('terms-'+id,name);control.id=id;profiles.append(control.label);controls.push(control);}
  const stats=document.createElement('small');stats.id='term-stats';
  const search=document.createElement('input');search.id='term-search';search.type='search';search.placeholder='Найти термин или произношение';search.setAttribute('aria-label',search.placeholder);
  const results=document.createElement('div');results.id='term-results';results.className='term-results';
  const personalTitle=document.createElement('p');personalTitle.textContent='Свои произношения';
  const personal=document.createElement('textarea');personal.id='personal-aliases';personal.rows=4;personal.spellcheck=false;personal.placeholder='биллинг кор => BillingCore\nнаш трекер => TeamTracker';personal.setAttribute('aria-label','Личные произношения, по одному соответствию на строку');
  const personalHelp=document.createElement('small');personalHelp.textContent='Одна пара «произношение => Написание» на строку, до 200 пар. Личный словарь имеет приоритет над встроенным.';
  const save=document.createElement('button');save.id='save-personal-aliases';save.textContent='Сохранить свои произношения';
  element.append(enabled.label,help,profiles,stats,search,results,personalTitle,personal,personalHelp,save);
  let revision='',generation=0,timer;
  async function refresh(){
    const current=++generation;
    try{
      const response=await window.chat.glossary(search.value);
      if(current!==generation)return;
      stats.textContent=`Терминов: ${response.total} · вариантов: ${response.aliases}${search.value?' · найдено: '+response.found:''}`;
      results.replaceChildren();
      for(const item of response.items){const row=document.createElement('div');row.className='term-result';const name=document.createElement('span');name.textContent=item.term;const aliases=document.createElement('small');aliases.textContent=item.aliases.join(' · ');aliases.title=aliases.textContent;if(item.personal)name.textContent+=' · свой';row.append(name,aliases);results.append(row);}
      if(!response.items.length)results.textContent='Совпадений нет. Можно добавить своё произношение ниже.';
    }catch{if(current===generation)stats.textContent='Не удалось прочитать словарь';}
  }
  enabled.input.onchange=()=>command('settings',{terminology:enabled.input.checked});
  for(const item of controls)item.input.onchange=()=>command('settings',{termProfiles:controls.filter(c=>c.input.checked).map(c=>c.id)});
  save.onclick=()=>command('settings',{personalAliases:personal.value});
  search.oninput=()=>{clearTimeout(timer);timer=setTimeout(refresh,100);};
  return {element,refresh,update(state){
    enabled.input.checked=state.settings.terminology!==false;enabled.input.disabled=state.voice;
    const active=state.settings.termProfiles||controls.map(c=>c.id);
    for(const item of controls){item.input.checked=active.includes(item.id);item.input.disabled=state.voice;}
    if(document.activeElement!==personal)personal.value=state.settings.personalAliases||'';
    personal.disabled=save.disabled=!!state.voice;
    const next=JSON.stringify([active,state.settings.personalAliases]);if(next!==revision){revision=next;refresh();}
  }};
}
