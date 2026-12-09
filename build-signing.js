'use strict';
const {execFileSync,spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const config=fs.existsSync(path.join(__dirname,'signing.json'))?require('./signing.json'):{};
function identity() {
  const wanted=process.env.GPT_CHAT_SIGNING_IDENTITY || config.identity;
  const available=execFileSync('/usr/bin/security',['find-identity','-v','-p','codesigning'],{encoding:'utf8'});
  if(!/^[A-Fa-f0-9]{40}$/.test(wanted)||!available.toLowerCase().includes(wanted.toLowerCase()))throw new Error('Постоянный сертификат GPT Chat недоступен. Разблокируйте связку ключей и запустите сборку вне песочницы. Ad-hoc подпись не используется, чтобы не сбрасывать разрешения macOS.');
  return wanted;
}
function describe(bundle){
  const result=spawnSync('/usr/bin/codesign',['-d','-r-','--verbose=4',bundle],{encoding:'utf8'});
  if(result.status!==0)throw new Error('Не удалось проверить подпись');
  const output=result.stdout+result.stderr;
  const requirement=output.match(/^designated => (.+)$/m)?.[1];
  const hash=output.match(/^CDHash=(.+)$/m)?.[1];
  const team=output.match(/^TeamIdentifier=(.+)$/m)?.[1];
  if(!requirement||requirement.includes('cdhash')||!team||team==='not set')throw new Error('Подпись не обеспечивает постоянную идентичность приложения');
  return {requirement,hash,team};
}
function sign(bundle,signer=identity()){
  execFileSync('/usr/bin/codesign',['--force','--deep','--sign',signer,'--timestamp=none','--preserve-metadata=entitlements',bundle],{stdio:'inherit'});
  execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle],{stdio:'inherit'});
  return describe(bundle);
}
module.exports={identity,describe,sign};
