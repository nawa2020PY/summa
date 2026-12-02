"""Aplica las migraciones POS UX sin depender del CLI de Flask.

Uso (PowerShell, desde la carpeta POS_NAWA con DATABASE_URL cargado):

    .\.venv\Scripts\python.exe .\\actualizar_pos_ux.py
"""
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / "pos-nawa.env", override=False, interpolate=False, encoding="utf-8-sig")

import app  # noqa: E402  (carga connection / migraciones con el .env ya leído)


SCRIPTS = (
    ("actualizar-tipos-pago-pos", "migracion_tipos_pago_pos.sql",
     "Tipos de Pago: opción Mostrar en factura POS instalada."),
    ("actualizar-pos-diferir-asientos", "migracion_pos_diferir_asientos.sql",
     "Diferir asientos POS e indicador asiento_generado instalados."),
    ("actualizar-causa-salida-venta", "migracion_causa_salida_venta.sql",
     "Causa Salida por Venta instalada en Opciones → Stock."),
)


def main():
    missing = [name for _cmd, name, _msg in SCRIPTS if not (ROOT / name).is_file()]
    if missing:
        raise SystemExit("Faltan archivos SQL en esta carpeta: " + ", ".join(missing))

    with app.connection() as db:
        for _cmd, filename, message in SCRIPTS:
            db.execute((ROOT / filename).read_text(encoding="utf-8"))
            print(message)

    try:
        from migraciones import record
        for cmd, _filename, _message in SCRIPTS:
            record(app.connection, cmd)
        record(app.connection, "actualizar-pos-ux")
    except Exception as exc:
        print(f"Aviso: no se pudo registrar migraciones: {exc}")

    print("Actualización POS UX completa (tipos de pago, asientos y stock).")


if __name__ == "__main__":
    main()
