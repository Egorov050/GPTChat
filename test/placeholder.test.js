const{test}=require('node:test');const assert=require('node:assert/strict');
test('placeholder types and erases all hints without changing the draft, pauses for audio and reduced motion',async()=>{
  const{animatePlaceholder}=await import('../animated-placeholder.mjs');
  const input={value:'',placeholder:''};let queued,paused=false,reduced=false;
  const hint=animatePlaceholder(input,{paused:()=>paused,reduced:()=>reduced,schedule:fn=>{queued=fn;return 1;},cancel:()=>{queued=undefined;}});
  const seen=new Set();for(let i=0;i<180;i++){const tick=queued;queued=undefined;tick?.();seen.add(input.placeholder);}
  for(const phrase of ['Спросите ChatGPT','Прикрепить снимок: ⌘⌥1','Выделить область: ⌘⌥2',''])assert.ok(seen.has(phrase));
  input.value='Мой черновик';hint.refresh();assert.equal(queued,undefined);assert.equal(input.value,'Мой черновик');
  input.value='';paused=true;hint.refresh();assert.equal(queued,undefined);
  paused=false;hint.refresh();assert.equal(typeof queued,'function');
  reduced=true;hint.refresh();assert.equal(queued,undefined);assert.equal(input.placeholder,'Спросите ChatGPT');
  hint.stop();
});
