#!/usr/bin/env bash
# Arranque local de SUMMA (Postgres + Next), estilo Colossus.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Creado .env desde .env.example — revisá DATABASE_URL y SUMMA_SESSION_SECRET."
fi

if [[ ! -d node_modules ]]; then
  npm install
fi

npx prisma db push
npm run db:seed
echo ""
echo "SUMMA en http://127.0.0.1:4310"
echo "Cuenta demo (solo local/seed): ver README"
npm run dev
