"""Download pinned GigaAM MLX weights with resumable ranges and SHA verification."""
import json
import os
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from parallel_download import download, digest

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / 'models' / 'gigaam-v4-rnnt'
REPO = 'aystream/GigaAM-v4-e2e-rnnt-mlx'

def main():
    TARGET.mkdir(parents=True, exist_ok=True)
    (ROOT / '.gigaam-download.pid').write_text(str(os.getpid()))
    metadata = TARGET / 'source.json'
    if not metadata.exists():
        cached = Path('/private/tmp/gpt-gigaam-model.json')
        if cached.exists(): shutil.copyfile(cached, metadata)
        else: subprocess.run(['curl', '-fLsS', '--retry', '3', '--max-time', '60', f'https://huggingface.co/api/models/{REPO}?blobs=true', '-o', str(metadata)], check=True)
    data = json.loads(metadata.read_text())
    if data['id'] != REPO: raise ValueError('Unexpected model repository')
    files = [item for item in data['siblings'] if item['rfilename'] in ('config.json', 'tokenizer.model', 'weights.safetensors')]
    def fetch(item):
        name = item['rfilename']; output = TARGET / name
        url = f'https://huggingface.co/{REPO}/resolve/{data["sha"]}/{name}?download=true'
        sha = item.get('lfs', {}).get('sha256')
        if sha:
            download(url, output, item['size'], sha, workers=8)
        else:
            subprocess.run(['curl', '-fLsS', '--retry', '3', '--connect-timeout', '15', '--max-time', '90', url, '-o', str(output)], check=True)
            if output.stat().st_size != item['size']: raise ValueError('Incomplete file: ' + name)
        print('Verified ' + name, flush=True)
    with ThreadPoolExecutor(max_workers=3) as pool: list(pool.map(fetch, files))
    (ROOT / '.gigaam-installed').write_text(data['sha'] + '\n')
    print('GIGAAM_DOWNLOAD_COMPLETE', flush=True)

if __name__ == '__main__': main()
