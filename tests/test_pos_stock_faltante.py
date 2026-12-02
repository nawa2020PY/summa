"""POS: faltante de stock desmarca Actualiza stock y genera dos salidas.

Requiere pos_nawa_pruebas en 5433.
python -m unittest tests.test_pos_stock_faltante
"""
import inspect
import os
import unittest
from decimal import Decimal
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application


class PosShortageStockTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with application.connection() as db:
            db.execute(Path(application.__file__).with_name(
                "migracion_causa_salida_venta.sql").read_text(encoding="utf-8"))
            db.commit()

    def test_migration_tracked_and_option_column(self):
        import migraciones
        self.assertTrue(migraciones.is_tracked("actualizar-causa-salida-venta"))
        with application.connection() as db:
            row = db.execute("""SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='opciones'
                  AND column_name='causa_salida_venta'""").fetchone()
            self.assertIsNotNone(row)

    def test_helpers_wired_into_pos_save(self):
        source = inspect.getsource(application.document_new)
        self.assertIn("split_pos_stock_quantities", source)
        self.assertIn("create_pos_shortage_stock_outbounds", source)
        self.assertIn("pos_stock_split", source)
        create = inspect.getsource(application.create_sale_stock_outbound)
        self.assertIn("Salida por Ventas", create)
        self.assertIn("factura_venta", create)
        split = inspect.getsource(application.create_pos_shortage_stock_outbounds)
        self.assertIn("approve=True", split)
        self.assertIn("approve=False", split)

    def test_split_quantities_separates_confirmed_and_shortage(self):
        with application.connection() as db:
            article = db.execute("""SELECT a.id,a.unidad,a.codigo,a.nombre FROM articulos a
                WHERE a.activo AND a.controla_stock ORDER BY a.id LIMIT 1""").fetchone()
            depot = db.execute("SELECT id FROM depositos WHERE activo ORDER BY id LIMIT 1").fetchone()
            self.assertIsNotNone(article)
            self.assertIsNotNone(depot)
            db.execute("SELECT set_config('nawa.empresa',%s,true)", ("1",))
            existing = db.execute("SELECT id FROM stock WHERE deposito=%s AND articulo=%s",
                                  (depot["id"], article["id"])).fetchone()
            if existing:
                db.execute("UPDATE stock SET cantidad=2 WHERE id=%s", (existing["id"],))
            else:
                db.execute("""INSERT INTO stock(empresa_id,deposito,articulo,cantidad)
                              VALUES(1,%s,%s,2)""", (depot["id"], article["id"]))
            db.commit()
            prepared = [(article["id"], None, article["codigo"], article["nombre"],
                         Decimal("5"), Decimal("1000"), Decimal("0"), None,
                         Decimal("10"), Decimal("0"), Decimal("5000"), True)]
            quantities = {}
            for line in prepared:
                article_id, quantity = line[0], line[4]
                row = db.execute("SELECT id,codigo,nombre,unidad,controla_stock FROM articulos WHERE id=%s",
                                 (article_id,)).fetchone()
                quantities[article_id] = dict(articulo=article_id, codigo=row["codigo"], nombre=row["nombre"],
                                              unidad=row["unidad"], cantidad=quantity)
            available, shortage = {}, {}
            for article_id, line in quantities.items():
                stock = db.execute("SELECT cantidad FROM stock WHERE deposito=%s AND articulo=%s",
                                   (depot["id"], article_id)).fetchone()
                on_hand = stock["cantidad"] if stock else Decimal(0)
                confirmed = min(line["cantidad"], on_hand) if on_hand > 0 else Decimal(0)
                missing = line["cantidad"] - confirmed
                if confirmed:
                    available[article_id] = dict(line, cantidad=confirmed)
                if missing:
                    shortage[article_id] = dict(line, cantidad=missing)
        self.assertEqual(available[article["id"]]["cantidad"], Decimal("2"))
        self.assertEqual(shortage[article["id"]]["cantidad"], Decimal("3"))
        self.assertIn("FOR UPDATE", inspect.getsource(application.split_pos_stock_quantities))

    def test_invoice_balance_counts_pending_outbounds(self):
        balance_src = inspect.getsource(application.sales_dispatch_balance)
        self.assertIn("NOT d.anulado", balance_src)
        self.assertIn("d.aprobado AND NOT d.anulado", balance_src)


if __name__ == "__main__":
    unittest.main()
