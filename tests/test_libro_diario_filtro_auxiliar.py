"""Libro Diario: filtros de tipo auxiliar y auxiliar."""
import os
import re
import unittest

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class JournalAuxiliaryFilterTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        with application.connection() as db:
            cls.admin = db.execute(
                "SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)
            ).fetchone()["id"]
            db.execute(
                "UPDATE usuarios SET clave_hash=%s WHERE id=%s",
                (generate_password_hash(PASSWORD), cls.admin),
            )
            sample = db.execute(
                """SELECT tipo_auxiliar, auxiliar
                   FROM asiento_partidas
                   WHERE empresa_id=%s AND tipo_auxiliar IS NOT NULL AND auxiliar IS NOT NULL
                   ORDER BY asiento, linea LIMIT 1""",
                (COMPANY,),
            ).fetchone()
            if not sample:
                raise unittest.SkipTest("Sin partidas con auxiliar para probar.")
            cls.aux_type = sample["tipo_auxiliar"]
            cls.aux_id = sample["auxiliar"]
            db.commit()
        cls.client = application.app.test_client()

    def login(self):
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post(
            "/login",
            data={"csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD},
        )
        self.assertEqual(response.status_code, 302)

    def test_filtros_muestran_tipo_y_auxiliar(self):
        self.login()
        page = self.client.get("/contabilidad/reportes/diario")
        body = page.get_data(as_text=True)
        self.assertIn("Tipo auxiliar", body)
        self.assertIn('name="tipo_auxiliar"', body)
        self.assertIn('name="auxiliar"', body)
        self.assertIn("disabled", body)
        loaded = self.client.get(f"/contabilidad/reportes/diario?tipo_auxiliar={self.aux_type}")
        loaded_body = loaded.get_data(as_text=True)
        self.assertIn(f'value="{self.aux_id}"', loaded_body)
        self.assertNotRegex(loaded_body, r'name="auxiliar"[^>]*disabled')

    def test_impresion_filtra_por_tipo_y_auxiliar(self):
        self.login()
        by_type = self.client.get(
            "/contabilidad/reportes/diario"
            f"?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal&tipo_auxiliar={self.aux_type}"
        )
        self.assertEqual(by_type.status_code, 200)
        type_text = by_type.get_data(as_text=True)
        self.assertIn("Tipo auxiliar:", type_text)
        self.assertIn("class=\"asiento\"", type_text)

        by_aux = self.client.get(
            "/contabilidad/reportes/diario"
            f"?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
            f"&tipo_auxiliar={self.aux_type}&auxiliar={self.aux_id}"
        )
        self.assertEqual(by_aux.status_code, 200)
        aux_text = by_aux.get_data(as_text=True)
        self.assertIn("Tipo auxiliar:", aux_text)
        self.assertLessEqual(aux_text.count("class=\"asiento\""), type_text.count("class=\"asiento\""))

    def test_mayor_no_incluye_filtros_auxiliar(self):
        self.login()
        page = self.client.get("/contabilidad/reportes/mayor")
        body = page.get_data(as_text=True)
        self.assertNotIn("Tipo auxiliar", body)
        self.assertNotIn('name="tipo_auxiliar"', body)


if __name__ == "__main__":
    unittest.main()
