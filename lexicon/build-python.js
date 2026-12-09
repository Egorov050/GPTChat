'use strict';
// Reproducible, curated pronunciation data; never sent wholesale to ASR or GPT.
const fs=require('node:fs');
const path=require('node:path');
const rows=fs.readFileSync(path.join(__dirname,'python.tsv'),'utf8').split(/\r?\n/);
const merged=new Map();
for(const [index,line] of rows.entries()){
  if(!line||line.startsWith('#'))continue;
  const parts=line.split('|');
  if(parts.length!==3||!parts[0]||!parts[1])throw new Error('Invalid Python lexicon line '+(index+1));
  const [category,term,spoken]=parts;
  const aliases=new Set(spoken.split(';').filter(Boolean));
  for(const alias of [...aliases]){
    if(alias.includes(' '))aliases.add(alias.replaceAll(' ','-'));
    if(alias.startsWith('дандер ')){
      aliases.add(alias.replace('дандер ','дабл андерскор '));
      aliases.add(alias.replace('дандер ','дундер '));
      aliases.add(alias.replace('дандер ','дандэр '));
      aliases.add(alias.replace('дандер ','двойное подчёркивание '));
      aliases.add(alias.replace('дандер ','два подчёркивания '));
      aliases.add(alias.replace('дандер ','два андерскора '));
      aliases.add(alias.replace('дандер ','двойное подчёркивание ')+' двойное подчёркивание');
    }
  }
  const anchor=category==='dunder'||category==='exceptions'&&!['Warning','Exception'].includes(term)||/^(?:functools|itertools|collections|contextlib|typing|asyncio|dataclass|BaseModel|field_validator|model_validator|model_dump|model_validate|ConfigDict)/.test(term)||/^(?:np\.|pd\.|re\.|plt\.|str\.)/.test(term)||['ndarray','dtype','ndim','DataFrame','matplotlib','seaborn','LEGB','правило LEGB','MRO','ООП'].includes(term);
  const item={term,aliases:[...aliases],ambiguous:[],requiresPython:!anchor,pythonTerm:true,pythonAnchor:anchor,categories:[category]};
  if(merged.has(term)){
    const old=merged.get(term);old.aliases=[...new Set([...old.aliases,...item.aliases])];old.categories=[...new Set([...old.categories,category])];
  }else merged.set(term,item);
}
for(const [owner,members] of Object.entries(require('./python-members.json').types))for(const member of members){
  const type=merged.get(owner),method=merged.get(member);
  if(!type||!method)throw new Error('Missing pronunciation for '+owner+'.'+member);
  const aliases=[];
  for(const a of [owner,...type.aliases.slice(0,2)])for(const b of [member,...method.aliases.slice(0,2)])aliases.push(a+' '+b);
  merged.set(owner+'.'+member,{term:owner+'.'+member,aliases:[...new Set(aliases)],ambiguous:[],requiresPython:true,pythonTerm:true,pythonAnchor:false,categories:['builtin-members']});
}
const data={profile:'development',scope:'Python core, selected standard library APIs, NumPy, pandas, plotting, Pydantic and course theory. Curated coverage, not every third-party API or pronunciation.',sources:['https://docs.python.org/3.14/library/functions.html','https://docs.python.org/3.14/library/stdtypes.html','https://docs.python.org/3.14/library/exceptions.html','https://docs.python.org/3.14/reference/datamodel.html','https://docs.python.org/3.14/glossary.html','https://docs.python.org/3.14/library/functools.html','https://docs.python.org/3.14/library/itertools.html','https://numpy.org/doc/stable/reference/arrays.ndarray.html','https://pandas.pydata.org/docs/reference/frame.html','https://docs.pydantic.dev/latest/','https://matplotlib.org/stable/api/pyplot_summary.html'],terms:[...merged.values()]};
fs.writeFileSync(path.join(__dirname,'python.json'),JSON.stringify(data,null,2)+'\n');
console.log('Python entries:',data.terms.length,'spoken variants:',data.terms.reduce((n,t)=>n+t.aliases.length,0));
