"""Modelo de impresión por computadora.

Requiere pos_nawa_pruebas en 5433. Ejecutar:
python -m unittest tests.test_modelo_impresion_computadoras
"""
import os
import re
import time
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class ComputerPrintModelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        stamp = str(int(time.time()))[-6:]
        with application.connection() as db:
            db.execute((Path(__file__).resolve().parents[1]
                        / "migracion_modelo_impresion_computadoras.sql").read_text(encoding="utf-8"))
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'",
                               (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s",
                       (generate_password_hash(PASSWORD), admin))
            branch = db.execute("SELECT id FROM sucursales WHERE empresa=%s ORDER BY id LIMIT 1",
                                (COMPANY,)).fetchone()["id"]
            cls.computer = db.execute("""INSERT INTO computadoras
                (empresa_id,sucursal,codigo,nombre,impresora,papel,modelo_documento,activo)
                VALUES (%s,%s,%s,%s,'RPT001',58,'ticket58',true) RETURNING id""",
                (COMPANY, branch, "PC-T58-" + stamp, "Puesto ticket 58")).fetchone()["id"]
            cls.computer_a4 = db.execute("""INSERT INTO computadoras
                (empresa_id,sucursal,codigo,nombre,impresora,papel,modelo_documento,activo)
                VALUES (%s,%s,%s,%s,'Laser',80,'a4',true) RETURNING id""",
                (COMPANY, branch, "PC-A4-" + stamp, "Puesto A4")).fetchone()["id"]
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("DELETE FROM computadoras WHERE id IN (%s,%s)", (cls.computer, cls.computer_a4))
            db.commit()

    def setUp(self):
        self.client.get("/logout")
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={
            "csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD
        })
        self.assertEqual(response.status_code, 302)

    def test_catalog_shows_model_field(self):
        page = self.client.get(f"/catalogo/computadoras/editar/{self.computer}")
        body = page.get_data(as_text=True)
        self.assertEqual(page.status_code, 200)
        self.assertIn('name="modelo_documento"', body)
        self.assertIn('name="modo_impresion"', body)
        self.assertIn("Ticket térmico · 58 mm", body)
        self.assertIn("Hoja A4", body)
        self.assertIn("Previsualizar y luego imprimir", body)
        self.assertIn("Imprimir al abrir", body)
        self.assertIn("No mostrar pantalla del comprobante", body)
        self.assertIn("CP850", body)
        self.assertIn("Sin acentos", body)

    def test_save_syncs_papel_width(self):
        page = self.client.get(f"/catalogo/computadoras/editar/{self.computer_a4}")
        body = page.get_data(as_text=True)
        token = re.search(r'name="csrf" value="([^"]+)"', body).group(1)
        with application.connection() as db:
            row = db.execute("SELECT * FROM computadoras WHERE id=%s", (self.computer_a4,)).fetchone()
        response = self.client.post(f"/catalogo/computadoras/editar/{self.computer_a4}", data={
            "csrf": token,
            "sucursal": row["sucursal"],
            "codigo": row["codigo"],
            "nombre": row["nombre"],
            "impresora": "Laser",
            "modelo_documento": "ticket58",
            "modo_impresion": "directo",
            "mostrar_comprobante": "no",
            "pagina_codigo_ticket": "cp850",
            "activo": "on",
            "version": row["version"],
        })
        self.assertIn(response.status_code, (302, 303))
        with application.connection() as db:
            saved = db.execute("""SELECT papel,modelo_documento,modo_impresion,mostrar_comprobante,pagina_codigo_ticket
                                  FROM computadoras WHERE id=%s""", (self.computer_a4,)).fetchone()
            self.assertEqual(saved["modelo_documento"], "ticket58")
            self.assertEqual(saved["papel"], 58)
            self.assertEqual(saved["modo_impresion"], "directo")
            self.assertEqual(saved["mostrar_comprobante"], "no")
            self.assertEqual(saved["pagina_codigo_ticket"], "cp850")
            db.execute("""UPDATE computadoras SET modelo_documento='a4', papel=80,
                          modo_impresion='vista_previa', mostrar_comprobante='si',
                          pagina_codigo_ticket='cp850', version=version+1 WHERE id=%s""",
                       (self.computer_a4,))
            db.commit()

    def test_helper_uses_snapshot_model(self):
        with application.app.test_request_context():
            application.g.box = None
            application.g.article_options = False
            application.g.computer_print_model_installed = True
            self.assertEqual(application.sale_document_paper_model({
                "copia_ticket": {"modelo_documento": "ticket58", "papel": 58},
                "sesion": None,
            }), "ticket58")
            self.assertEqual(application.sale_document_paper_model({
                "copia_ticket": {"papel": 80},
                "sesion": None,
            }), "ticket80")

    def test_after_save_url_respects_print_mode(self):
        with application.app.test_request_context():
            application.g.box = None
            application.g.computer_print_model_installed = True
            application.g.computer_show_receipt_installed = True
            preview = application.sale_after_save_url(99, refresh="ventas")
            self.assertIn("/documento/99", preview)
            self.assertNotIn("/comprobante", preview)
            direct = application.sale_after_save_url(99, refresh="ventas", force_receipt=True)
            self.assertIn("/documento/99/comprobante", direct)
            # POS ya no usa sale_after_save_url: vuelve a /pos?guardada=
            application.g.box = {"id": -1}

            original = application.computer_print_settings

            def fake_settings_show():
                return {"modelo_documento": "ticket58", "modo_impresion": "directo",
                        "impresora": "POS-58", "mostrar_comprobante": "si"}

            def fake_settings_hide():
                return {"modelo_documento": "ticket58", "modo_impresion": "directo",
                        "impresora": "POS-58", "mostrar_comprobante": "no"}

            application.computer_print_settings = fake_settings_show
            try:
                self.assertIn("/comprobante", application.sale_after_save_url(77, refresh="ventas"))
                application.computer_print_settings = fake_settings_hide
                hidden = application.sale_after_save_url(77, refresh="ventas", force_receipt=True)
                self.assertIn("/documento/77", hidden)
                self.assertNotIn("/comprobante", hidden)
            finally:
                application.computer_print_settings = original

    def test_pos_redirect_uses_guardada_query(self):
        with application.app.test_request_context():
            target = application.url_for("quick_sale", guardada=1234)
            self.assertEqual(target, "/pos?guardada=1234")
            self.assertEqual(application.url_for("quick_sale"), "/pos")


if __name__ == "__main__":
    unittest.main()
