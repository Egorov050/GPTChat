const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeTranscript,searchTerms,selectHints}=require('../terminology');
const data=require('../lexicon/python.json');
const normalize=(text,options={})=>normalizeTranscript(text,{context:'Разбираем Python, NumPy и pandas.',...options}).text;

test('Python 3.14 builtins, call mechanics, OOP and course APIs are covered',()=>{
  const names=new Set(data.terms.map(t=>t.term));
  const builtins='abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip __import__'.split(' ');
  const course='args kwargs *args **kwargs *values **options LEGB global nonlocal return __doc__ __name__ __wrapped__ functools.wraps functools.partial __closure__ __code__ __defaults__ iter next StopIteration yield send throw close open encoding read readline write tell seek with __iter__ __next__ __enter__ __exit__ np.ndarray dtype shape ndim size axis broadcasting view copy np.mean np.shares_memory Series DataFrame loc iloc sort_values isna fillna groupby agg count nunique pivot_table merge how re.search re.fullmatch re.findall re.sub group groups re.IGNORECASE re.MULTILINE re.DOTALL str.contains str.extract str.replace datetime timedelta strptime strftime UTC timestamp self cls __new__ __init__ property getter setter __get__ __set__ __eq__ __ne__ __lt__ __le__ __gt__ __ge__ super __slots__ MRO raise try except dataclass BaseModel field_validator model_validator type int float str bool None list tuple set dict deepcopy'.split(' ');
  for(const term of builtins.concat(course,['yield from','Unix timestamp','bar chart','histogram','line plot','scatter plot','правило LEGB','стек вызовов','кадр вызова','базовый случай рекурсии','замыкание','декоратор с параметрами','поверхностная копия','порядок поиска методов','протокол контекстного менеджера','аннотация типов']))assert.ok(names.has(term),term);
});
test('qualified public built-in members have explicit pronunciations',()=>{
  const names=new Set(data.terms.map(t=>t.term));
  for(const [owner,members] of Object.entries(require('../lexicon/python-members.json').types))for(const method of members)assert.ok(names.has(owner+'.'+method),owner+'.'+method);
  assert.equal(names.has('int.from_number'),false);
  assert.equal(normalize('В Python лист копи, дикт гет, стр сплит и сет юнион.'),'В Python list.copy, dict.get, str.split и set.union.');
});
test('every unambiguous spoken variant maps to its intended Python entry',()=>{
  const index=new Map();
  for(const file of ['development','python','product','analytics'])for(const row of require('../lexicon/'+file+'.json').terms)for(const alias of [row.term,...row.aliases]){
    const key=alias.toLowerCase().replace(/ё/g,'е');if(!index.has(key))index.set(key,new Set());index.get(key).add(row.term);
  }
  for(const row of data.terms)for(const alias of row.aliases){
    if(index.get(alias.toLowerCase().replace(/ё/g,'е')).size>1)continue;
    assert.equal(normalize(alias),row.term,alias);
  }
});
test('dictated scenarios cover functions, generators, data APIs, regex and OOP',()=>{
  const scenarios=[
    ['Функция принимает аргс и кваргс, используй фанктулз врапс.','Функция принимает args и kwargs, используй functools.wraps.'],
    ['Функция принимает звездочка аргс и две звездочки кваргс.','Функция принимает *args и **kwargs.'],
    ['Замыкание использует нонлокал, а правило легб задаёт поиск имён.','Замыкание использует nonlocal, а правило LEGB задаёт поиск имён.'],
    ['Генератор использует йилд фром, сенд, сроу и клоуз.','Генератор использует yield from, send, throw и close.'],
    ['В Python метод дандер инит вызывает супер, проперти использует геттер и сеттер.','В Python метод __init__ вызывает super, property использует getter и setter.'],
    ['В NumPy эн пи мийн вычисляет среднее по аксис, проверь эн пи шерс мемори.','В NumPy np.mean вычисляет среднее по axis, проверь np.shares_memory.'],
    ['В пандас используй лок и айлок, сорт вэльюс, груп бай и пивот тейбл.','В pandas используй loc и iloc, sort_values, groupby и pivot_table.'],
    ['Регулярное выражение рэ фул мэтч, бэкслеш ди и рэ игнор кейс.','Регулярное выражение re.fullmatch, \\d и re.IGNORECASE.'],
    ['Функция дейттайм стрптайм разбирает юникс таймстэмп.','Функция datetime.strptime разбирает Unix timestamp.'],
    ['Класс бейсмодел и филд валидатор, мета класс и эм ар оу.','Класс BaseModel и field_validator, метакласс и MRO.']
  ];
  for(const [spoken,expected] of scenarios){const result=normalize(spoken);assert.equal(result,expected);assert.equal(normalize(result),result);}
});
test('context selects Python next/view but preserves genuinely ambiguous min/mean',()=>{
  assert.equal(normalize('В Python вызови некст, потом вью массива.'),'В Python вызови next, потом view массива.');
  assert.equal(normalize('Эн пи мин'),'Эн пи мин');
  assert.equal(normalize('np.min и np.mean'),'np.min и np.mean');
  assert.equal(normalize('Метод бутстрап и Bootstrap.'),'Метод бутстрап и Bootstrap.');
});
test('ordinary Russian and English remain unchanged without Python context',()=>{
  for(const text of ['Купи лист бумаги и сет для тенниса.','У нас выручка пять мин и максимальный класс обслуживания.','No warning, just an exception to the rule.','We read and write, then get some rest.','Три мин до встречи.'])assert.equal(normalizeTranscript(text).text,text);
  assert.equal(normalize('Купи лист бумаги и сет для тенниса, осталось пять мин.'),'Купи лист бумаги и сет для тенниса, осталось пять мин.');
  assert.equal(normalize('Рекурсия, инкапсуляция и наследование.'),'Рекурсия, инкапсуляция и наследование.');
  assert.equal(normalize('`дандер инит` https://host.dev/args /tmp/kwargs/data.py x_args 5.25 100%'),'`дандер инит` https://host.dev/args /tmp/kwargs/data.py x_args 5.25 100%');
});
test('Python scope follows development profile and cloud hints stay bounded',()=>{
  assert.equal(normalize('дандер инит',{profiles:['product']}),'дандер инит');
  assert.ok(searchTerms('дандер инит').items.some(t=>t.term==='__init__'));
  assert.equal(searchTerms('дандер инит',{profiles:['product']}).found,0);
  assert.ok(selectHints(data.terms.map(t=>t.term).join(' ')).length<=32);
});
