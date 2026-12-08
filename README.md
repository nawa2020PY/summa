# SUMMA

Contabilidad para Paraguay: plan RG 49/14, asientos, personas, comprobantes y libros IVA.

## Desarrollo local

Durante el desarrollo SUMMA corre en tu equipo (Postgres + Next). La nube se verá cuando la primera versión esté terminada.

### Requisitos

- Node.js 20+
- PostgreSQL

### Arranque rápido

```bash
cp .env.example .env   # ajustá DATABASE_URL y SUMMA_SESSION_SECRET
npm install
chmod +x scripts/iniciar_summa.sh
./scripts/iniciar_summa.sh
```

O paso a paso:

```bash
npx prisma db push
npm run db:seed
npm run dev
```

Abrí [http://127.0.0.1:4310](http://127.0.0.1:4310).

### Cuenta de prueba (solo seed local)

Tras `npm run db:seed`:

- Correo: `demo@summa.py`
- Clave: `SummaDemo123!`

No uses esta cuenta en un entorno expuesto.

### Pruebas

Con el servidor levantado:

```bash
npm run test:api
```

## Qué incluye esta versión

1. Registro Trial + confirmación de correo (enlace en pantalla en local)
2. Empresas con importación automática del plan RG 49/14
3. Personas (cliente / proveedor)
4. Asientos Debe + Haber
5. Comprobantes y libros IVA
6. Operadores con permisos por módulo (solo el suscriptor los crea)

## Roles

- **Suscriptor:** acceso total; crea empresas y operadores
- **Operador:** según permisos otorgados

## Stack

Next.js · TypeScript · Tailwind · shadcn/ui · Prisma · PostgreSQL

`reference/colossus/` es material de referencia del dominio contable; no forma parte del runtime.
