class PCMProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.samples = new Float32Array(1600); this.position = 0; this.port.onmessage = event => { if (event.data === 'flush') { if (this.position) this.port.postMessage(this.samples.slice(0, this.position).buffer); this.position = 0; this.port.postMessage('flushed'); } }; }
  process(inputs) {
    const channels = inputs[0];
    if (channels?.length) for (let frame = 0; frame < channels[0].length; frame++) {
      let sample = 0;
      for (const channel of channels) sample += channel[frame];
      sample /= channels.length;
      this.samples[this.position++] = sample;
      if (this.position === this.samples.length) { this.port.postMessage(this.samples.slice().buffer); this.position = 0; }
    }
    return true;
  }
}
registerProcessor('pcm-processor', PCMProcessor);
