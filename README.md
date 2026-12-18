# SUMMA — guía de arranque local

Contabilidad para Paraguay (plan RG 49/14, asientos, personas, comprobantes, libros IVA).

**Método de trabajo:** desarrollo y prueba **en tu máquina**, sincronizado por **git** (ramas + pull/push). No dependemos de una app publicada en la nube para iterar: el agente (o vos) commitéa y pushea; vos actualizás el repo local y corrés `npm run dev`.

Durante el desarrollo corre en tu equipo y también se puede abrir desde otra computadora de la misma red. La nube se verá cuando la primera versión esté terminada.

---

## 1. Requisitos

Instalá esto **antes** de clonar/abrir el proyecto:

| Herramienta | Versión sugerida | Notas |
|-------------|------------------|--------|
| **Node.js** | 20 o 22 LTS | Incluye `npm`. [nodejs.org](https://nodejs.org/) |
| **PostgreSQL** | **17** | Servicio local en puerto **`5433`** (versión de trabajo del proyecto) |
| **Git** | cualquiera reciente | Para clonar / actualizar el repo |

Comprobá en una terminal:

```bash
node -v
npm -v
psql --version
```

---

## 2. Crear la base de datos PostgreSQL

En `psql` (o pgAdmin), como superusuario (`postgres`):

```sql
CREATE USER summa WITH PASSWORD 'summa_dev';
CREATE DATABASE summa OWNER summa;
GRANT ALL PRIVILEGES ON DATABASE summa TO summa;
```

Si usás otra clave o usuario, anotalos: van en el `.env` del paso 4.

**Windows (pgAdmin):** conectá al servidor local → Databases → Create → Database `summa` → Owner el usuario que creaste.

**Linux (ejemplo):**

```bash
sudo -u postgres psql -c "CREATE USER summa WITH PASSWORD 'summa_dev';"
sudo -u postgres psql -c "CREATE DATABASE summa OWNER summa;"
```

---

## 3. Obtener el código (git local)

Repo Origin: `geraldo-mendoza/summa`.

```bash
git clone https://origin.cursor.com/geraldo-mendoza/summa.git
cd summa
git checkout cursor/summa-primera-version-cbbb
```

Si ya tenés el repo:

```bash
git fetch origin
git checkout cursor/summa-primera-version-cbbb
git pull origin cursor/summa-primera-version-cbbb
```

Rama de trabajo actual del agente: **`cursor/summa-primera-version-cbbb`**. Tras cada entrega: `git pull` en esa rama y volvé a levantar el servidor si hace falta.

Si el remoto viejo apuntaba a `tmp-…`, actualizalo:

```bash
git remote set-url origin https://origin.cursor.com/geraldo-mendoza/summa.git
```

---

## 4. Configurar variables de entorno

En la raíz del proyecto:

```bash
cp .env.example .env
```

**Windows (PowerShell):**

```powershell
Copy-Item .env.example .env
```

Editá `.env` y dejá algo así (ajustá usuario/clave si no usaste `summa` / `summa_dev`):

```env
DATABASE_URL="postgresql://summa:summa_dev@127.0.0.1:5433/summa?schema=public"
SUMMA_SESSION_SECRET="poné-acá-una-cadena-larga-y-aleatoria"
SEED_DEMO_PASSWORD="elegí-una-clave-solo-para-tu-PC"
```

| Variable | Qué es |
|----------|--------|
| `DATABASE_URL` | Conexión a Postgres (usuario, clave, host, puerto, nombre de BD) |
| `SUMMA_SESSION_SECRET` | Secreto para cookies de sesión (en local puede ser cualquier string largo) |
| `SEED_DEMO_PASSWORD` | Clave del usuario demo del seed (**solo local**; sin esto no se crea la cuenta demo) |
| `SUMMA_DNIT_COTIZACIONES_URL` | (Opcional) URL del portal DNIT de cotizaciones. También se puede fijar por empresa en **Empresas → Datos**. |

No subas el archivo `.env` a git (ya está en `.gitignore`).

---

## 5. Instalar dependencias

En la raíz del proyecto:

```bash
npm install
```

Eso también genera el cliente Prisma (`postinstall`).

---

## 6. Crear tablas y datos iniciales

Con Postgres **encendido** y el `.env` correcto:

```bash
npm run db:push
npm run db:seed
```

- `npm run db:push` actualiza el esquema e instala el bloqueo de períodos contables.
- `db:seed` carga planes (Trial, etc.). Con `SEED_DEMO_PASSWORD` también crea/actualiza la cuenta demo y el plan de cuentas de prueba.

Si el seed ya corrió antes, no duplica la empresa demo; sí puede actualizar el hash de la clave demo según tu `.env`.

---

## 7. Levantar el servicio

```bash
npm run dev
```

Abrí el navegador en:

**http://127.0.0.1:8090**

El servidor escucha en todas las interfaces, puerto **8090**. Desde otra computadora de la misma red, abrí `http://IP-DE-ESTA-PC:8090` (por ejemplo `http://192.168.1.20:8090`). En Windows, si no responde, permití el puerto 8090 en el firewall.

### Atajo (Linux / macOS / Git Bash)

```bash
chmod +x scripts/iniciar_summa.sh
./scripts/iniciar_summa.sh
```

Ese script: copia `.env` si falta → `npm install` si falta → `db push` → `seed` → `dev`.

---

## 8. Ingresar

Tras el seed local, si definiste `SEED_DEMO_PASSWORD` en `.env`, ingresá con el correo `demo@summa.py` y esa clave. La clave no se publica en este README.

También podés crear otra cuenta desde **Probar Trial** / **Registro** (solo plan Trial; el enlace de confirmación aparece en pantalla porque en local no hay SMTP).

---

## 9. Qué probar primero

1. **Inicio** — resumen de la empresa demo  
2. **Empresas** — listado / activar  
3. **Plan de cuentas** — ~338 cuentas RG 49/14  
4. **Personas** — cliente y proveedor demo  
5. **Asientos** — alta Debe/Haber  
6. **Libros IVA** — comprobante y consulta  
7. **Operadores** — alta con permisos (solo suscriptor)

---

## 10. Prueba automática (opcional)

Con el servidor ya en marcha (`npm run dev` en otra terminal):

```bash
npm run test:api
```

Debe imprimir: `OK tests aislamiento comprobantes + registro solo Trial`.

---

## Problemas frecuentes

| Síntoma | Qué revisar |
|---------|-------------|
| `Can't reach database server` | Postgres encendido; `DATABASE_URL` (usuario/clave/puerto); firewall local |
| `Authentication failed` | Usuario/clave de Postgres distintos a los del `.env` |
| Puerto en uso | Cambiá el puerto en `package.json` (`-p 8090`) o liberá el 8090 |
| `SUMMA_SESSION_SECRET` | En local hace falta en `.env`; sin eso en producción la app no debe arrancar |
| Página en blanco / error al entrar | Corré de nuevo `npm run db:push` y `npm run db:seed` |

---

## Scripts útiles

| Comando | Acción |
|---------|--------|
| `npm run dev` | Servidor de desarrollo |
| `npm run db:push` | Aplicar esquema |
| `npm run db:seed` | Datos iniciales / demo |
| `npm run test:api` | Pruebas de API (servidor arriba) |
| `npm run build` / `npm start` | Build y modo “producción” local |

---

## Stack

Next.js · TypeScript · Tailwind · shadcn/ui · Prisma · PostgreSQL  

`reference/colossus/` es solo referencia del dominio contable; no se ejecuta con SUMMA.

## Administración de NAWA

El panel se abre desde el mismo formulario de ingreso de SUMMA con una cuenta de plataforma. Usa una sesión propia y requiere una app autenticadora. Las cuentas de suscriptor y operador conservan sus permisos por empresa.

Después de aplicar el esquema, creá el acceso inicial desde una terminal del servidor:

```bash
npm run nawa:admin -- init correo-corporativo@example.com "Administrador NAWA"
```

Usá un correo corporativo que no esté registrado como suscriptor u operador. El comando genera una contraseña temporal con vencimiento de 24 horas y la muestra una sola vez. En el primer acceso, SUMMA solicita una clave nueva y la vinculación de una app autenticadora mediante un código QR o una clave manual. Guardá los códigos de recuperación que se muestran al final.

Para agregar cuentas individuales, usá `add` en lugar de `init`. Para recuperar una cuenta de NAWA desde el servidor, usá `recover` con el correo existente. Esa operación vuelve a emitir una clave temporal, desvincula el autenticador anterior y revoca las sesiones de la cuenta.

### Verificación por correo

En el servidor, configurá `SUMMA_SMTP_HOST`, `SUMMA_SMTP_PORT`, `SUMMA_SMTP_USER`, `SUMMA_SMTP_PASSWORD` y `SUMMA_SMTP_FROM`. El puerto 465 usa TLS directo. En los demás puertos el envío exige STARTTLS. Probá con un suscriptor de prueba antes de elevar el mínimo general. La vinculación inicial de la app de un suscriptor también verifica su correo.

Los planes y medios de pago son configuraciones administrativas. El cobro de suscripciones sigue el flujo manual existente.
