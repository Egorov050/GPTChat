const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { captureScreenshot, selectionRect } = require('../screenshots');
const { DraftTasks } = require('../draft-tasks');
const { AttachmentStore } = require('../attachments');
const os = require('node:os'), path = require('node:path');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9ZkAAAAASUVORK5CYII=', 'base64');
test('silent screenshot uses noninteractive rect capture and deletes temporary files after storing the image', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gpt-shot-test-')); t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new AttachmentStore(dir); let source;
  const image = await captureScreenshot({x:-120,y:20,width:200,height:100}, async filename => {
    source = filename; assert.equal((await fs.stat(filename)).mode & 0o777, 0o600);
    return store.addPNG(await fs.readFile(filename), path.basename(filename));
  }, async (binary, args) => {
    assert.equal(binary, '/usr/sbin/screencapture');
    assert.deepEqual(args.slice(0,-1), ['-x','-t','png','-R-120,20,200,100']);
    await fs.writeFile(args.at(-1), png);
  });
  assert.equal(image.kind, 'image'); assert.equal(image.mime, 'image/png');
  await assert.rejects(fs.stat(source), {code:'ENOENT'});
  assert.equal((await fs.stat(store.filename(image.id))).mode & 0o777, 0o600);
  assert.equal((await store.messages([{role:'user',text:'Что здесь?',attachments:[image]}]))[0].content[1].type, 'input_image');
  let failedPath;
  await assert.rejects(captureScreenshot({x:0,y:0,width:100,height:100}, async () => {throw new Error('attachment failed');}, async (_binary,args)=>{failedPath=args.at(-1);await fs.writeFile(failedPath,png);}), /attachment failed/);
  await assert.rejects(fs.stat(failedPath), {code:'ENOENT'});
});
test('region drag normalizes reverse motion, negative monitors, bounds and canceled clicks', () => {
  const bounds = {x:-1920,y:-100,width:3840,height:1180};
  assert.deepEqual(selectionRect({x:50,y:200},{x:-100,y:20},bounds),{x:-100,y:20,width:150,height:180});
  assert.equal(selectionRect({x:0,y:0},{x:1,y:1},bounds),null);
  assert.equal(selectionRect({x:NaN,y:0},{x:100,y:100},bounds),null);
  assert.deepEqual(selectionRect({x:-3000,y:-200},{x:3000,y:2000},bounds),bounds);
});
test('attachments prepare concurrently with voice, commit serially and sending waits for all attachments', async () => {
  const tasks = new DraftTasks(), events = []; let finishImage, finishFile;
  const image = tasks.add('chat', () => new Promise(resolve => {events.push('capture-start');finishImage=resolve;}), async () => {events.push('image-attached');});
  const file = tasks.add('chat', () => new Promise(resolve => {events.push('picker-start');finishFile=resolve;}), async () => {events.push('file-attached');});
  const sent = tasks.wait('chat').then(()=>events.push('send'));
  await Promise.resolve(); events.push('voice-pcm'); finishFile(); await Promise.resolve();
  assert.deepEqual(events,['capture-start','picker-start','voice-pcm']);
  finishImage(); await Promise.all([image,file,sent]);
  assert.deepEqual(events,['capture-start','picker-start','voice-pcm','image-attached','file-attached','send']);
  let fail; const bad=tasks.add('chat',()=>new Promise((_,reject)=>{fail=reject;}),()=>{});
  const wait=assert.rejects(tasks.wait('chat'),/capture failed/); await Promise.resolve(); fail(new Error('capture failed')); await assert.rejects(bad,/capture failed/); await wait;
  await tasks.add('chat',()=>null,()=>events.push('recovered')); assert.equal(tasks.tasks.size,0);
});
