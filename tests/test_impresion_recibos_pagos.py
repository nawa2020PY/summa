"""Impresión A4 de recibos de venta y pagos a proveedores.

Requiere pos_nawa_pruebas en 5433. Ejecutar:
python -m unittest tests.test_impresion_recibos_pagos
"""
import json
import os
import re
import time
import unittest
from datetime import date
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class VoucherPrintTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        stamp = str(int(time.time()))[-6:]
        cls.stamp = stamp
        with application.connection() as db:
            if not db.execute("SELECT to_regclass('public.recibos_venta') IS NOT NULL AS ok").fetchone()["ok"]:
                raise unittest.SkipTest("Falta recibos_venta")
            if not db.execute("SELECT to_regclass('public.pagos_proveedores') IS NOT NULL AS ok").fetchone()["ok"]:
                raise unittest.SkipTest("Falta pagos_proveedores")
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (generate_password_hash(PASSWORD), admin))
            cls.branch = db.execute("SELECT id FROM sucursales WHERE empresa=%s ORDER BY id LIMIT 1", (COMPANY,)).fetchone()["id"]
            cls.pyg = db.execute("SELECT id FROM monedas WHERE codigo='PYG'").fetchone()["id"]
            cls.client_id = db.execute("SELECT id FROM clientes WHERE activo ORDER BY id LIMIT 1").fetchone()["id"]
            cls.supplier = db.execute("SELECT id FROM proveedores WHERE activo ORDER BY id LIMIT 1").fetchone()["id"]
            cls.payment_type = db.execute("""SELECT t.id FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
                WHERE t.activo AND m.activo AND t.moneda=%s ORDER BY t.id LIMIT 1""", (cls.pyg,)).fetchone()["id"]
            apps = json.dumps([{
                "tasa": "1", "cuota": None, "saldo": "100000.00", "moneda": "PYG",
                "numero": "001-001-0009999", "cobrado": "100000", "pagado": "100000",
                "factura": 1, "aplicado": "100000.00", "decimales": 0, "moneda_id": cls.pyg,
                "vencimiento": "2026-12-31",
            }])
            pays = json.dumps([{
                "cheque": None, "importe": "100000", "tipo_pago": cls.payment_type, "referencia": "Ref demo",
            }])
            cls.receipt = db.execute("""INSERT INTO recibos_venta
                (empresa_id,fecha,sucursal,cliente,moneda,referencia,importe,aplicaciones,pagos,
                 tasa_local,tasa_secundaria,estado,cobrador,creado_por)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,1,1,'aprobado','admin','admin')
                RETURNING id""",
                (COMPANY, date(2026, 12, 1), cls.branch, cls.client_id, cls.pyg,
                 "RV-PRINT-" + stamp, Decimal("100000"), apps, pays)).fetchone()["id"]
            cls.payment = db.execute("""INSERT INTO pagos_proveedores
                (empresa_id,fecha,sucursal,proveedor,moneda,referencia,importe,aplicaciones,pagos,
                 tasa_local,tasa_secundaria,estado,pagador,creado_por)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,1,1,'aprobado','admin','admin')
                RETURNING id""",
                (COMPANY, date(2026, 12, 1), cls.branch, cls.supplier, cls.pyg,
                 "PP-PRINT-" + stamp, Decimal("100000"), apps, pays)).fetchone()["id"]
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("DELETE FROM recibos_venta WHERE id=%s", (cls.receipt,))
            db.execute("DELETE FROM pagos_proveedores WHERE id=%s", (cls.payment,))
            db.commit()

    def setUp(self):
        self.client.get("/logout")
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={
            "csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD
        })
        self.assertEqual(response.status_code, 302)

    def test_sales_receipt_print_a4(self):
        printed = self.client.get(f"/ventas/recibos/{self.receipt}/imprimir")
        self.assertEqual(printed.status_code, 200)
        body = printed.get_data(as_text=True)
        self.assertIn("size: A4", body)
        self.assertIn("Recibo de venta", body)
        self.assertIn(f"N.º {self.receipt}", body)
        self.assertIn("001-001-0009999", body)
        self.assertIn("Ref demo", body)
        self.assertIn("Imprimir A4", body)
        form = self.client.get(f"/ventas/recibos/{self.receipt}")
        self.assertIn(f"/ventas/recibos/{self.receipt}/imprimir", form.get_data(as_text=True))

    def test_supplier_payment_print_a4(self):
        printed = self.client.get(f"/finanzas/pagos-proveedores/{self.payment}/imprimir")
        self.assertEqual(printed.status_code, 200)
        body = printed.get_data(as_text=True)
        self.assertIn("size: A4", body)
        self.assertIn("Pago a proveedor", body)
        self.assertIn(f"N.º {self.payment}", body)
        self.assertIn("001-001-0009999", body)
        self.assertIn("GUARANÍES", body.upper())
        self.assertIn("Recibí conforme", body)
        self.assertIn("Firma", body)
        self.assertIn("Aclaración", body)
        self.assertIn("C.I. Nº", body)
        form = self.client.get(f"/finanzas/pagos-proveedores/{self.payment}")
        self.assertIn(f"/finanzas/pagos-proveedores/{self.payment}/imprimir", form.get_data(as_text=True))
        receipt_print = self.client.get(f"/ventas/recibos/{self.receipt}/imprimir").get_data(as_text=True)
        self.assertNotIn("Recibí conforme", receipt_print)


if __name__ == "__main__":
    unittest.main()
