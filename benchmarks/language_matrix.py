import sys
from pathlib import Path
import contextlib
import json
import time
import wave
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from voice_worker import make_session

root = Path(__file__).resolve().parent
session = make_session()
terms = 'Python NumPy pandas PostgreSQL Redis Docker Kubernetes FastAPI React TypeScript WebSocket API GitHub'
contexts = ['', terms, 'Russian English ' + terms,
            'Русская речь с английскими техническими терминами. Сохраняй оригинальные языки, не переводи. ' + terms]
for fixture in ['mixed', 'english']:
    with wave.open(str(root / (fixture + '.wav')), 'rb') as wav:
        audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype='<i2').astype('float32') / 32768
    for language, context in [(None, c) for c in contexts] + [('Russian', terms)]:
        start = time.perf_counter()
        with contextlib.redirect_stdout(sys.stderr):
            result = session.transcribe((audio, 16000), context=context, language=language)
        print(json.dumps({'fixture':fixture,'language':language,'context':context[:40], 'seconds':round(time.perf_counter()-start,3), 'text':result.text},ensure_ascii=False),flush=True)
