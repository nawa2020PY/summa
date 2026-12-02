r"""Asegura costo 2000 PYG: alta de faltantes y update de costos en 0/NULL.

Uso (PowerShell, desde POS_NAWA):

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
        missing = db.execute("""SELECT count(*) AS n FROM articulos a
            WHERE NOT EXISTS (
                SELECT 1 FROM costos_articulos c
                WHERE c.empresa=a.empresa_id AND c.articulo=a.id AND c.unidad=a.unidad
            )""").fetchone()["n"]
        zero = db.execute("""SELECT count(*) AS n FROM costos_articulos
            WHERE coalesce(costo_actual,0)=0""").fetchone()["n"]
        db.execute(SQL)
        missing_after = db.execute("""SELECT count(*) AS n FROM articulos a
            WHERE NOT EXISTS (
                SELECT 1 FROM costos_articulos c
                WHERE c.empresa=a.empresa_id AND c.articulo=a.id AND c.unidad=a.unidad
            )""").fetchone()["n"]
        zero_after = db.execute("""SELECT count(*) AS n FROM costos_articulos
            WHERE coalesce(costo_actual,0)=0""").fetchone()["n"]
        with_cost = db.execute("""SELECT count(*) AS n FROM costos_articulos
            WHERE coalesce(costo_actual,0)>0""").fetchone()["n"]
        sample = db.execute("""
            SELECT a.codigo, a.nombre, c.costo_actual, s.nombre sucursal
            FROM articulos a
            JOIN sucursales s ON s.empresa=a.empresa_id
            LEFT JOIN costos_articulos c
              ON (c.empresa,c.articulo,c.unidad)=(s.empresa,a.id,a.unidad)
            WHERE a.codigo=%s OR a.nombre ILIKE %s
            ORDER BY a.id, s.id LIMIT 5""", ("1", "%Coca Cola normal Lata%")).fetchall()
    print(f"Sin registro: {missing} → {missing_after}")
    print(f"Con costo 0/NULL: {zero} → {zero_after}")
    print(f"Con costo > 0: {with_cost}")
    for row in sample:
        print(f"Chequeo POS: {row['codigo']} · {row['nombre']} @ {row['sucursal']} → costo={row['costo_actual']}")
    print("Ningún artículo debería quedar sin costo.")


if __name__ == "__main__":
    main()
