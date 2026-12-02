"""Opciones/Ventas y Sucursal: alcance y tipo de código de balanza.

python -m unittest tests.test_config_balanza
"""
import hashlib
import inspect
import os
import secrets
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
import migraciones
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class ScaleConfigScopeTest(unittest.TestCase):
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
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='peso'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.execute("UPDATE sucursales SET tipo_codigo_balanza='peso' WHERE id=%s", (cls.branch_id,))
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='peso'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.execute("UPDATE sucursales SET tipo_codigo_balanza='peso' WHERE id=%s", (cls.branch_id,))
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

    def tearDown(self):
        with application.connection() as db:
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='peso'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.execute("UPDATE sucursales SET tipo_codigo_balanza='peso' WHERE id=%s", (self.branch_id,))
            db.commit()

    def test_migration_tracked_and_helpers(self):
        self.assertTrue(migraciones.is_tracked("actualizar-config-balanza"))
        source = inspect.getsource(application.article_options)
        self.assertIn("venta_config_balanza", source)
        self.assertIn("venta_tipo_codigo_balanza", source)
        with application.connection() as db:
            for table, column in (
                ("opciones", "venta_config_balanza"),
                ("opciones", "venta_tipo_codigo_balanza"),
                ("sucursales", "tipo_codigo_balanza"),
            ):
                column_row = db.execute("""SELECT 1 FROM information_schema.columns
                    WHERE table_schema='public' AND table_name=%s AND column_name=%s""",
                                        (table, column)).fetchone()
                self.assertIsNotNone(column_row, msg=f"{table}.{column}")

    def test_options_ventas_shows_scale_fields(self):
        page = self.client.get("/configuracion/opciones?pestana=ventas").get_data(as_text=True)
        self.assertIn('name="venta_config_balanza"', page)
        self.assertIn('name="venta_tipo_codigo_balanza"', page)
        self.assertIn("Configuración de balanza", page)
        self.assertIn("Tipo de código de balanza", page)
        self.assertIn("Por Peso", page)
        self.assertIn("Por Importe", page)

    def test_effective_type_follows_scope(self):
        with application.connection() as db:
            db.execute("""UPDATE opciones
                          SET venta_config_balanza='empresa', venta_tipo_codigo_balanza='importe'
                          WHERE empresa_id=%s""", (COMPANY,))
            db.execute("UPDATE sucursales SET tipo_codigo_balanza='peso' WHERE id=%s", (self.branch_id,))
            db.commit()
        with application.app.test_request_context("/"):
            application.g.article_options = True
            application.g.user = {"empresa": COMPANY, "sucursal": self.branch_id}
            with application.connection() as db:
                application.g.db = db
                self.assertEqual(application.sale_scale_barcode_type(), "importe")
                db.execute("""UPDATE opciones SET venta_config_balanza='sucursal'
                              WHERE empresa_id=%s""", (COMPANY,))
                db.execute("""UPDATE sucursales SET tipo_codigo_balanza='importe'
                              WHERE id=%s""", (self.branch_id,))
                self.assertEqual(application.sale_scale_barcode_type(self.branch_id), "importe")
                db.execute("""UPDATE sucursales SET tipo_codigo_balanza='peso'
                              WHERE id=%s""", (self.branch_id,))
                self.assertEqual(application.sale_scale_barcode_type(self.branch_id), "peso")

    def test_branch_form_exposes_barcode_type(self):
        page = self.client.get(f"/catalogo/sucursales/vista/{self.branch_id}").get_data(as_text=True)
        self.assertIn("Tipo de código de balanza", page)
        edit = self.client.get(f"/catalogo/sucursales/editar/{self.branch_id}").get_data(as_text=True)
        self.assertIn('name="tipo_codigo_balanza"', edit)
        self.assertIn("Por Peso", edit)
        self.assertIn("Por Importe", edit)


if __name__ == "__main__":
    unittest.main()
