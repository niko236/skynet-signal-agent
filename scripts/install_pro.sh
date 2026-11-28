#!/usr/bin/env bash
# Ставит лицензионный пакет @heroui-pro/react в frontend/node_modules из локального архива.
# Архив лежит в _reference/ и в репозиторий не попадает (лицензия запрещает публиковать пакет).
# С активной лицензией вместо этого скрипта: `npx heroui-pro login && npx heroui-pro install`.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TGZ="$ROOT/_reference/heroui-pro-react.tgz"
DEST="$ROOT/frontend/node_modules/@heroui-pro"
[ -f "$TGZ" ] || { echo "нет $TGZ — нужен пакет HeroUI Pro"; exit 1; }
mkdir -p "$DEST" && rm -rf "$DEST/react"
tar xzf "$TGZ" -C "$DEST" 2>/dev/null
echo "HeroUI Pro $(node -p "require('$DEST/react/package.json').version") установлен"
