r"""Inserta costo 2000 PYG en costos_articulos para artículos sin registro.

Uso (PowerShell, desde POS_NAWA con DATABASE_URL cargado):

    .\.venv\Scripts\python.exe .\cargar_costos_articulos_2000.py
"""
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / "pos-nawa.env", override=False, interpolate=False, encoding="utf-8-sig")

import app  # noqa: E402


SQL = (ROOT / "carga_costos_articulos_2000.sql").read_text(encoding="utf-8")


def main():
    with app.connection() as db:
        before = db.execute("""SELECT count(*) AS n FROM articulos a
            WHERE NOT EXISTS (
                SELECT 1 FROM costos_articulos c
                WHERE c.empresa=a.empresa_id AND c.articulo=a.id AND c.unidad=a.unidad
            )""").fetchone()["n"]
        db.execute(SQL)
        after = db.execute("""SELECT count(*) AS n FROM articulos a
            WHERE NOT EXISTS (
                SELECT 1 FROM costos_articulos c
                WHERE c.empresa=a.empresa_id AND c.articulo=a.id AND c.unidad=a.unidad
            )""").fetchone()["n"]
        loaded = db.execute("""SELECT count(*) AS n FROM costos_articulos
            WHERE costo_promedio=2000 AND costo_fifo=2000 AND costo_lifo=2000""").fetchone()["n"]
    print(f"Artículos sin costo antes: {before}")
    print(f"Artículos sin costo después: {after}")
    print(f"Registros con costo 2000 PYG (promedio/fifo/lifo): {loaded}")
    print("Carga de costos iniciales finalizada.")


if __name__ == "__main__":
    main()
