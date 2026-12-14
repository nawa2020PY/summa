#!/usr/bin/env bash
# Arranque local de SUMMA (Postgres + Next), estilo Colossus.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Creado .env desde .env.example — revisá DATABASE_URL, SUMMA_SESSION_SECRET y SEED_DEMO_PASSWORD."
fi

if ! grep -q '^SEED_DEMO_PASSWORD=.\+' .env 2>/dev/null; then
  echo "Aviso: SEED_DEMO_PASSWORD vacío — el seed no creará/actualizará la cuenta demo."
fi

if [[ ! -d node_modules ]]; then
  npm install
fi

npx prisma db push
npm run db:seed
echo ""
echo "SUMMA en http://127.0.0.1:8090"
echo "Desde otra computadora de la red: http://IP-DE-ESTA-PC:8090"
echo "Cuenta demo (solo local): demo@summa.py + SEED_DEMO_PASSWORD del .env"
npm run dev
