const{test}=require('node:test');const assert=require('node:assert/strict');
const{checkScreenPermission}=require('../screen-permission');
test('denied screen access is handled inline instead of repeatedly invoking macOS prompts',()=>{
  for(const status of ['denied','restricted'])assert.throws(()=>checkScreenPermission(status),/перезапустите/);
  for(const status of ['granted','not-determined','unknown'])assert.doesNotThrow(()=>checkScreenPermission(status));
});
