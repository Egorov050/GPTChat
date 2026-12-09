const { test } = require('node:test');
const assert = require('node:assert/strict');
async function setup() {
  const { LiveReveal } = await import('../live-reveal.mjs');
  let time = 0, frameID = 0; const frames = new Map(), paints = [];
  const reveal = new LiveReveal({ paint: (text, done) => paints.push({ text, done }), now: () => time,
    requestFrame: fn => { frames.set(++frameID, fn); return frameID; }, cancelFrame: id => frames.delete(id) });
  return { reveal, paints, frames, step(ms = 16) { time += ms; const work = [...frames.values()]; frames.clear(); work.forEach(fn => fn(time)); } };
}
test('shows the first character immediately and does not dump a completed network chunk at once', async () => {
  const s = await setup(); s.reveal.update('Привет, мир!', false);
  assert.equal(s.paints[0].text, 'П');
  s.reveal.update('Привет, мир!', true);
  assert.equal(s.paints.at(-1).text, 'П'); assert.equal(s.paints.at(-1).done, false);
  s.step(); assert.ok(s.paints.at(-1).text.length > 1 && s.paints.at(-1).text.length < 12);
  for (let i = 0; i < 6; i++) s.step();
  assert.deepEqual(s.paints.at(-1), { text: 'Привет, мир!', done: true }); assert.equal(s.frames.size, 0);
});
test('preserves emoji graphemes and drains successive deltas without losing or repeating text', async () => {
  const s = await setup(); const prefix = '👩‍💻';
  s.reveal.update(prefix + ' hello'); assert.equal(s.paints[0].text, prefix);
  s.step(); s.reveal.update(prefix + ' hello мир!', true);
  for (let i = 0; i < 7; i++) s.step();
  assert.equal(s.paints.at(-1).text, prefix + ' hello мир!'); assert.equal(s.paints.at(-1).done, true);
  const cancelled = await setup(); cancelled.reveal.update('Still streaming'); cancelled.reveal.stop();
  assert.equal(cancelled.frames.size, 0);
});
