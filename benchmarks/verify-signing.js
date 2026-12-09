'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {describe,sign}=require('../build-signing');
const bundle=path.resolve('dist/GPT Chat-darwin-arm64/GPT Chat.app');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'gpt-signing-check-'));
try{
  const original=describe(bundle),copy=path.join(folder,'GPT Chat.app');
  execFileSync('/usr/bin/ditto',[bundle,copy]);
  fs.writeFileSync(path.join(copy,'Contents/Resources/signing-update-test.txt'),'Changed application resources: next update');
  const updated=sign(copy);
  assert.notEqual(original.hash,updated.hash);
  assert.equal(original.requirement,updated.requirement);
  assert.equal(original.team,updated.team);
  execFileSync('/usr/bin/codesign',['--verify','--deep','--strict','-R','='+original.requirement,copy]);
  console.log('SIGNING_UPDATE_PASS: changed app hash, unchanged certificate requirement and team; updated copy satisfies original identity');
}finally{fs.rmSync(folder,{recursive:true,force:true});}
