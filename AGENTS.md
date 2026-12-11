<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Entrega local (SUMMA)

Al **terminar cada cambio** (feature, bugfix, UI), después de tests en verde, commit y push a `main`, indicar al usuario **qué aplicar en su máquina**, con este bloque:

```bash
git checkout main
git pull
npx prisma generate
npx prisma db push
npm run dev
```

`prisma generate` es obligatorio tras cambios de schema (si falta, aparecen errores tipo «Unknown argument …»). Si el cambio requiere otro paso (seed, variable de entorno, etc.), agregarlo debajo. No dar por cerrado el turno sin esa indicación.
