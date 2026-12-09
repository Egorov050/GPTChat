"""Install the MLX author's 1.7B 8-bit model alongside the existing backends."""
import shutil
from pathlib import Path
import download_model as installer

installer.TARGET = installer.ROOT / 'models' / 'qwen3-asr-1.7b'
installer.REPO = 'moona3k/mlx-qwen3-asr-1.7b-8bit'
installer.LOCK = '.qwen17-download.lock'
installer.PID = '.qwen17-download.pid'
installer.BACKEND = 'qwen17'
installer.WORKERS = 24
installer.DOWNLOAD_TIMEOUT = 60

if __name__ == '__main__':
    installer.TARGET.mkdir(parents=True, exist_ok=True)
    cached = Path('/private/tmp/gpt-qwen17-model.json')
    metadata = installer.TARGET / 'source.json'
    if cached.exists() and not metadata.exists(): shutil.copyfile(cached, metadata)
    installer.main()
