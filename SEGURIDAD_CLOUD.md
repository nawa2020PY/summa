# Seguridad de Colossus en servidor cloud

Colossus puede correr en LAN (Windows) o en un servidor cloud detrás de HTTPS.
Este documento resume la postura mínima para **production**.

## Principios

1. **Secretos fuera del árbol de la app.** En cloud, `DATABASE_URL`, `DATABASE_URL_APP` y `POS_SECRET` se inyectan como secretos del entorno (systemd, Docker/Kubernetes secrets, panel del proveedor). No despliegues `pos-nawa.env` en el servidor.
2. **HTTPS terminado en el proxy.** Nginx, Caddy, ALB o Cloudflare terminan TLS; la app recibe `POS_HTTPS=1` y confía en `X-Forwarded-*` (ProxyFix).
3. **TLS hacia PostgreSQL.** Con `POS_ENV=production` se agrega `sslmode=require` salvo que indiques `POS_DB_SSL=disable`.
4. **Roles mínimos.** Migraciones con `DATABASE_URL` (dueño). Tráfico web con `DATABASE_URL_APP` (sin DDL).
5. **Actualizaciones sin pisar secretos.** El ZIP de entrega **nunca** incluye `pos-nawa.env`.

## Variables de entorno (production)

| Variable | Obligatorio | Uso |
|---|---|---|
| `POS_ENV=production` | Sí | Activa validaciones y ProxyFix |
| `POS_SECRET` | Sí (≥ 32 chars) | Firma de cookies/sesión |
| `POS_HTTPS=1` | Sí | Cookies Secure + HSTS |
| `DATABASE_URL` | Sí | Migraciones / dueño |
| `DATABASE_URL_APP` | Multiempresa | Rol operativo web |
| `POS_DB_SSL` | No (`require` default) | `require`, `verify-full` o `disable` |
| `POS_REQUIRE_ENV_SECRETS=1` | Recomendado en cloud | Falla si se cargó `pos-nawa.env` |

## Arranque ejemplo (Linux + proxy)

```bash
export POS_ENV=production
export POS_HTTPS=1
export POS_REQUIRE_ENV_SECRETS=1
export POS_SECRET="$(openssl rand -hex 32)"
export DATABASE_URL="host=db.interno port=5432 dbname=pos_nawa user=pos_nawa password=… sslmode=require"
export DATABASE_URL_APP="host=db.interno port=5432 dbname=pos_nawa user=pos_nawa_web password=… sslmode=require"
.venv/bin/waitress-serve --listen=127.0.0.1:8080 app:app
```

El proxy público apunta a `127.0.0.1:8080` con HTTPS. Waitress **no** se expone a Internet directamente.

## Controles que aplica la app en production

- Rechazo de arranque si falta `POS_SECRET` fuerte o `POS_HTTPS`.
- Cookies de sesión `HttpOnly` + `Secure` + `SameSite=Lax`.
- Cabeceras: `HSTS`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `CSP` básica.
- `ProxyFix` para esquema/host correctos detrás del reverse proxy.
- Endurecimiento de DSN PostgreSQL con `sslmode`.

## Checklist previo a go-live

- [ ] Secretos solo en el gestor del hosting (no en git ni ZIP)
- [ ] `POS_ENV=production` y arranque validado
- [ ] HTTPS válido en el dominio público
- [ ] PostgreSQL con TLS y usuario web sin privilegios de dueño
- [ ] Backups cifrados y acceso acotado al volumen de la app
- [ ] Actualizaciones: conservar secretos; ZIP sin `pos-nawa.env`
- [ ] Firewall: solo proxy → app; app → DB

## LAN / desarrollo

Sin `POS_ENV` (o `development`) el comportamiento actual de Windows/LAN se mantiene: podés usar `pos-nawa.env` local y HTTP en `127.0.0.1`.
