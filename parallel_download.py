"""Bounded HTTP-range downloader; validates ranges, length and SHA-256."""
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
from pathlib import Path
import re
import subprocess
import sys


def download(url, output, size, sha, workers=12, timeout=180):
    output = Path(output)
    algorithm = 'sha512' if len(sha) == 128 else 'sha256'
    if output.exists() and output.stat().st_size == size:
        if digest(output, algorithm) == sha:
            return
    legacy = output.with_name(output.name + ".parts")
    parts = output.with_name(output.name + ".parts-1m")
    parts.mkdir(parents=True, exist_ok=True)
    chunk_size = 1024 * 1024
    total = (size + chunk_size - 1) // chunk_size
    # Preserve complete MiB blocks from the earlier larger range requests.
    if legacy.exists():
        for previous in legacy.glob('*.part'):
            index = int(previous.stem)
            header = previous.with_suffix('.headers')
            ranges = re.findall(r'content-range:\s*bytes\s+(\d+)-(\d+)/(\d+)', header.read_text().lower()) if header.exists() else []
            if not ranges or int(ranges[-1][0]) != index * 8 * chunk_size or int(ranges[-1][2]) != size:
                continue
            with previous.open('rb') as source:
                offset = 0
                while True:
                    block = source.read(chunk_size)
                    if len(block) != chunk_size:
                        break
                    destination = parts / f'{index * 8 + offset:05d}.part'
                    if not destination.exists():
                        destination.write_bytes(block)
                    offset += 1

    def part(index):
        start, end = index * chunk_size, min(size - 1, (index+1) * chunk_size - 1)
        dest = parts / f"{index:05d}.part"
        if dest.exists() and dest.stat().st_size == end-start+1:
            return index
        header = parts / f"{index:05d}.headers"
        cmd = ["curl", "-fLsS", "--retry", "3", "--connect-timeout", "15", "--max-time", str(timeout), "--speed-time", "20", "--speed-limit", "16384",
               "--range", f"{start}-{end}", "-D", str(header), "-o", str(dest), url]
        subprocess.run(cmd, check=True)
        ranges = re.findall(r"content-range:\s*bytes\s+(\d+)-(\d+)/(\d+)", header.read_text().lower())
        if not ranges or tuple(map(int, ranges[-1])) != (start, end, size) or dest.stat().st_size != end-start+1:
            dest.unlink(missing_ok=True)
            raise RuntimeError(f"Incorrect HTTP range for segment {index}")
        return index

    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = [executor.submit(part, index) for index in range(total)]
        for count, future in enumerate(as_completed(futures), 1):
            future.result()
            if count == 1 or count % 20 == 0 or count == total: print(f"{output.name}: {count}/{total} segments", flush=True)
    assembled = output.with_name(output.name + ".verified-download")
    with assembled.open("wb") as target:
        for index in range(total):
            with (parts / f"{index:05d}.part").open("rb") as source:
                for chunk in iter(lambda: source.read(1024*1024), b""):
                    target.write(chunk)
    if assembled.stat().st_size != size or digest(assembled, algorithm) != sha:
        raise RuntimeError("Final checksum mismatch: " + output.name)
    assembled.replace(output)
    for temporary in parts.iterdir():
        temporary.unlink()
    parts.rmdir()
    if legacy.exists():
        for temporary in legacy.iterdir():
            temporary.unlink()
        legacy.rmdir()
    print("VERIFIED " + output.name, flush=True)


def digest(file, algorithm='sha256'):
    h = hashlib.new(algorithm)
    with file.open("rb") as source:
        for chunk in iter(lambda: source.read(8 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


if __name__ == "__main__":
    download(sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4])
