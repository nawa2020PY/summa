"""POS: decodificación de códigos de balanza Por Peso / Por Importe.

python -m unittest tests.test_pos_balanza_barcode
"""
import hashlib
import os
import secrets
import unittest
from decimal import Decimal
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"
PLU = "00123"


class PosScaleBarcodeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        cls.token = secrets.token_urlsafe(32)
        cls.browser = hashlib.sha256(cls.token.encode()).hexdigest()
        with application.connection() as db:
            db.execute(Path(application.__file__).with_name(
                "migracion_config_balanza.sql").read_text(encoding="utf-8"))
            user = db.execute("""SELECT id,sucursal,usuario FROM usuarios
                WHERE empresa_id=%s AND sucursal IS NOT NULL AND rol='Administrador'
                ORDER BY id LIMIT 1""", (COMPANY,)).fetchone()
            cls.username = user["usuario"]
            cls.branch_id = user["sucursal"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s",
                       (generate_password_hash(PASSWORD), user["id"]))
            box = db.execute("""SELECT c.id FROM cajas c
                JOIN computadoras e ON e.id=c.computadora
                WHERE e.empresa_id=%s AND e.sucursal=%s AND c.activo
                ORDER BY c.id LIMIT 1""", (COMPANY, user["sucursal"])).fetchone()
            cls.box_id = box["id"]
            db.execute("""UPDATE cajas SET navegador_reserva=%s,reservada_en=now(),reservada_por=%s
                          WHERE id=%s""", (cls.browser, cls.username, cls.box_id))
            article = db.execute("""SELECT id FROM articulos
                WHERE empresa_id=%s AND activo ORDER BY id LIMIT 1""", (COMPANY,)).fetchone()
            cls.article_id = article["id"]
            db.execute("UPDATE articulos SET barras=%s, codigo=coalesce(nullif(codigo,''), %s) WHERE id=%s",
                       (PLU, PLU, cls.article_id))
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='peso'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.commit()
            cls.weight_code = "20" + PLU + "01250" + application.ean13_check_digit("20" + PLU + "01250")
            cls.amount_code = "22" + PLU + "15500" + application.ean13_check_digit("22" + PLU + "15500")

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='peso'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.execute("""UPDATE cajas SET navegador_reserva=NULL,reservada_en=NULL,reservada_por=NULL
                          WHERE id=%s AND navegador_reserva=%s""", (cls.box_id, cls.browser))
            db.commit()

    def setUp(self):
        page = self.client.get("/login")
        token = page.get_data(as_text=True).split('name="csrf" value="')[1].split('"')[0]
        self.client.post("/login", data={
            "csrf": token, "empresa": COMPANY, "usuario": self.username, "clave": PASSWORD
        })
        self.client.set_cookie(application.BOX_COOKIE, self.token)
        with application.connection() as db:
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='peso'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.commit()

    def test_parse_weight_and_amount(self):
        weight = application.parse_scale_barcode(self.weight_code, "peso")
        self.assertEqual(weight["plu"], PLU)
        self.assertEqual(weight["cantidad"], Decimal("1.250"))
        amount = application.parse_scale_barcode(self.amount_code, "importe")
        self.assertEqual(amount["plu"], PLU)
        self.assertEqual(amount["importe"], Decimal("15500"))
        # Etiqueta Kretz de ejemplo.
        kretz = application.parse_scale_barcode("2200123155009", "importe")
        self.assertEqual(kretz["plu"], PLU)
        self.assertEqual(kretz["importe"], Decimal("15500"))
        # Etiqueta real con prefijo 25 (Por Peso).
        sample = application.parse_scale_barcode("2511698013008", "peso")
        self.assertEqual(sample["plu"], "11698")
        self.assertEqual(sample["cantidad"], Decimal("1.300"))
        self.assertIsNone(application.parse_scale_barcode("2511698013008", "importe"))

    def test_search_weight_barcode_uses_company_type(self):
        response = self.client.get("/articulos/buscar", query_string={
            "scope": "ventas", "q": self.weight_code, "exacto": "1"
        })
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(len(payload["articulos"]), 1)
        article = payload["articulos"][0]
        self.assertEqual(article["id"], self.article_id)
        self.assertEqual(article["balanza_tipo"], "peso")
        self.assertEqual(article["balanza_cantidad"], "1.250")
        self.assertEqual(article["balanza_plu"], PLU)

    def test_plu_matches_internal_code_or_barcode(self):
        # Solo código interno.
        with application.connection() as db:
            db.execute("UPDATE articulos SET codigo=%s, barras=%s WHERE id=%s",
                       (PLU, "BARRA-DISTINTA", self.article_id))
            db.commit()
        by_code = self.client.get("/articulos/buscar", query_string={
            "scope": "ventas", "q": self.weight_code, "exacto": "1"
        }).get_json()["articulos"]
        self.assertEqual(by_code[0]["id"], self.article_id)
        # Solo código de barras.
        with application.connection() as db:
            db.execute("UPDATE articulos SET codigo=%s, barras=%s WHERE id=%s",
                       ("INT-" + PLU, PLU, self.article_id))
            db.commit()
        by_barcode = self.client.get("/articulos/buscar", query_string={
            "scope": "ventas", "q": self.weight_code, "exacto": "1"
        }).get_json()["articulos"]
        self.assertEqual(by_barcode[0]["id"], self.article_id)
        with application.connection() as db:
            db.execute("UPDATE articulos SET codigo=%s, barras=%s WHERE id=%s",
                       (PLU, PLU, self.article_id))
            db.commit()

    def test_search_amount_barcode_uses_company_type(self):
        with application.connection() as db:
            db.execute("""UPDATE opciones SET venta_tipo_codigo_balanza='importe'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.commit()
        response = self.client.get("/articulos/buscar", query_string={
            "scope": "ventas", "q": self.amount_code, "exacto": "1"
        })
        payload = response.get_json()
        self.assertEqual(len(payload["articulos"]), 1)
        article = payload["articulos"][0]
        self.assertEqual(article["balanza_tipo"], "importe")
        self.assertEqual(article["balanza_importe"], "15500")

    def test_branch_scope_uses_sucursal_type(self):
        with application.connection() as db:
            db.execute("""UPDATE opciones SET venta_config_balanza='sucursal',
                          venta_tipo_codigo_balanza='peso' WHERE empresa_id=%s""", (COMPANY,))
            db.execute("UPDATE sucursales SET tipo_codigo_balanza='importe' WHERE id=%s",
                       (self.branch_id,))
            db.commit()
        response = self.client.get("/articulos/buscar", query_string={
            "scope": "ventas", "q": self.amount_code, "exacto": "1"
        })
        payload = response.get_json()
        self.assertEqual(payload["articulos"][0]["balanza_tipo"], "importe")
        # Con tipo peso a nivel sucursal, el código de importe no decodifica y no encuentra PLU.
        with application.connection() as db:
            db.execute("UPDATE sucursales SET tipo_codigo_balanza='peso' WHERE id=%s",
                       (self.branch_id,))
            db.commit()
        response = self.client.get("/articulos/buscar", query_string={
            "scope": "ventas", "q": self.amount_code, "exacto": "1"
        })
        # No debe devolver balanza_importe; puede quedar vacío o match exacto del EAN completo.
        articles = response.get_json()["articulos"]
        if articles:
            self.assertNotIn("balanza_importe", articles[0])

    def test_pos_script_handles_scale_quantity(self):
        source = (Path(application.__file__).parent / "static" / "pos.js").read_text(encoding="utf-8")
        self.assertIn("scaleQuantity", source)
        self.assertIn("balanza_cantidad", source)
        self.assertIn("balanza_importe", source)


if __name__ == "__main__":
    unittest.main()
