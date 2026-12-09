"""Fetch the remaining small Python wheels directly with checksum validation."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
from pip._vendor.packaging.tags import sys_tags
from pip._vendor.packaging.utils import parse_wheel_filename

ROOT = Path(__file__).resolve().parent
WHEELS = ROOT / 'wheels'
VERSIONS = {'regex': '2026.12.6', 'filelock': '4.3.3', 'packaging': '26.4', 'pyyaml': '6.0.4',
            'requests': '2.34.2', 'tqdm': '4.70.1', 'typing-extensions': '4.16.0',
            'charset-normalizer': '3.5.3', 'idna': '3.21', 'urllib3': '2.8.0', 'certifi': '2026.11.20'}
TAGS = {tag: index for index, tag in enumerate(sys_tags())}


def curl(url, dest):
    subprocess.run(['curl', '-fLsS', '--retry', '3', '--connect-timeout', '20', '--max-time', '120', '-o', str(dest), url], check=True)


def download(item):
    name, version = item
    metadata = WHEELS / f'{name}-{version}.metadata.json'
    if not metadata.exists():
        curl(f'https://pypi.org/pypi/{name}/{version}/json', metadata)
    data = json.loads(metadata.read_text())
    choices = []
    for artifact in data['urls']:
        if not artifact['filename'].endswith('.whl'):
            continue
        tags = parse_wheel_filename(artifact['filename'])[3]
        matches = [TAGS[tag] for tag in tags if tag in TAGS]
        if matches:
            choices.append((min(matches), artifact))
    if not choices:
        raise RuntimeError('No compatible wheel: ' + name)
    artifact = min(choices, key=lambda x: x[0])[1]
    file = WHEELS / artifact['filename']
    if not file.exists() or file.stat().st_size != artifact['size']:
        curl(artifact['url'], file)
    if hashlib.sha256(file.read_bytes()).hexdigest() != artifact['digests']['sha256']:
        raise RuntimeError('Checksum mismatch: ' + name)
    print('Verified ' + file.name, flush=True)


if __name__ == '__main__':
    WHEELS.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(download, VERSIONS.items()))
