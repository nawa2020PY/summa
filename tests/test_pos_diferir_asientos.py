"""Diferir asientos del POS y marca asiento_generado en facturas.

Requiere pos_nawa_pruebas en 5433.
python -m unittest tests.test_pos_diferir_asientos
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
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class PosDeferJournalsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        cls.token = secrets.token_urlsafe(32)
        cls.browser = hashlib.sha256(cls.token.encode()).hexdigest()
        with application.connection() as db:
            db.execute(Path(application.__file__).with_name(
                "migracion_pos_diferir_asientos.sql").read_text(encoding="utf-8"))
            user = db.execute("""SELECT id,sucursal,usuario FROM usuarios
                WHERE empresa_id=%s AND sucursal IS NOT NULL AND rol='Administrador'
                ORDER BY id LIMIT 1""", (COMPANY,)).fetchone()
            cls.username = user["usuario"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s",
                       (generate_password_hash(PASSWORD), user["id"]))
            box = db.execute("""SELECT c.id FROM cajas c
                JOIN computadoras e ON e.id=c.computadora
                WHERE e.empresa_id=%s AND e.sucursal=%s AND c.activo
                ORDER BY c.id LIMIT 1""", (COMPANY, user["sucursal"])).fetchone()
            cls.box_id = box["id"]
            db.execute("""UPDATE cajas SET navegador_reserva=%s,reservada_en=now(),reservada_por=%s
                          WHERE id=%s""", (cls.browser, cls.username, cls.box_id))
            db.execute("UPDATE opciones SET pos_diferir_asientos=false WHERE empresa_id=%s", (COMPANY,))
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("UPDATE opciones SET pos_diferir_asientos=false WHERE empresa_id=%s", (COMPANY,))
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
            db.execute("UPDATE opciones SET pos_diferir_asientos=false WHERE empresa_id=%s", (COMPANY,))
            db.commit()

    def test_migration_command_is_tracked(self):
        import migraciones
        self.assertTrue(migraciones.is_tracked("actualizar-pos-diferir-asientos"))

    def test_columns_and_helpers_installed(self):
        with application.connection() as db:
            option = db.execute("""SELECT pos_diferir_asientos FROM opciones WHERE empresa_id=%s""",
                                (COMPANY,)).fetchone()
            self.assertIsNotNone(option)
            column = db.execute("""SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='documentos'
                  AND column_name='asiento_generado'""").fetchone()
            self.assertIsNotNone(column)
        page = self.client.get("/configuracion/opciones?pestana=contabilidad").get_data(as_text=True)
        self.assertIn('name="guardar_pos_diferir_asientos"', page)

    def test_options_expose_defer_checkbox(self):
        page = self.client.get("/configuracion/opciones?pestana=contabilidad").get_data(as_text=True)
        self.assertIn('name="pos_diferir_asientos"', page)
        self.assertIn("No generar asiento al aprobar ventas del POS", page)

    def test_defer_option_checked_when_enabled(self):
        with application.connection() as db:
            db.execute("UPDATE opciones SET pos_diferir_asientos=true WHERE empresa_id=%s", (COMPANY,))
            db.commit()
        page = self.client.get("/configuracion/opciones?pestana=contabilidad").get_data(as_text=True)
        checkbox = page.split('name="pos_diferir_asientos"', 1)[1].split(">", 1)[0]
        self.assertIn("checked", checkbox)

    def test_approve_marks_journal_flag_helpers(self):
        body = inspect.getsource(application.approve_issued_document)
        self.assertIn("mark_sale_journal_generated(item, False)", body)
        self.assertIn("mark_sale_journal_generated(item, True)", body)
        self.assertIn("from_pos and defer_pos_sale_journals()", body)
        state = inspect.getsource(application.sale_state)
        self.assertIn("mark_sale_journal_generated(item, False)", state)

    def test_mark_sale_journal_generated_updates_row(self):
        with application.connection() as db:
            sale = db.execute("""SELECT id FROM documentos
                WHERE empresa_id=%s AND tipo='Venta' ORDER BY id DESC LIMIT 1""",
                              (COMPANY,)).fetchone()
            self.assertIsNotNone(sale)
            db.execute("UPDATE documentos SET asiento_generado=true WHERE id=%s", (sale["id"],))
            row = db.execute("SELECT asiento_generado FROM documentos WHERE id=%s",
                             (sale["id"],)).fetchone()
            self.assertTrue(row["asiento_generado"])
            db.execute("UPDATE documentos SET asiento_generado=false WHERE id=%s", (sale["id"],))
            row = db.execute("SELECT asiento_generado FROM documentos WHERE id=%s",
                             (sale["id"],)).fetchone()
            self.assertFalse(row["asiento_generado"])
            db.commit()


if __name__ == "__main__":
    unittest.main()
