"""Replay synthetic WAV fixtures at microphone speed without microphone access."""
import base64
import argparse
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
import time
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--chunk-sec', type=float, default=0.5)
parser.add_argument('--backend', choices=['qwen', 'qwen17', 'gigaam', 'tinyasr'], default='qwen')
parser.add_argument('--no-vocabulary', action='store_true')
parser.add_argument('--tiny-beam',type=int,choices=[1,4],default=1)
parser.add_argument('--tiny-languages',default='en,ru')
parser.add_argument('fixtures', nargs='*')
args = parser.parse_args()
worker = subprocess.Popen([sys.executable, "-u", str(ROOT / "voice_worker.py"), '--backend', args.backend, '--chunk-sec', str(args.chunk_sec), '--tiny-beam',str(args.tiny_beam), '--tiny-languages',args.tiny_languages],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                          env={**os.environ, "HF_HUB_OFFLINE": "1"})
events = queue.Queue()


def reader():
    for line in worker.stdout:
        try:
            event = json.loads(line)
            event['_received_at'] = time.perf_counter()
            events.put(event)
        except ValueError:
            pass


threading.Thread(target=reader, daemon=True).start()


def send(message):
    worker.stdin.write(json.dumps(message) + "\n")
    worker.stdin.flush()


results = []
try:
    ready = events.get(timeout=180)
    if ready["type"] != "ready":
        raise RuntimeError(ready)
    print(json.dumps(ready), flush=True)
    for name in args.fixtures or ["russian", "english", "mixed"]:
        if name == 'silence':
            audio = np.zeros(32000, dtype='float32')
        else:
            with wave.open(str(ROOT / "benchmarks" / (name + ".wav")), "rb") as wav:
                audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype("float32") / 32768
        if len(audio) < 8000:
            raise RuntimeError('Empty or too short benchmark fixture: ' + name)
        send({"type": "start", "context": "" if args.no_vocabulary else "Python NumPy pandas PostgreSQL Redis Docker Kubernetes FastAPI React TypeScript JavaScript WebSocket API GitHub"})
        started = time.perf_counter()
        for offset in range(0, len(audio), 1600):
            send({"type": "audio", "pcm": base64.b64encode(audio[offset:offset+1600].tobytes()).decode()})
            time.sleep(max(0, started + min(offset+1600, len(audio))/16000 - time.perf_counter()))
        stopped = time.perf_counter()
        send({"type": "finish"})
        partials = 0
        first_partial = None
        while True:
            event = events.get(timeout=120)
            if event["type"] == "error":
                raise RuntimeError(event)
            if event["type"] == "partial":
                partials += 1
                if first_partial is None:
                    first_partial = event['_received_at'] - started
            if event["type"] == "final":
                if name == 'silence':
                    assert not event['text'] and not partials, 'Silence produced a transcript'
                result = {"fixture": name, "synthetic": True, "audio_seconds": round(len(audio)/16000, 2),
                          "stop_to_text_seconds": round(time.perf_counter()-stopped, 3),
                          "first_partial_seconds": round(first_partial, 3) if first_partial is not None else None,
                          "chunk_seconds": 0.32 if args.backend == 'gigaam' else args.chunk_sec,
                          "partials": partials, "text": event["text"]}
                if args.backend=='tinyasr':result.update(beam=args.tiny_beam,languages=args.tiny_languages)
                results.append(result)
                print(json.dumps(result, ensure_ascii=False), flush=True)
                break
    output = f"results-{args.backend}-no-vocabulary.json" if args.no_vocabulary else f"results-{args.backend}.json" if args.backend != 'qwen' else f"results-{args.chunk_sec}.json"
    (ROOT / "benchmarks" / output).write_text(json.dumps(results, ensure_ascii=False, indent=2))
    if args.chunk_sec == 0.5 and args.backend == 'qwen' and not args.no_vocabulary:
        (ROOT / "benchmarks" / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2))
finally:
    worker.terminate()
    worker.wait(timeout=10)
