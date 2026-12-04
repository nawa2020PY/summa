#!/usr/bin/env bash
# Empaqueta Colossus_Enterprise_primera_version.zip para entrega.
# Nunca incluye pos-nawa.env, .venv ni .git.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-/agent/repos/Colossus_Enterprise_primera_version.zip}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/POS_NAWA"
tar -C "$ROOT" -cf - \
  --exclude='.venv' \
  --exclude='__pycache__' \
  --exclude='.git' \
  --exclude='*.pyc' \
  --exclude='.pytest_cache' \
  --exclude='pos-nawa.env' \
  --exclude='.env' \
  --exclude='empaquetar_zip.sh' \
  . | tar -xf - -C "$STAGE/POS_NAWA"
if [[ -f "$STAGE/POS_NAWA/pos-nawa.env" ]]; then
  echo "ERROR: pos-nawa.env no debe ir en el ZIP" >&2
  exit 1
fi
rm -f "$OUT"
(cd "$STAGE" && zip -qr "$OUT" POS_NAWA)
echo "OK: $OUT"
unzip -l "$OUT" | grep -E 'pos-nawa\.env' || echo "Confirmado: sin pos-nawa.env"
