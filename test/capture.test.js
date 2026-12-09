const { test } = require('node:test');
const assert = require('node:assert/strict');
const capture = import('../capture.mjs');
function track(kind, readyState = 'live') { return { kind, readyState, stop() { this.readyState = 'ended'; } }; }
function stream(tracks) { return { tracks, getTracks() { return [...this.tracks]; }, getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio'); }, getVideoTracks() { return this.tracks.filter(t => t.kind === 'video'); }, removeTrack(t) { this.tracks = this.tracks.filter(x => x !== t); } }; }
test('system capture never opens the microphone and discards its required video track', async () => {
  const { openCapture } = await capture;
  const audio = track('audio'), video = track('video'), media = stream([audio, video]);
  let authorized;
  const actual = await openCapture('system', { authorize: async name => { authorized = name; }, mediaDevices: {
    getUserMedia() { assert.fail('System audio must not open microphone'); },
    async getDisplayMedia(options) { assert.equal(options.audio, true); assert.equal(options.systemAudio, 'include'); return media; }
  } });
  assert.equal(authorized, 'system-audio-arm'); assert.equal(actual, media);
  assert.equal(video.readyState, 'ended'); assert.equal(audio.readyState, 'live'); assert.equal(media.getVideoTracks().length, 0);
});
test('microphone capture uses the selected device without requesting system capture', async () => {
  const { openCapture } = await capture;
  let authorized;
  await openCapture('mic', { micDevice: 'device-2', authorize: async name => { authorized = name; }, mediaDevices: {
    getDisplayMedia() { assert.fail('Microphone must not open system capture'); },
    async getUserMedia(options) { assert.equal(options.video, false); assert.deepEqual(options.audio.deviceId, { exact: 'device-2' }); return stream([track('audio')]); }
  } });
  assert.equal(authorized, 'microphone-permission');
});
test('ended system audio track is reported as a permission failure and all tracks close', async () => {
  const { openCapture } = await capture;
  const video = track('video');
  await assert.rejects(openCapture('system', { authorize: async () => ({}), mediaDevices: { async getDisplayMedia() { return stream([track('audio', 'ended'), video]); } } }), /Разрешите GPT Chat/);
  assert.equal(video.readyState, 'ended');
});
