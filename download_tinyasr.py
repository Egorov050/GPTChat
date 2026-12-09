"""Pinned TinyASR source/model installer; builds a native Apple Silicon library."""
import concurrent.futures
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
REVISION = '9511b37225efa610c9b7c7740d735c81f3fd03aa'
SOURCE = ROOT / 'vendor' / 'tinyasr'
TARGET = ROOT / 'models' / 'tinyasr-en-ru-uk'
FILES = {'Cargo.toml', 'LICENSE', 'include/tinyasr.h', 'models/en-ru-uk.tzf.gz', 'models/silero_vad.onnx.gz'}


def fetch(url):
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={'User-Agent': 'GPTChat-TinyASR-installer'})
            with urllib.request.urlopen(request, timeout=90) as response:
                return response.read()
        except Exception:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


def blob_hash(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def main():
    with (ROOT / '.tinyasr-download.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        (ROOT / '.tinyasr-download.pid').write_text(str(os.getpid()))
        SOURCE.mkdir(parents=True, exist_ok=True)
        TARGET.mkdir(parents=True, exist_ok=True)
        tree = json.loads(fetch(f'https://api.github.com/repos/dkaraush/tinyasr/git/trees/{REVISION}?recursive=1'))
        entries = [entry for entry in tree['tree'] if entry['type'] == 'blob' and (entry['path'].startswith('src/') or entry['path'] in FILES)]
        if not FILES.issubset({entry['path'] for entry in entries}):
            raise RuntimeError('Upstream source/model manifest is incomplete')

        def download(entry):
            relative = entry['path']
            path = (TARGET / Path(relative).name) if relative.startswith('models/') else SOURCE / relative
            if path.exists() and blob_hash(path.read_bytes()) == entry['sha']:
                return
            data = fetch(f'https://raw.githubusercontent.com/dkaraush/tinyasr/{REVISION}/{relative}')
            if len(data) != entry['size'] or blob_hash(data) != entry['sha']:
                raise RuntimeError('Download verification failed: ' + relative)
            path.parent.mkdir(parents=True, exist_ok=True)
            part = path.with_name(path.name + '.part')
            part.write_bytes(data)
            part.replace(path)
            print('VERIFIED', relative, len(data), flush=True)

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(download, entries))
        for name in ['en-ru-uk.tzf', 'silero_vad.onnx']:
            with gzip.open(TARGET / (name + '.gz'), 'rb') as source:
                data = source.read()
            (TARGET / name).write_bytes(data)
        manifest = SOURCE / 'Cargo.toml'
        manifest.write_text(manifest.read_text().replace('["rlib", "staticlib"]', '["rlib", "staticlib", "cdylib"]'))
        environment = os.environ.copy()
        local_cargo = ROOT / '.toolchain' / 'cargo' / 'bin' / 'cargo'
        cargo = str(local_cargo) if local_cargo.exists() else shutil.which('cargo')
        if not cargo:
            raise RuntimeError('Для сборки TinyASR нужен Rust: установите минимальный toolchain в .toolchain проекта.')
        if local_cargo.exists():
            environment.update(CARGO_HOME=str(ROOT / '.toolchain/cargo'), RUSTUP_HOME=str(ROOT / '.toolchain/rustup'))
            environment['PATH'] = str(local_cargo.parent) + os.pathsep + environment.get('PATH', '')
        environment['RUSTFLAGS'] = '-C target-cpu=apple-m1'
        print('BUILDING_NATIVE_TINYASR', flush=True)
        subprocess.run([cargo, 'build', '--release', '--offline', '--features', 'c-api', '--manifest-path', str(manifest)], env=environment, check=True)
        shutil.copy2(SOURCE / 'target/release/libtinyasr.dylib', TARGET / 'libtinyasr.dylib')
        subprocess.run(['/usr/bin/codesign', '--force', '--sign', '-', str(TARGET / 'libtinyasr.dylib')], check=True)
        shutil.copy2(SOURCE / 'LICENSE', TARGET / 'LICENSE')
        provenance = {'repository': 'https://github.com/dkaraush/tinyasr', 'revision': REVISION, 'model': 'en-ru-uk', 'source_patch': 'Add cdylib artifact to Cargo.toml', 'files': {e['path']: {'git_blob_sha1': e['sha'], 'bytes': e['size']} for e in entries}}
        (TARGET / 'source.json').write_text(json.dumps(provenance, indent=2))
        subprocess.run([str(ROOT / '.venv/bin/python'), '-u', str(ROOT / 'voice_worker.py'), '--backend', 'tinyasr', '--warm-only'], check=True)
        (ROOT / '.tinyasr-installed').write_text(REVISION + '\n')
        print('TINYASR_INSTALLED', flush=True)


if __name__ == '__main__':
    main()
