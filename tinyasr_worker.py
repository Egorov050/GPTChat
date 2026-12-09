"""Native TinyASR C ABI backend for the application's PCM/JSON worker protocol."""
import base64
import ctypes as c
import json
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / 'models' / 'tinyasr-en-ru-uk'


class Transcript:
    def __init__(self):
        self.committed = []
        self.partial = []

    def apply(self, events):
        for event in events:
            if event.get('type') == 'commit':
                self.committed.extend(event.get('words', []))
                self.partial = []
            elif event.get('type') == 'replace':
                self.committed = event.get('words', [])
                self.partial = []
            elif event.get('type') == 'partial':
                self.partial = event.get('open', []) + event.get('tail', [])
        text = ''
        for word in self.committed + self.partial:
            value = word.get('text', '')
            text += ('' if word.get('join') or not text else ' ') + value
        return text.strip()


class Engine:
    def __init__(self, beam=1, languages='en,ru'):
        self.beam = beam
        self.languages = languages
        self.lib = c.CDLL(str(MODEL / 'libtinyasr.dylib'))
        self.lib.tinyasr_load.argtypes = [c.c_void_p, c.c_size_t, c.c_void_p, c.c_size_t, c.c_char_p, c.c_size_t]
        self.lib.tinyasr_load.restype = c.c_void_p
        self.lib.tinyasr_free.argtypes = [c.c_void_p]
        self.lib.tinyasr_set_threads.argtypes = [c.c_void_p, c.c_uint32]
        self.lib.tinyasr_session_new.argtypes = [c.c_void_p, c.c_char_p, c.c_char_p, c.c_void_p, c.c_uint32, c.c_int]
        self.lib.tinyasr_session_new.restype = c.c_void_p
        self.lib.tinyasr_session_push.argtypes = [c.c_void_p, c.c_void_p, c.c_size_t]
        self.lib.tinyasr_session_push.restype = c.c_char_p
        self.lib.tinyasr_session_finish.argtypes = [c.c_void_p]
        self.lib.tinyasr_session_finish.restype = c.c_char_p
        self.lib.tinyasr_session_free.argtypes = [c.c_void_p]
        asr = (MODEL / 'en-ru-uk.tzf').read_bytes()
        vad = (MODEL / 'silero_vad.onnx').read_bytes()
        error = c.create_string_buffer(1024)
        self.model = self.lib.tinyasr_load(asr, len(asr), vad, len(vad), error, len(error))
        if not self.model:
            raise RuntimeError(error.value.decode('utf-8', errors='replace') or 'TinyASR model failed to load')
        try:
            cores = int(subprocess.check_output(['/usr/sbin/sysctl', '-n', 'hw.perflevel0.physicalcpu'], stderr=subprocess.DEVNULL))
        except Exception:
            cores = 4
        self.lib.tinyasr_set_threads(self.model, min(4, max(1, cores)))
        try:
            c.CDLL(None).pthread_set_qos_class_self_np(c.c_uint(0x19), c.c_int(0))
        except Exception:
            pass
        self.session = None

    def start(self, languages=None):
        self.cancel()
        selected=languages if languages in ['en,ru','en,uk','en,ru,uk','en','ru','uk'] else self.languages
        start='ru' if 'ru' in selected.split(',') else 'uk' if 'uk' in selected.split(',') else 'en'
        self.session = self.lib.tinyasr_session_new(self.model, selected.encode(), start.encode(), None, self.beam, 0)
        if not self.session:
            raise RuntimeError('TinyASR session creation failed')

    def push(self, audio):
        return json.loads(self.lib.tinyasr_session_push(self.session, audio.ctypes.data, len(audio)) or b'[]')

    def finish(self):
        return json.loads(self.lib.tinyasr_session_finish(self.session) or b'[]')

    def cancel(self):
        if self.session:
            self.lib.tinyasr_session_free(self.session)
            self.session = None

    def close(self):
        self.cancel()
        if self.model:
            self.lib.tinyasr_free(self.model)
            self.model = None


def run(args):
    import numpy as np
    from voice_worker import emit
    from voice_input import messages
    started = time.perf_counter()
    engine = Engine(args.tiny_beam,args.tiny_languages)
    engine.start()
    engine.push(np.zeros(8000, dtype=np.float32))
    engine.finish()
    engine.cancel()
    emit('ready', backend='tinyasr', warmup_seconds=round(time.perf_counter() - started, 3))
    if args.warm_only:
        engine.close()
        return
    session_id = ''
    transcript = Transcript()
    last_text = ''
    voiced = 0
    try:
        for message in messages(__import__('sys').stdin):
            try:
                kind = message.get('type')
                if kind == 'start':
                    session_id = message.get('id', '')
                    transcript = Transcript()
                    voiced = 0
                    last_text = ''
                    engine.start(message.get('languages'))
                elif kind == 'cancel':
                    engine.cancel()
                    session_id = ''
                elif kind == 'audio' and engine.session:
                    audio = np.frombuffer(base64.b64decode(message['pcm']), dtype='<f4').copy()
                    if not np.isfinite(audio).all():
                        continue
                    if len(audio) and np.sqrt(np.mean(audio * audio)) > 0.004:
                        voiced += len(audio)
                    text = transcript.apply(engine.push(audio))
                    if text != last_text and voiced > 1600:
                        last_text = text
                        emit('partial', id=session_id, text=text)
                elif kind == 'finish' and engine.session:
                    started = time.perf_counter()
                    text = transcript.apply(engine.finish()) if voiced > 1600 else ''
                    engine.cancel()
                    emit('final', id=session_id, text=text, inference_ms=round((time.perf_counter() - started) * 1000))
            except Exception as error:
                engine.cancel()
                emit('error', id=session_id, message='Ошибка TinyASR: ' + str(error), fatal=False)
    finally:
        engine.close()
