"""GigaAM-v4 RNN-T backend for the app's existing local PCM protocol."""
import base64
import contextlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent

def run(args):
    import numpy as np
    from gigaam_mlx import load_model
    from voice_worker import emit
    started = time.perf_counter()
    with contextlib.redirect_stdout(sys.stderr):
        model, tokenizer = load_model('rnnt', repo_id=str(ROOT / 'models' / 'gigaam-v4-rnnt'), dtype='float16')
        warm = model.create_stream(tokenizer, future_context_ms=320)
        warm.transcribe_partial(np.zeros(16000, dtype=np.float32)); warm.flush()
    emit('ready', backend='gigaam', warmup_seconds=round(time.perf_counter() - started, 3))
    if args.warm_only: return
    if args.benchmark:
        import wave
        with wave.open(args.benchmark, 'rb') as wav:
            if wav.getframerate() != 16000 or wav.getnchannels() != 1: raise ValueError('Expected mono 16 kHz WAV')
            audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').astype(np.float32) / 32768
        stream = model.create_stream(tokenizer, future_context_ms=320); text = ''; started = time.perf_counter()
        for offset in range(0, len(audio), 1600): text += stream.transcribe_partial(audio[offset:offset + 1600])
        text += stream.flush(); emit('benchmark', text=text, seconds=round(time.perf_counter() - started, 3)); return
    stream = None; session_id = ''; text = ''; voiced = 0
    for line in sys.stdin:
        try:
            message = json.loads(line); kind = message.get('type')
            if kind == 'start':
                session_id = message.get('id', ''); text = ''; voiced = 0
                stream = model.create_stream(tokenizer, future_context_ms=320)
            elif kind == 'cancel': stream = None; session_id = ''
            elif kind == 'audio' and stream is not None:
                audio = np.frombuffer(base64.b64decode(message['pcm']), dtype='<f4').copy()
                if not np.isfinite(audio).all(): continue
                if len(audio) and np.sqrt(np.mean(audio * audio)) > 0.004: voiced += len(audio)
                with contextlib.redirect_stdout(sys.stderr): delta = stream.transcribe_partial(audio)
                text += delta
                if delta and voiced > 1600: emit('partial', id=session_id, text=text)
            elif kind == 'finish' and stream is not None:
                started = time.perf_counter()
                with contextlib.redirect_stdout(sys.stderr): text += stream.flush()
                stream = None; emit('final', id=session_id, text=text.strip() if voiced > 1600 else '', inference_ms=round((time.perf_counter()-started)*1000))
        except Exception as error:
            stream = None; emit('error', id=session_id, message='Ошибка GigaAM: ' + str(error), fatal=False)
