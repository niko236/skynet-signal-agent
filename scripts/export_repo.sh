#!/usr/bin/env bash
# Собирает чистую копию проекта для открытого репозитория: свой код и готовая сборка интерфейса,
# без ключей, без базы и записей, без лицензионного пакета HeroUI Pro и без внутренних рабочих заметок.
# Использование: bash scripts/export_repo.sh [папка-назначения]
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DST="${1:-$HOME/skynet-signal-repo}"
mkdir -p "$DST"
rsync -a --delete \
  --exclude='.git/' \
  --exclude='_reference/' --exclude='node_modules/' --exclude='venv/' --exclude='.venv/' \
  --exclude='__pycache__/' --exclude='*.pyc' --exclude='.pytest_cache/' \
  --exclude='.env' --exclude='*.db' --exclude='*.db-*' --exclude='*.db.bak*' \
  --exclude='backend/data/media/' --exclude='backend/data/uploads/' \
  --exclude='backend/data/settings.json' --exclude='backend/data/server.log' \
  --exclude='backend/data/*.prev.json' --exclude='backend/data/*.wav' \
  --exclude='ACTIVE.md' --exclude='CLAUDE.md' \
  --exclude='docs/DESIGN-V3.md' --exclude='docs/ROUND4.md' --exclude='docs/CONTRACT.md' \
  --exclude='docs/screens/' \
  --exclude='deck/' --exclude='deck2/' --exclude='deck3/' --exclude='docs/*.pptx' --exclude='docs/*.pdf' --exclude='scripts/build_deck.py' \
  "$SRC/" "$DST/"
echo "Скопировано в $DST"
