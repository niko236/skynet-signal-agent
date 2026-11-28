#!/usr/bin/env bash
cd "$(dirname "$0")"
set -a; [ -f .env ] && . ./.env; set +a
# Первый запуск: берём демонстрационную базу с разобранными учебными выездами.
mkdir -p data
[ -f data/app.db ] || { [ -f seed/demo.sqlite ] && cp seed/demo.sqlite data/app.db; }
exec venv/bin/python -m uvicorn app.main:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8795}"
