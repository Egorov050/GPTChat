"""Local-only PCM streaming worker. No microphone access or cloud transcription."""
import argparse
import base64
import contextlib
import json
import os
import math
import sys
import time
from pathlib import Path
from speech_text import recognition_context, clean_transcript, can_reuse_transcript
from voice_input import messages

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
MODEL = ROOT / "models" / "qwen3-asr-0.6b"


def emit(kind, **fields):
    print(json.dumps({"type": kind, **fields}, ensure_ascii=False), flush=True)


def make_session(model_path=MODEL):
    import numpy as np
    from mlx_qwen3_asr import Session
    if not (model_path / "config.json").exists():
        raise RuntimeError("Модель диктовки не установлена. Запустите установку моделей.")
    with contextlib.redirect_stdout(sys.stderr):
        session = Session(str(model_path))
        session.transcribe((np.zeros(16000, dtype=np.float32), 16000), max_new_tokens=8)
        warm = session.init_streaming(chunk_size_sec=0.5, max_new_tokens=8)
        session.feed_audio(np.zeros(8000, dtype=np.float32), warm)
    return session


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--benchmark")
    parser.add_argument("--warm-only", action="store_true")
    parser.add_argument("--chunk-sec", type=float, default=0.5)
    parser.add_argument("--backend", choices=['qwen', 'qwen17', 'gigaam', 'tinyasr'], default='qwen')
    parser.add_argument("--tiny-beam", type=int, choices=[1,4], default=1)
    parser.add_argument("--tiny-languages", choices=['en,ru','en,uk','en,ru,uk','en','ru','uk'], default='en,ru')
    args = parser.parse_args()
    if args.backend == 'tinyasr':
        from tinyasr_worker import run
        return run(args)
    if args.backend == 'gigaam':
        from gigaam_worker import run
        return run(args)
    if args.download:
        from download_model import main as download
        download()
    started = time.perf_counter()
    large = args.backend == 'qwen17'
    session = make_session(ROOT / 'models' / 'qwen3-asr-1.7b' if large else MODEL)
    (ROOT / ('.qwen17-installed' if large else '.asr-installed')).write_text('Qwen3-ASR-1.7B-8bit\n' if large else 'Qwen3-ASR-0.6B-8bit\n')
    emit("ready", backend=args.backend, warmup_seconds=round(time.perf_counter() - started, 3))
    if args.warm_only:
        return
    import numpy as np
    if args.benchmark:
        import wave
        with wave.open(args.benchmark, "rb") as wav:
            if wav.getframerate() != 16000 or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                raise ValueError("Benchmark needs mono 16 kHz int16 WAV")
            audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768
        sample_rate = 16000
        context = "Russian English Python NumPy pandas PostgreSQL Redis Docker Kubernetes FastAPI React TypeScript WebSocket API GitHub"
        start = time.perf_counter()
        with contextlib.redirect_stdout(sys.stderr):
            result = session.transcribe((audio, sample_rate), context=context)
        emit("benchmark", mode="offline", text=result.text, audio_seconds=len(audio)/16000,
             seconds=round(time.perf_counter()-start, 3))
        state = session.init_streaming(chunk_size_sec=args.chunk_sec, max_context_sec=16.0, context=context)
        start = time.perf_counter()
        slowest = 0.0
        with contextlib.redirect_stdout(sys.stderr):
            for offset in range(0, len(audio), 4000):
                step = time.perf_counter()
                state = session.feed_audio(audio[offset:offset+4000], state)
                slowest = max(slowest, time.perf_counter()-step)
            finish = time.perf_counter()
            state = session.finish_streaming(state)
        emit("benchmark", mode="streaming", text=state.text,
             seconds=round(time.perf_counter()-start, 3),
             finalization_seconds=round(time.perf_counter()-finish, 3),
             slowest_update_seconds=round(slowest, 3))
        return
    state = None
    voiced_samples = 0
    last_text = ""
    session_id = ""
    vocabulary = ""
    for message in messages(sys.stdin):
        try:
            kind = message.get("type")
            if kind == "start":
                session_id = message.get("id", "")
                vocabulary = message.get("context", "")
                state = session.init_streaming(chunk_size_sec=args.chunk_sec, max_context_sec=16.0,
                                               context=recognition_context(vocabulary), endpointing_mode="energy")
                voiced_samples = 0
                last_text = ""
            elif kind == "cancel":
                state = None
                session_id = ""
            elif kind == "audio" and state is not None:
                audio = np.frombuffer(base64.b64decode(message["pcm"]), dtype="<f4").copy()
                if not np.isfinite(audio).all():
                    continue
                if len(audio) and np.sqrt(np.mean(audio * audio)) > 0.004:
                    voiced_samples += len(audio)
                with contextlib.redirect_stdout(sys.stderr):
                    previous_chunk = state.chunk_id
                    update_start = time.perf_counter()
                    # One up-to-date decode instead of replaying every stale
                    # half-second window when the larger model falls behind.
                    state.chunk_size_samples = max(state.chunk_size_samples, len(state.buffer) + len(audio))
                    if message.get('final_batch'):
                        # The stop marker is already queued: decode the complete
                        # tail once, rather than a partial window followed by finish.
                        state.chunk_size_samples = len(state.buffer) + len(audio)
                        state.endpointing_mode = 'fixed'
                    state = session.feed_audio(audio, state)
                    if args.chunk_sec <= 0.5 and state.chunk_id != previous_chunk:
                        # Early text uses short windows; increase cadence only when
                        # GPU work would otherwise build a queue behind live audio.
                        cost = time.perf_counter() - update_start
                        cadence = min(1.0, max(0.5, math.ceil(cost * 2 * 4) / 4))
                        state.chunk_size_samples = int(cadence * 16000)
                if state.text != last_text and voiced_samples > 1600:
                    last_text = state.text
                    emit("partial", text=clean_transcript(state.text, vocabulary), id=session_id)
            elif kind == "finish" and state is not None:
                started = time.perf_counter()
                if voiced_samples > 1600:
                    if not can_reuse_transcript(state):
                        with contextlib.redirect_stdout(sys.stderr):
                            state = session.finish_streaming(state)
                    text = clean_transcript(state.text, vocabulary)
                else:
                    text = ""
                state = None
                emit("final", text=text, id=session_id, inference_ms=round((time.perf_counter()-started)*1000))
        except Exception as error:
            state = None
            emit("error", message="Ошибка локальной диктовки: " + str(error), id=session_id, fatal=False)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        emit("error", message=str(error), fatal=True)
        sys.exit(1)
