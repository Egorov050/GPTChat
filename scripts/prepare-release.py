"""Snapshot a verified local runtime into private release assets, without user data."""
import base64
import csv
import hashlib
import importlib.metadata as metadata
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
CONFIG = json.loads((ROOT / 'release/config.json').read_text())
OUT = ROOT / '.release' / CONFIG['tag']


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def archive(name, files):
    destination = OUT / name
    with tarfile.open(destination, 'w:gz', compresslevel=1) as tar:
        for file, relative in files:
            tar.add(file, arcname=relative, recursive=False)
    return destination


def wheel_snapshot(distribution, destination):
    """Repack installed files, including local patches, with new valid RECORD hashes."""
    name = distribution.metadata['Name'].replace('-', '_')
    wheel_info = distribution.read_text('WHEEL')
    tags = [line[5:] for line in wheel_info.splitlines() if line.startswith('Tag: ')]
    if not tags:
        raise ValueError('Missing wheel tag: ' + name)
    wheel = destination / f'{name}-{distribution.version}-{tags[0]}.whl'
    records = []
    info = None
    with zipfile.ZipFile(wheel, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=1) as output:
        for relative in distribution.files or []:
            relative = Path(relative)
            if '..' in relative.parts or '__pycache__' in relative.parts or relative.suffix == '.pyc':
                continue
            if relative.name in ['RECORD', 'direct_url.json', 'INSTALLER', 'REQUESTED']:
                continue
            if '.dist-info' in relative.parts[0]:
                info = relative.parts[0]
            file = Path(distribution.locate_file(relative))
            if not file.is_file():
                continue
            data = file.read_bytes()
            output.writestr(str(relative), data)
            checksum = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip('=')
            records.append([str(relative), 'sha256=' + checksum, str(len(data))])
        if not info:
            raise ValueError('Missing distribution metadata: ' + name)
        record = info + '/RECORD'
        records.append([record, '', ''])
        buffer = io.StringIO()
        csv.writer(buffer, lineterminator='\n').writerows(records)
        output.writestr(record, buffer.getvalue())
    return wheel


def prepare():
    OUT.mkdir(parents=True, exist_ok=True)
    tools = OUT / 'tools'
    wheels = tools / 'wheelhouse'
    wheels.mkdir(parents=True, exist_ok=True)
    requirements = []
    for distribution in sorted(metadata.distributions(), key=lambda item: item.metadata['Name'].lower()):
        wheel = wheel_snapshot(distribution, wheels)
        requirements.append(f'{distribution.metadata["Name"]}=={distribution.version} --hash=sha256:{digest(wheel)}')
    (tools / 'requirements.lock').write_text('\n'.join(requirements) + '\n')
    shutil.copy2(tools/'requirements.lock',ROOT/'release/runtime-requirements.lock')
    shutil.copy2(Path.home() / '.local/bin/uv', tools / 'uv')
    for file in ROOT.glob('*.py'):
        shutil.copy2(file, tools / file.name)
    for file in [ROOT / 'defaults.json', ROOT / 'release/config.json']:
        shutil.copy2(file, tools / file.name)
    artifacts = [archive('runtime-tools.tar.gz', [(file, str(file.relative_to(tools))) for file in sorted(tools.rglob('*')) if file.is_file()])]
    python_base=Path.home()/'Library/Application Support/GPT Chat/python'
    python_folder=python_base/f'cpython-{CONFIG["python"]}-macos-aarch64-none'
    if not python_folder.is_dir():
        raise ValueError('Install the pinned standalone Python before preparing release')
    artifacts.append(archive('python-runtime.tar.gz',[(file,str(file.relative_to(python_base))) for file in sorted(python_folder.rglob('*')) if file.is_file() and '__pycache__' not in file.parts]))
    for backend in [
        ('tinyasr-en-ru-uk', '.tinyasr-installed'), ('qwen3-asr-0.6b', '.asr-installed'),
        ('qwen3-asr-1.7b', '.qwen17-installed'), ('gigaam-v4-rnnt', '.gigaam-installed')
    ]:
        folder, marker = backend
        files = [(file, str(file.relative_to(ROOT))) for file in sorted((ROOT / 'models' / folder).rglob('*')) if file.is_file() and not any(part.endswith(('.part', '.lock')) for part in file.parts)]
        files.append((ROOT / marker, marker))
        compressed = archive('models-' + folder + '.tar.gz', files)
        print('ARCHIVED', folder, compressed.stat().st_size, flush=True)
        with compressed.open('rb') as source:
            index = 0
            while block := source.read(CONFIG['assetChunkBytes']):
                part = OUT / (compressed.name + f'.part{index:03}')
                part.write_bytes(block)
                artifacts.append(part)
                index += 1
        compressed.unlink()  # Only our intermediate archive, never the model files.
    app = ROOT / 'dist/GPT Chat-darwin-arm64/GPT Chat.app'
    runtime = json.loads((app / 'Contents/Resources/app/runtime.json').read_text())
    if runtime != {'portable': True, 'release': CONFIG['tag']}:
        raise ValueError('Build with node build.js --portable before preparing release')
    app_asset = OUT / 'GPT-Chat-macOS-arm64.zip'
    subprocess.run(['/usr/bin/ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', str(app), str(app_asset)], check=True)
    artifacts.append(app_asset)
    artifacts.append(archive('notices.tar.gz',[(ROOT/'THIRD_PARTY.md','LICENSES/THIRD_PARTY.md'),(ROOT/'vendor/licenses/Apache-2.0','LICENSES/Apache-2.0'),(ROOT/'vendor/uv/LICENSE-MIT','LICENSES/uv-MIT'),(ROOT/'vendor/tinyasr/LICENSE','LICENSES/TinyASR-GPL-3.0'),(ROOT/'vendor/gigaam-mlx/LICENSE','LICENSES/GigaAM-MLX-MIT')]))
    assets = [{'name': file.name, 'bytes': file.stat().st_size, 'sha256': digest(file)} for file in artifacts]
    (ROOT / 'release/assets.json').write_text(json.dumps({'tag': CONFIG['tag'], 'assets': assets}, indent=2) + '\n')
    (ROOT / 'release/SHA256SUMS').write_text(''.join(item['sha256'] + '  ' + item['name'] + '\n' for item in assets))
    print('RELEASE_READY', len(assets), 'assets', sum(item['bytes'] for item in assets), flush=True)


if __name__ == '__main__':
    prepare()
