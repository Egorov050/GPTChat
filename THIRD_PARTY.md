# Third-party components

The application's original code is MIT-licensed. Bundled dependencies and model weights keep their own licenses. A private repository does not change those licenses.

| Component | Source / fixed revision | License / included notices |
| --- | --- | --- |
| TinyASR source, C ABI and en-ru-uk package | https://github.com/dkaraush/tinyasr/tree/9511b37225efa610c9b7c7740d735c81f3fd03aa | GPL-3.0-or-later; corresponding source, Cargo.lock, C header and LICENSE in `vendor/tinyasr`. Patch: enable cdylib in Cargo.toml; build via `download_tinyasr.py`. Model provenance and LICENSE accompany the model archive. |
| GigaAM MLX runtime snapshot | https://github.com/aystream/gigaam-mlx | MIT; source and LICENSE in `vendor/gigaam-mlx`; installed runtime snapshot in the wheelhouse. |
| GigaAM-v4 RNN-T weights | https://huggingface.co/aystream/GigaAM-v4-e2e-rnnt-mlx/tree/d9bf6960e5987a19fc4d4b60544b61c509f4b6e4 | Repository metadata declares MIT; upstream provenance in the model archive's source.json. |
| Qwen3-ASR 0.6B weights | https://huggingface.co/moona3k/mlx-qwen3-asr-0.6b-8bit/tree/83ce2a8ef9a382d2ba2209aab383bc51fff366f5 | Apache-2.0, per model metadata. |
| Qwen3-ASR 1.7B weights | https://huggingface.co/moona3k/mlx-qwen3-asr-1.7b-8bit/tree/22c8abe6a6772122dda5905967d7496d1d3e8dd2 | Apache-2.0, per model metadata. |
| uv 0.13.1 | https://github.com/astral-sh/uv/tree/0.13.1 | MIT OR Apache-2.0; MIT license included in `vendor/uv/LICENSE-MIT`. |
| Python runtime dependencies | Exact names, versions and hashes in the release's requirements.lock and wheelhouse | Original dist-info metadata and included licenses are retained in repacked wheels; local installation metadata is removed. |
| Electron and renderer libraries | Exact dependency tree in package-lock.json | Third-party notices included with Electron and npm dependencies in the application bundle. |

Runtime wheels are snapshots of the working local installation, including local patches, rather than a claim that their byte hashes equal upstream PyPI files. Their SHA-256 hashes are published in the private release manifest. No upstream model weights are placed in Git history.
