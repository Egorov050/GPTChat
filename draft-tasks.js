'use strict';
class DraftTasks {
  constructor() { this.tasks = new Map(); this.failures = new Map(); }
  add(key, prepare, commit) {
    // Prepare immediately, commit in order: capture/file IO stays independent
    // of microphone PCM while attachment limits remain consistent.
    const prepared = Promise.resolve().then(prepare); prepared.catch(() => {});
    this.failures.delete(key);
    const previous = this.tasks.get(key) || Promise.resolve();
    const task = previous.catch(() => {}).then(() => prepared).then(commit);
    this.tasks.set(key, task);
    const cleanup = () => { if (this.tasks.get(key) === task) this.tasks.delete(key); };
    task.then(cleanup, error => { this.failures.set(key, error); cleanup(); }); return task;
  }
  async wait(key) {
    try { while (this.tasks.has(key)) await this.tasks.get(key); }
    catch (error) { this.failures.delete(key); throw error; }
    const failure = this.failures.get(key); this.failures.delete(key); if (failure) throw failure;
  }
}
module.exports = { DraftTasks };
