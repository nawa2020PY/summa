"""Registro de migraciones aplicadas.

Cada comando de actualización registra su nombre en `esquema_migraciones` cuando termina bien.
Así se puede saber qué migraciones tiene cada base sin leer su estructura.
"""
import functools
import getpass
import os

import click

TRACKED_PREFIXES = ("actualizar", "cargar-", "ajustar-", "migrar-", "activar-")
TRACKED_NAMES = {"configurar-administracion-general"}
LEGACY_ONLY = {"actualizar"}

CREATE_TABLE = """
CREATE TABLE IF NOT EXISTS public.esquema_migraciones (
 comando text PRIMARY KEY,
 origen text NOT NULL CHECK (origen IN ('ejecutada','linea_base')),
 primera_vez timestamptz NOT NULL DEFAULT now(),
 ultima_vez timestamptz NOT NULL DEFAULT now(),
 ejecuciones integer NOT NULL DEFAULT 1,
 aplicada_por text
)
"""


def is_tracked(name):
    return name not in LEGACY_ONLY and (name in TRACKED_NAMES or name.startswith(TRACKED_PREFIXES))


def operator():
    try:
        return os.environ.get("USERNAME") or getpass.getuser()
    except Exception:
        return None


def record(connection, name):
    with connection() as db:
        db.execute(CREATE_TABLE)
        db.execute("""INSERT INTO public.esquema_migraciones(comando,origen,aplicada_por)
            VALUES(%s,'ejecutada',%s)
            ON CONFLICT (comando) DO UPDATE SET ultima_vez=now(),
                ejecuciones=public.esquema_migraciones.ejecuciones+1,
                origen='ejecutada',aplicada_por=excluded.aplicada_por""", (name, operator()))


def install(app, connection):
    tracked = sorted(name for name in app.cli.commands if is_tracked(name))

    for name in tracked:
        command = app.cli.commands[name]
        original = command.callback

        def wrap(original, name):
            @functools.wraps(original)
            def tracked_callback(*args, **kwargs):
                result = original(*args, **kwargs)
                try:
                    record(connection, name)
                except Exception as exc:
                    click.echo(f"Aviso: no se pudo registrar la migración {name}: {exc}", err=True)
                return result
            return tracked_callback

        command.callback = wrap(original, name)

    @app.cli.command("estado-migraciones")
    @click.option("--pendientes", is_flag=True, help="Muestra solo las migraciones sin registro.")
    def migration_status(pendientes):
        """Lista las migraciones registradas y las que aún no tienen registro."""
        with connection() as db:
            db.execute(CREATE_TABLE)
            done = {row["comando"]: row for row in db.execute(
                "SELECT comando,origen,ultima_vez,ejecuciones FROM public.esquema_migraciones").fetchall()}
        missing = [name for name in tracked if name not in done]
        if not pendientes:
            for name in tracked:
                if name in done:
                    row = done[name]
                    click.echo(f"[x] {name}  ({row['origen']}, {row['ultima_vez']:%Y-%m-%d %H:%M}, {row['ejecuciones']} vez/veces)")
        for name in missing:
            click.echo(f"[ ] {name}")
        click.echo(f"{len(tracked) - len(missing)} registradas, {len(missing)} sin registro.")
        unknown = sorted(set(done) - set(tracked))
        if unknown:
            click.echo("Registradas que ya no existen como comando: " + ", ".join(unknown))

    @app.cli.command("registrar-linea-base")
    @click.option("--excepto", multiple=True, help="Comando que NO está aplicado en esta base. Se puede repetir.")
    @click.option("--confirmar", is_flag=True, help="Guarda el registro. Sin esta opción solo muestra el resultado.")
    def migration_baseline(excepto, confirmar):
        """Marca como aplicadas las migraciones sin registro de una base que ya está al día."""
        unknown = [name for name in excepto if name not in tracked]
        if unknown:
            raise click.ClickException("Comando desconocido en --excepto: " + ", ".join(unknown))
        with connection() as db:
            db.execute(CREATE_TABLE)
            done = {row["comando"] for row in db.execute("SELECT comando FROM public.esquema_migraciones").fetchall()}
            marked = [name for name in tracked if name not in done and name not in excepto]
            for name in marked:
                click.echo(("Registrar: " if confirmar else "Se registraría: ") + name)
                if confirmar:
                    db.execute("""INSERT INTO public.esquema_migraciones(comando,origen,aplicada_por)
                        VALUES(%s,'linea_base',%s)""", (name, operator()))
            if not confirmar:
                db.rollback()
        click.echo(f"{len(marked)} migraciones " + ("registradas." if confirmar else "para registrar. Agregá --confirmar para guardarlas."))
