# SUMMA

Contabilidad SaaS para Paraguay: plan de cuentas RG 49/14, asientos, personas, comprobantes y libros IVA.

## Requisitos

- Node.js 20+
- PostgreSQL

## Configuración

```bash
cp .env.example .env   # o editá .env
# DATABASE_URL=postgresql://USER:PASS@127.0.0.1:5432/summa?schema=public
npm install
npx prisma db push
npm run db:seed
npm run dev
```

App en [http://127.0.0.1:4310](http://127.0.0.1:4310).

### Demo

- Usuario: `demo@summa.py`
- Contraseña: `SummaDemo123!`

## Flujo MVP

1. Registro de suscriptor (trial) y confirmación de correo
2. Crear empresa → importa plan RG 49/14 (TODAS)
3. Personas (cliente / proveedor unificado)
4. Asientos (Debe + Haber en una sola grilla)
5. Comprobantes compra/venta/NC y consulta de libros IVA

## Roles

- **Suscriptor**: acceso total, crea empresas y usuarios (cuotas del plan)
- **Operador**: permisos (campo preparado; UI de permisos en siguiente iteración)

## Stack

Next.js · TypeScript · Tailwind · shadcn/ui · Prisma · PostgreSQL

La carpeta `reference/colossus/` conserva el sistema de referencia del dominio contable (no forma parte del runtime).
