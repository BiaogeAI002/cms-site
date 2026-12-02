#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PYTHON="${CMS_E2E_PYTHON:-$ROOT/.venv/bin/python}"
if [[ ! -x "$PYTHON" ]]; then
  PYTHON=python
fi

"$PYTHON" -m alembic -c backend/alembic.ini upgrade head
"$PYTHON" scripts/seed_e2e.py

exec "$PYTHON" -m uvicorn app.main:app \
  --app-dir backend \
  --host 127.0.0.1 \
  --port "${CMS_E2E_BACKEND_PORT:-8011}"
