'use strict';
const SPEECH_BACKENDS = [
  { id: 'tinyasr', name: 'TinyASR · RU / EN / UK', folder: 'tinyasr-en-ru-uk', marker: '.tinyasr-installed', pid: '.tinyasr-download.pid', downloader: 'download_tinyasr.py', files: ['en-ru-uk.tzf.gz','silero_vad.onnx.gz'], bytes: 35337796 },
  { id: 'qwen', name: 'Qwen3-ASR 0.6B · быстрый', folder: 'qwen3-asr-0.6b', marker: '.asr-installed', pid: '.model-download.pid', downloader: 'download_model.py', bytes: 840086832 },
  { id: 'qwen17', name: 'Qwen3-ASR 1.7B · качество', folder: 'qwen3-asr-1.7b', marker: '.qwen17-installed', pid: '.qwen17-download.pid', downloader: 'download_qwen17.py', bytes: 2169903389 },
  { id: 'gigaam', name: 'GigaAM-v4 RNN-T · RU / EN', folder: 'gigaam-v4-rnnt', marker: '.gigaam-installed', pid: '.gigaam-download.pid', downloader: 'download_gigaam.py', bytes: 476350579 },
];
module.exports = { SPEECH_BACKENDS };
