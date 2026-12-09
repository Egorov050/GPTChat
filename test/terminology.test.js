const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeTranscript,parseAliases,searchTerms,selectHints,dictationInstruction}=require('../terminology');
const normalize=(text,options)=>normalizeTranscript(text,options).text;

test('mixed Russian technical dictation gets canonical spellings without translation',()=>{
  assert.equal(normalize('Добавь эндпоинт в фастапи, подключи постгрес и сохрани данные в редисе.'),'Добавь эндпоинт в FastAPI, подключи PostgreSQL и сохрани данные в Redis.');
  assert.equal(normalize('Сравни ретеншн и эл тиви, затем построй когорты в амплитуде.'),'Сравни retention и LTV, затем построй когорты в Amplitude.');
  assert.equal(normalize('Обнови роадмап и бэклог, проверь эм ви пи и продакт маркет фит.'),'Обнови roadmap и backlog, проверь MVP и product-market fit.');
  assert.equal(normalize('Отток, удержание, гипотеза, воронка и выручка.'),'Отток, удержание, гипотеза, воронка и выручка.');
});
test('ordinary language and ambiguous names remain intact',()=>{
  for(const text of ['Я купил редис для салата, а питон живёт в террариуме.','Go home and react to the news.','We express concern about spring weather and train rails.','Выросли net revenue и net profit.','питончик и суперфастапишка'])assert.equal(normalize(text),text);
  assert.equal(normalize('Сделай сервис на дотнет и c sharp.'),'Сделай сервис на .NET и C#.');
});
test('profiles, disabled normalization and literal personal overrides',()=>{
  assert.equal(normalize('фастапи и роадмап',{profiles:['development']}),'FastAPI и роадмап');
  assert.equal(normalize('фастапи',{enabled:false}),'фастапи');
  assert.equal(normalize('фастапи',{profiles:[]}),'фастапи');
  assert.equal(normalize('фастапи, биллинг кор',{custom:'фастапи => TeamAPI\nбиллинг кор => BillingCore'}),'TeamAPI, BillingCore');
  assert.equal(normalize('a.*b aZZb',{profiles:[],custom:'a.*b => Literal'}),'Literal aZZb');
  assert.equal(normalize('биллинг\nкор',{custom:'биллинг кор => BillingCore'}),'биллинг\nкор');
  assert.equal(normalize('биллинг-кор',{custom:'биллинг кор => BillingCore'}),'BillingCore');
});
test('protects code, identifiers, links, email, paths and numeric constraints',()=>{
  const text='`фастапи` ```sql\nпостгрес\n``` https://host.dev/фастапи www.redis.io/a user@redis.io /tmp/фастапи/file.py C:\\Users\\фастапи redis_cache 5.25 100% -42';
  assert.equal(normalize(text),text);
  const result=normalize('Настрой фастапи: 5.25 секунд, 100% и -42.');
  assert.equal(result,'Настрой FastAPI: 5.25 секунд, 100% и -42.');
});
test('normalization is idempotent for mixed product/development dictation',()=>{
  const result=normalize('На питоне с фастапи посчитай арпу и ретеншн, обнови роадмап.');
  assert.equal(normalize(result),result);
});
test('Bootstrap framework and statistical bootstrap do not silently choose a conflicting spelling',()=>{
  assert.equal(normalize('Метод бутстрап и библиотека Bootstrap.'),'Метод бутстрап и библиотека Bootstrap.');
});
test('personal dictionary validates limits and conflicting entries',()=>{
  assert.equal(parseAliases('# note\nнаш тул => TeamTool\nнаш тул => TeamTool').length,1);
  for(const source of ['нет стрелки','a => Short','abc => A\nabc => B','abc => x => y','abc => bad\u0000','a'.repeat(24001),Array.from({length:201},(_,i)=>`alias${i} => Term${i}`).join('\n')])assert.throws(()=>parseAliases(source));
});
test('search covers three profiles; hints are bounded and do not include chat context',()=>{
  const all=searchTerms();assert.ok(all.total>=470);assert.ok(all.aliases>1900);assert.equal(all.items.length,40);
  assert.ok(searchTerms('фастапи').items.some(row=>row.term==='FastAPI'));
  assert.equal(searchTerms('фастапи',{profiles:['product']}).found,0);
  const hints=selectHints('фастапи',{custom:'наш тул => TeamTool',context:'private-secret',vocabulary:Array.from({length:100},(_,i)=>'Term'+i).join(' ')});
  assert.equal(hints.length,32);assert.deepEqual(hints.slice(0,2),['FastAPI','TeamTool']);assert.ok(!hints.includes('private-secret'));
  assert.ok(dictationInstruction(hints).includes('spelling references only'));
  assert.equal(dictationInstruction([]),null);
});
