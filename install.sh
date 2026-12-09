#!/bin/bash
set -euo pipefail
umask 077

REPOSITORY='Egorov050/GPTChat'
TAG='v1.0.0'
PYTHON_VERSION='3.11.13'
MIN_MACOS=26
SOURCE_DIR="$(cd "$(dirname "$0")" && pwd)"
CACHE="$SOURCE_DIR/.downloads/$TAG"
DATA_ROOT="$HOME/Library/Application Support/GPT Chat"
APP_DEST="$HOME/Applications/GPT Chat.app"
FROM_CACHE=0
OPEN_APP=1
while [ "$#" -gt 0 ]; do
  case "$1" in
    --from-cache) FROM_CACHE=1 ;;
    --no-open) OPEN_APP=0 ;;
    --app-destination) shift; APP_DEST="${1:?Expected an .app destination}" ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  echo 'Требуется Mac с Apple Silicon (M1 или новее).' >&2; exit 1
fi
MACOS_MAJOR="$(sw_vers -productVersion | cut -d. -f1)"
if [ "$MACOS_MAJOR" -lt "$MIN_MACOS" ]; then
  echo "Эта зафиксированная сборка MLX требует macOS $MIN_MACOS или новее." >&2; exit 1
fi
case "$APP_DEST" in /*.app) ;; *) echo 'Укажите полный путь к .app' >&2; exit 2 ;; esac
[ -s "$SOURCE_DIR/release/SHA256SUMS" ] || { echo 'В этой версии нет манифеста релиза.' >&2; exit 1; }
mkdir -p "$CACHE" "$DATA_ROOT/runtime" "$DATA_ROOT/python"
if [ "$FROM_CACHE" -eq 0 ]; then
  command -v gh >/dev/null || { echo 'Установите GitHub CLI: brew install gh; затем gh auth login' >&2; exit 1; }
  gh auth status >/dev/null 2>&1 || { echo 'Сначала выполните gh auth login' >&2; exit 1; }
fi
echo "GPT Chat $TAG: проверка и загрузка приложения, окружения и четырёх моделей…"
while read -r checksum asset; do
  [[ "$asset" =~ ^[a-zA-Z0-9._-]+$ ]] || { echo 'Некорректное имя файла в манифесте' >&2; exit 1; }
  [[ "$checksum" =~ ^[a-f0-9]{64}$ ]] || { echo 'Некорректная контрольная сумма' >&2; exit 1; }
  good=0
  for attempt in 1 2 3; do
    if [ -f "$CACHE/$asset" ] && [ "$(shasum -a 256 "$CACHE/$asset" | awk '{print $1}')" = "$checksum" ]; then good=1; break; fi
    [ "$FROM_CACHE" -eq 0 ] || { echo "Нет проверенного файла: $asset" >&2; exit 1; }
    echo "Загружаю $asset (попытка $attempt)…"
    gh release download "$TAG" --repo "$REPOSITORY" --pattern "$asset" --dir "$CACHE" --clobber
  done
  if [ "$good" -ne 1 ]; then
    [ "$(shasum -a 256 "$CACHE/$asset" | awk '{print $1}')" = "$checksum" ] || { echo "Ошибка SHA-256: $asset" >&2; exit 1; }
  fi
done < "$SOURCE_DIR/release/SHA256SUMS"

STAGING="$DATA_ROOT/runtime/.$TAG-install-$$"
mkdir "$STAGING"
trap 'echo "Установка прервана. Диагностика сохранена: $STAGING" >&2' ERR
tar -xzf "$CACHE/runtime-tools.tar.gz" -C "$STAGING"
tar -xzf "$CACHE/notices.tar.gz" -C "$STAGING"
export UV_PYTHON_INSTALL_DIR="$DATA_ROOT/python"
export UV_PYTHON_BIN_DIR="$DATA_ROOT/python-bin"
export UV_LINK_MODE=copy
tar -xzf "$CACHE/python-runtime.tar.gz" -C "$DATA_ROOT/python"
export UV_PYTHON_DOWNLOADS=never
"$STAGING/uv" python install "$PYTHON_VERSION" --no-bin
"$STAGING/uv" venv --relocatable --managed-python --python "$PYTHON_VERSION" --no-project "$STAGING/.venv"
"$STAGING/uv" pip install --python "$STAGING/.venv/bin/python" --no-index --find-links "$STAGING/wheelhouse" --require-hashes -r "$STAGING/requirements.lock"
for model in tinyasr-en-ru-uk qwen3-asr-0.6b qwen3-asr-1.7b gigaam-v4-rnnt; do
  echo "Распаковываю ${model}…"
  cat "$CACHE/models-$model.tar.gz.part"* | tar -xz -C "$STAGING"
done
echo 'Проверяю загрузку всех четырёх речевых моделей…'
for backend in tinyasr qwen qwen17 gigaam; do
  HF_HUB_OFFLINE=1 "$STAGING/.venv/bin/python" -u "$STAGING/voice_worker.py" --backend "$backend" --warm-only
done
"$STAGING/.venv/bin/python" - "$STAGING" "$TAG" <<'PY'
import json,sys
from pathlib import Path
root=Path(sys.argv[1]);(root/'installed.json').write_text(json.dumps({'release':sys.argv[2],'models':['tinyasr','qwen','qwen17','gigaam']})+'\n')
PY
RUNTIME="$DATA_ROOT/runtime/$TAG"
RUNTIME_BACKUP=''
if [ "$APP_DEST" = "$HOME/Applications/GPT Chat.app" ] && [ -e "$APP_DEST" ]; then
  osascript -e 'if application id "local.gpt.chat" is running then tell application id "local.gpt.chat" to quit'
fi
if [ -e "$RUNTIME" ]; then RUNTIME_BACKUP="$RUNTIME.before-$(date +%s)"; mv "$RUNTIME" "$RUNTIME_BACKUP"; fi
mv "$STAGING" "$RUNTIME"
mkdir -p "$(dirname "$APP_DEST")"
APP_STAGE="$APP_DEST.install-$$"
mkdir "$APP_STAGE"
ditto -x -k "$CACHE/GPT-Chat-macOS-arm64.zip" "$APP_STAGE"
codesign --verify --deep --strict "$APP_STAGE/GPT Chat.app"
if [ -e "$APP_DEST" ]; then
  # Never overwrite an existing application or personal chat data in place.
  mv "$APP_DEST" "$APP_DEST.before-$(date +%s)"
fi
mv "$APP_STAGE/GPT Chat.app" "$APP_DEST"
rmdir "$APP_STAGE"
trap - ERR
echo "Готово: $APP_DEST"
echo 'Словари и настройки включены. Войдите в ChatGPT; разрешите микрофон и запись экрана в macOS по необходимости.'
echo 'Чаты и вложения этого Mac сохраняются в ~/Library/Application Support/GPT Chat и не заменяются при установке.'
if [ "$OPEN_APP" -eq 1 ]; then open "$APP_DEST"; fi
