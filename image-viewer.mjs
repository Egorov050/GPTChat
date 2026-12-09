export function setupImages() {
  const viewer=document.createElement('section'); viewer.id='image-viewer'; viewer.hidden=true; viewer.inert=true; viewer.setAttribute('role','dialog'); viewer.setAttribute('aria-modal','true'); viewer.setAttribute('aria-labelledby','image-title');
  const toolbar=document.createElement('div'); toolbar.className='image-toolbar';
  const title=document.createElement('span'); title.id='image-title';
  const zoom=document.createElement('button'); zoom.id='image-zoom'; zoom.textContent='1:1'; zoom.title='Показать в исходном размере';
  const close=document.createElement('button'); close.id='image-close'; close.textContent='×'; close.setAttribute('aria-label','Закрыть изображение');
  const canvas=document.createElement('div'); canvas.className='image-canvas';
  const image=document.createElement('img'); image.decoding='async';
  const error=document.createElement('p'); error.className='image-error'; error.hidden=true; error.textContent='Изображение не найдено в локальном хранилище.';
  toolbar.append(title,zoom,close); canvas.append(image,error); viewer.append(toolbar,canvas); document.body.append(viewer);
  let returnFocus, previousInert=false, identity;
  const source=(file,thumb=false)=>`gpt-image://image/${encodeURIComponent(file.id)}${thumb?'?size=thumb':''}`;
  function hide() { if(viewer.hidden)return; viewer.hidden=true;viewer.inert=true;document.querySelector('main').inert=previousInert;document.dispatchEvent(new Event('composer-focus')); }
  function open(file) {
    returnFocus=document.activeElement;previousInert=document.querySelector('main').inert;
    document.dispatchEvent(new Event('navigation-open'));
    title.textContent=file.name;image.alt=file.name;error.hidden=true;image.hidden=false;
    viewer.classList.remove('original-size');zoom.textContent='1:1';zoom.setAttribute('aria-pressed','false');
    image.src=source(file);viewer.hidden=false;viewer.inert=false;document.querySelector('main').inert=true;close.focus();
  }
  image.onerror=()=>{image.hidden=true;error.hidden=false;};
  close.onclick=hide;canvas.onclick=e=>{if(e.target===canvas)hide();};
  zoom.onclick=()=>{const original=viewer.classList.toggle('original-size');zoom.textContent=original?'Вписать':'1:1';zoom.setAttribute('aria-pressed',String(original));};
  document.addEventListener('keydown',e=>{
    if(viewer.hidden)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();hide();}
    if(e.key==='Tab'){e.preventDefault();(document.activeElement===close?zoom:close).focus();}
  },true);
  return {
    thumbnail(file) {
      const button=document.createElement('button');button.className='photo-thumb';button.type='button';button.title='Открыть '+file.name;button.setAttribute('aria-label',button.title);
      const picture=document.createElement('img');picture.alt=file.name;picture.loading='lazy';picture.decoding='async';picture.src=source(file,true);
      picture.onerror=()=>{picture.hidden=true;button.classList.add('unavailable');};
      button.append(picture);button.onclick=()=>open(file);return button;
    },
    updateIdentity(value){if(identity!==value){hide();identity=value;}},
    close:hide
  };
}
