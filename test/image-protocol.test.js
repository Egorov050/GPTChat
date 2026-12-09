const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {imageProtocol}=require('../image-protocol');
test('serves authorized images, caches small thumbnails and rechecks access before using cached data',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gpt-images-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const id='12345678-1234-1234-1234-123456789abc';await fs.writeFile(path.join(dir,id),'original-image');
  let allowed=true,decoded=0;
  const handler=imageProtocol({store:{filename:key=>path.join(dir,key)},findImage:key=>allowed&&key===id?{id,kind:'image',mime:'image/png'}:null,nativeImage:{createThumbnailFromPath:async()=>{decoded++;return{isEmpty:()=>false,toPNG:()=>Buffer.from('small-thumbnail')};}}});
  for(let i=0;i<2;i++)assert.equal(await(await handler({url:`gpt-image://image/${id}?size=thumb`})).text(),'small-thumbnail');
  assert.equal(decoded,1);
  const full=await handler({url:`gpt-image://image/${id}`});assert.equal(await full.text(),'original-image');assert.equal(full.headers.get('Content-Type'),'image/png');
  allowed=false;assert.equal((await handler({url:`gpt-image://image/${id}?size=thumb`})).status,404);
  assert.equal((await handler({url:'gpt-image://image/../../credentials.key'})).status,404);
});
