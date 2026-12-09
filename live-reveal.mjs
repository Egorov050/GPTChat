const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export class LiveReveal {
  constructor({ paint, initial = '', requestFrame = callback => requestAnimationFrame(callback), cancelFrame = id => cancelAnimationFrame(id), now = () => performance.now() }) {
    this.paint = paint; this.requestFrame = requestFrame; this.cancelFrame = cancelFrame; this.now = now;
    this.source = initial; this.shown = initial; this.queue = []; this.done = false; this.frame = null; this.deadline = 0; this.last = now();
  }
  update(source, done = false) {
    this.done = done;
    if (source !== this.source) {
      if (!source.startsWith(this.shown)) this.shown = '';
      this.source = source; this.queue = [...segmenter.segment(source.slice(this.shown.length))].map(s => s.segment);
      this.deadline = this.now() + 90;
    }
    if (!this.shown && this.queue.length) { this.shown += this.queue.shift(); this.paint(this.shown, false); this.last = this.now(); }
    if (!this.queue.length) { this.stop(); this.paint(this.shown, this.done); return; }
    if (this.frame === null) this.frame = this.requestFrame(time => this.tick(time));
  }
  tick(time) {
    this.frame = null;
    const elapsed = Math.max(1, time - this.last); this.last = time;
    const remainingTime = Math.max(1, this.deadline - time);
    const count = Math.min(this.queue.length, Math.max(1, Math.ceil(this.queue.length * elapsed / remainingTime)));
    this.shown += this.queue.splice(0, count).join('');
    this.paint(this.shown, this.done && !this.queue.length);
    if (this.queue.length) this.frame = this.requestFrame(next => this.tick(next));
  }
  stop() { if (this.frame !== null) this.cancelFrame(this.frame); this.frame = null; }
}
