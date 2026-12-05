#!/usr/bin/env bash
# Empaqueta Colossus_Enterprise_primera_version.zip para entrega.
# Nunca incluye pos-nawa.env, .venv, .git ni ZIPs anidados (inflan la descarga).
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
  --exclude='*.zip' \
  --exclude='Colossus_Enterprise_primera_version.zip' \
  --exclude='POS_NAWA_migraciones_v125.zip' \
  . | tar -xf - -C "$STAGE/POS_NAWA"
if [[ -f "$STAGE/POS_NAWA/pos-nawa.env" ]]; then
  echo "ERROR: pos-nawa.env no debe ir en el ZIP" >&2
  exit 1
fi
if find "$STAGE/POS_NAWA" -name '*.zip' | grep -q .; then
  echo "ERROR: no debe haber ZIP anidados en el paquete" >&2
  find "$STAGE/POS_NAWA" -name '*.zip' >&2
  exit 1
fi
rm -f "$OUT"
# -9: máxima compresión; el paquete debe ser liviano para la descarga.
(cd "$STAGE" && zip -9 -qr "$OUT" POS_NAWA)
BYTES="$(wc -c < "$OUT" | tr -d ' ')"
echo "OK: $OUT ($(numfmt --to=iec --suffix=B "$BYTES" 2>/dev/null || echo "${BYTES} bytes"))"
# Solo entradas del paquete (POS_NAWA/...): .env real o .zip anidados.
if unzip -l "$OUT" | awk '{print $NF}' | grep -E '^POS_NAWA/.*\.zip$|^POS_NAWA/pos-nawa\.env$' >/dev/null; then
  echo "ERROR: el ZIP de entrega contiene .zip anidados o pos-nawa.env" >&2
  unzip -l "$OUT" | awk '{print $NF}' | grep -E '^POS_NAWA/.*\.zip$|^POS_NAWA/pos-nawa\.env$' >&2 || true
  exit 1
fi
echo "Confirmado: sin pos-nawa.env ni ZIP anidados"
