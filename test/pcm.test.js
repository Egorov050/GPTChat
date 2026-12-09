const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
test('PCM worklet mixes both stereo channels and flushes its final partial frame', () => {
  let Processor;
  const sent = [];
  const context = { Float32Array, AudioWorkletProcessor: class { constructor() { this.port = { postMessage: value => sent.push(value) }; } }, registerProcessor: (_name, constructor) => { Processor = constructor; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pcm-worklet.js'), 'utf8'), context);
  const processor = new Processor();
  processor.process([[new Float32Array(1600), new Float32Array(1600).fill(1)]]);
  assert.equal(sent.length, 1);
  assert.ok(new Float32Array(sent[0]).every(sample => sample === 0.5));
  processor.process([[new Float32Array([0.25, 0.5])]]);
  processor.port.onmessage({ data: 'flush' });
  assert.deepEqual([...new Float32Array(sent[1])], [0.25, 0.5]); assert.equal(sent[2], 'flushed');
});
