const test=require('node:test');
const assert=require('node:assert/strict');
const {runtimeDirectory}=require('../runtime-path');
test('portable runtime follows the receiving Mac, never the build machine',()=>{
  const options={sourceDirectory:'/Applications/GPT Chat.app/Contents/Resources/app',appData:'/Users/another/Library/Application Support'};
  assert.equal(runtimeDirectory({portable:true,release:'v1.0.0'},options),'/Users/another/Library/Application Support/GPT Chat/runtime/v1.0.0');
  for(const release of ['../outside','v1/../../escape','',null])assert.throws(()=>runtimeDirectory({portable:true,release},options));
  assert.equal(runtimeDirectory({directory:'/project'},options),'/project');
});
