"""Download the MLX implementation author's 8-bit model, verifying LFS hashes."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import os
import fcntl
import urllib.parse

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "models" / "qwen3-asr-0.6b"
REPO = "moona3k/mlx-qwen3-asr-0.6b-8bit"
LOCK = '.model-download.lock'
PID = '.model-download.pid'
BACKEND = 'qwen'
WORKERS = 12
DOWNLOAD_TIMEOUT = 180


def curl(url, output, resume=False):
    cmd = ["curl", "-fLsS", "--retry", "2", "--connect-timeout", "20"]
    if resume:
        cmd += ["-C", "-"]
    subprocess.run(cmd + ["-o", str(output), url], check=True)


def main():
    TARGET.mkdir(parents=True, exist_ok=True)
    lock = (ROOT / LOCK).open('a')
    try:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print('Model download is already running', flush=True)
        return
    (ROOT / PID).write_text(str(os.getpid()))
    metadata = TARGET / "source.json"
    data = json.loads(metadata.read_text()) if metadata.exists() else {}
    if data.get('id') != REPO or not data.get('sha'):
        curl("https://huggingface.co/api/models/" + REPO + "?blobs=true", metadata)
        data = json.loads(metadata.read_text())
    revision = data["sha"]
    files = [x for x in data["siblings"] if x["rfilename"].endswith((".json", ".safetensors", ".txt", ".model", ".tiktoken"))]
    print(json.dumps({"repository": REPO, "revision": revision, "download_bytes": sum(x.get("size", 0) for x in files)}), flush=True)

    def download(item):
        name = item["rfilename"]
        if "/" in name:
            return
        output = TARGET / name
        size = item.get("size")
        sha = item.get("lfs", {}).get("sha256")
        if size and size > 16 * 1024 * 1024 and sha:
            from parallel_download import download as segmented
            segmented("https://huggingface.co/" + REPO + "/resolve/" + revision + "/" + urllib.parse.quote(name) + "?download=true", output, size, sha, workers=WORKERS, timeout=DOWNLOAD_TIMEOUT)
            return
        if not output.exists() or output.stat().st_size != size:
            print("Downloading " + name, flush=True)
            curl("https://huggingface.co/" + REPO + "/resolve/" + revision + "/" + urllib.parse.quote(name), output, resume=True)
        if size and output.stat().st_size != size:
            raise RuntimeError("Wrong file size: " + name)
        if sha:
            digest = hashlib.sha256()
            with output.open("rb") as file:
                for chunk in iter(lambda: file.read(8 * 1024 * 1024), b""):
                    digest.update(chunk)
            if digest.hexdigest() != sha:
                raise RuntimeError("Checksum mismatch: " + name)
        print("Verified " + name, flush=True)

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(download, files))
    print("MODEL_DOWNLOAD_VERIFIED", flush=True)
    python = ROOT / '.venv' / 'bin' / 'python'
    if python.exists():
        subprocess.run([str(python), '-u', str(ROOT / 'voice_worker.py'), '--backend', BACKEND, '--warm-only'], check=True)


if __name__ == "__main__":
    main()
