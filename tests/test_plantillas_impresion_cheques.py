"""Diseñador e impresión de cheques propios.

Requiere pos_nawa_pruebas en 5433 con actualizar-plantillas-impresion-cheques y
actualizar-historia. Ejecutar: python -m unittest tests.test_plantillas_impresion_cheques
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


class ChequePrintTemplateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        stamp = str(int(time.time()))[-6:]
        cls.stamp = stamp
        with application.connection() as db:
            if not db.execute("SELECT to_regclass('public.plantillas_impresion_cheques') IS NOT NULL AS ok").fetchone()["ok"]:
                raise unittest.SkipTest("Ejecutá actualizar-plantillas-impresion-cheques")
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (generate_password_hash(PASSWORD), admin))
            cls.pyg = db.execute("SELECT id FROM monedas WHERE codigo='PYG'").fetchone()["id"]
            cls.account = db.execute("""INSERT INTO cuentas_bancarias
                (empresa_id,banco,moneda,nombre,numero_cuenta,tipo_cuenta,activo)
                VALUES(%s,10,%s,'Plantilla impresión',%s,'Corriente',true) RETURNING id""",
                (COMPANY, cls.pyg, "PRT-" + stamp)).fetchone()["id"]
            cls.book = db.execute("""INSERT INTO chequeras
                (empresa_id,cuenta_bancaria,nombre,tipo_cheque,numero_inicial,numero_final,estado_generacion)
                VALUES(%s,%s,'Chequera plantilla','Al día',880001,880010,'aprobado') RETURNING id""",
                (COMPANY, cls.account)).fetchone()["id"]
            cls.book_deferred = db.execute("""INSERT INTO chequeras
                (empresa_id,cuenta_bancaria,nombre,tipo_cheque,numero_inicial,numero_final,estado_generacion)
                VALUES(%s,%s,'Chequera diferida','Diferido',880101,880110,'aprobado') RETURNING id""",
                (COMPANY, cls.account)).fetchone()["id"]
            cls.cheque = db.execute("""INSERT INTO cheques_propios
                (empresa_id,chequera,numero_cheque,cuenta_bancaria,banco,moneda,tipo_cheque,estado,monto,
                 fecha_emision,fecha_vencimiento,nombre_receptor,creado_por)
                VALUES(%s,%s,880001,%s,10,%s,'Al día','En Chequera',%s,%s,%s,'Receptor Demo','admin')
                RETURNING id""",
                (COMPANY, cls.book, cls.account, cls.pyg, Decimal("250000"),
                 date(2026, 12, 1), date(2026, 12, 15))).fetchone()["id"]
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("DELETE FROM plantillas_impresion_cheques WHERE chequera IN (%s,%s)",
                       (cls.book, cls.book_deferred))
            db.execute("DELETE FROM cheques_propios WHERE id=%s", (cls.cheque,))
            db.execute("DELETE FROM chequeras WHERE id IN (%s,%s)", (cls.book, cls.book_deferred))
            db.execute("DELETE FROM cuentas_bancarias WHERE id=%s", (cls.account,))
            db.commit()

    def setUp(self):
        with application.connection() as db:
            db.execute("DELETE FROM plantillas_impresion_cheques WHERE chequera IN (%s,%s)",
                       (self.book, self.book_deferred))
            db.commit()
        self.client.get("/logout")
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={
            "csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD
        })
        self.assertEqual(response.status_code, 302)

    def form(self, path):
        page = self.client.get(path)
        text = page.get_data(as_text=True)
        token = re.search(r'name="csrf" value="([^"]+)"', text).group(1)
        version = re.search(r'name="version" value="(\d+)"', text)
        return page, text, token, version.group(1) if version else "1"

    def test_designer_page_and_default_fields(self):
        page, text, _token, version = self.form(f"/finanzas/chequeras/{self.book}/plantilla-impresion")
        self.assertEqual(page.status_code, 200)
        self.assertIn("Plantilla de impresión", text)
        self.assertIn("data-cheque-paper", text)
        self.assertIn("Modelo al día", text)
        self.assertIn("Modelo diferido", text)
        self.assertIn("beneficiario", text)
        self.assertIn('value="175"', text)
        self.assertIn('value="76"', text)
        self.assertIn("talon_mm", text)
        self.assertIn("Talón", text)
        self.assertIn("fecha_emision_dia", text)
        self.assertNotIn("fecha_vencimiento_dia", text.split('data-template-fields')[1].split('>')[0])
        self.assertEqual(version, "1")

    def test_deferred_model_default_fields(self):
        page, text, _token, _version = self.form(f"/finanzas/chequeras/{self.book_deferred}/plantilla-impresion")
        self.assertEqual(page.status_code, 200)
        fields_attr = text.split('data-template-fields')[1].split('>')[0]
        self.assertIn("fecha_vencimiento_dia", fields_attr)
        self.assertIn("fecha_emision_dia", fields_attr)
        self.assertIn("beneficiario", fields_attr)
        self.assertIn("talon_fecha_pago", fields_attr)
        self.assertIn("talon_beneficiario", fields_attr)
        self.assertIn('data-cheque-kind="Diferido"', text)

    def test_save_template_and_print_cheque(self):
        _page, _text, token, version = self.form(f"/finanzas/chequeras/{self.book}/plantilla-impresion")
        fields = [
            {"clave": "beneficiario", "x": 25, "y": 30, "ancho": 100, "fuente": 12, "alineacion": "left"},
            {"clave": "monto", "x": 140, "y": 30, "ancho": 28, "fuente": 12, "alineacion": "right"},
            {"clave": "monto_letras", "x": 20, "y": 45, "ancho": 150, "fuente": 9, "alineacion": "left"},
        ]
        response = self.client.post(
            f"/finanzas/chequeras/{self.book}/plantilla-impresion",
            data={
                "csrf": token,
                "version": version,
                "talon_mm": "45",
                "ancho_mm": "175.5",
                "alto_mm": "82",
                "campos": json.dumps(fields),
            },
            follow_redirects=True,
        )
        self.assertEqual(response.status_code, 200)
        self.assertIn("Plantilla de impresión guardada", response.get_data(as_text=True))
        with application.connection() as db:
            row = db.execute(
                "SELECT ancho_mm,alto_mm,campos,version FROM plantillas_impresion_cheques WHERE chequera=%s",
                (self.book,),
            ).fetchone()
        self.assertEqual(row["version"], 1)
        self.assertEqual(float(row["ancho_mm"]), 175.5)
        self.assertEqual(len(row["campos"]), 3)

        printed = self.client.get(f"/finanzas/cheques-propios/{self.cheque}/imprimir")
        body = printed.get_data(as_text=True)
        self.assertEqual(printed.status_code, 200)
        self.assertIn("RECEPTOR DEMO", body)
        self.assertIn("**250.000.-", body)
        self.assertIn("220.50mm", body)
        self.assertIn("left:25.0mm", body)

    def test_rejects_unknown_field_and_stale_version(self):
        _page, _text, token, version = self.form(f"/finanzas/chequeras/{self.book}/plantilla-impresion")
        bad = self.client.post(
            f"/finanzas/chequeras/{self.book}/plantilla-impresion",
            data={
                "csrf": token,
                "version": version,
                "talon_mm": "45",
                "ancho_mm": "180",
                "alto_mm": "85",
                "campos": json.dumps([{"clave": "fantasma", "x": 1, "y": 1, "ancho": 10, "fuente": 10, "alineacion": "left"}]),
            },
        )
        self.assertEqual(bad.status_code, 400)

        ok_fields = [{"clave": "monto", "x": 10, "y": 10, "ancho": 20, "fuente": 10, "alineacion": "right"}]
        first = self.client.post(
            f"/finanzas/chequeras/{self.book}/plantilla-impresion",
            data={"csrf": token, "version": version, "talon_mm": "45", "ancho_mm": "180", "alto_mm": "85", "campos": json.dumps(ok_fields)},
            follow_redirects=True,
        )
        self.assertEqual(first.status_code, 200)
        _page2, _text2, token2, version2 = self.form(f"/finanzas/chequeras/{self.book}/plantilla-impresion")
        second = self.client.post(
            f"/finanzas/chequeras/{self.book}/plantilla-impresion",
            data={"csrf": token2, "version": version2, "talon_mm": "45", "ancho_mm": "180", "alto_mm": "86", "campos": json.dumps(ok_fields)},
            follow_redirects=True,
        )
        self.assertEqual(second.status_code, 200)
        stale = self.client.post(
            f"/finanzas/chequeras/{self.book}/plantilla-impresion",
            data={"csrf": token2, "version": version2, "talon_mm": "45", "ancho_mm": "181", "alto_mm": "85", "campos": json.dumps(ok_fields)},
        )
        self.assertEqual(stale.status_code, 400)

    def test_actions_links_on_records(self):
        book = self.client.get(f"/catalogo/chequeras/vista/{self.book}")
        self.assertEqual(book.status_code, 200)
        self.assertIn(f"/finanzas/chequeras/{self.book}/plantilla-impresion", book.get_data(as_text=True))
        cheque = self.client.get(f"/catalogo/cheques_propios/vista/{self.cheque}")
        body = cheque.get_data(as_text=True)
        self.assertEqual(cheque.status_code, 200)
        self.assertIn(f"/finanzas/cheques-propios/{self.cheque}/imprimir", body)
        self.assertNotIn('target="_blank"', body.split("Imprimir cheque")[0][-120:])


if __name__ == "__main__":
    unittest.main()
