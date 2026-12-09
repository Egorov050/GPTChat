'use strict';
// Run only with GPT Chat closed: OAuth refresh tokens are rotated and persisted.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Auth}=require('../auth');const {LocalVault}=require('../vault');
const {ChatService}=require('../chat');const {httpFetch}=require('../transport');
const {correctTranscript,chooseCorrectionModel}=require('../dictation-correction');
async function main(){
  const directory=path.join(os.homedir(),'Library/Application Support/GPT Chat');
  const auth=new Auth({directory,filename:'accounts-local.enc',secureStorage:new LocalVault(directory),fetch:httpFetch});
  const service=new ChatService(auth,httpFetch),stored=JSON.parse(fs.readFileSync(path.join(directory,'chats.json')));
  await auth.access();const models=await service.models();
  console.log(JSON.stringify({selection:chooseCorrectionModel(models,stored.settings.model),models:models.map(m=>({id:m.id,efforts:m.efforts}))}));
  const wanted=(process.env.GPT_CORRECTION_TEST_FIXTURES||'english,mixed-natural').split(',');
  const fixtures=JSON.parse(fs.readFileSync(path.join(__dirname,'results-tinyasr.json'))).filter(f=>wanted.includes(f.fixture));
  const results=[];
  for(const fixture of fixtures){
    const started=performance.now();
    let candidate;
    const measured={stream:async options=>{candidate=await service.stream(options);return candidate;}};
    const result=await correctTranscript({service:measured,text:fixture.text,vocabulary:stored.settings.vocabulary,models,model:process.env.GPT_CORRECTION_TEST_MODEL||stored.settings.model,timeoutMs:Number(process.env.GPT_CORRECTION_TEST_TIMEOUT)||4500});
    const row={fixture:fixture.fixture,synthetic:true,milliseconds:Math.round(performance.now()-started),input:fixture.text,candidate,...result};
    results.push(row);console.log(JSON.stringify(row));
  }
  fs.writeFileSync(path.join(__dirname,'correction-latency-results.json'),JSON.stringify(results,null,2));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>process.exit(process.exitCode||0));
