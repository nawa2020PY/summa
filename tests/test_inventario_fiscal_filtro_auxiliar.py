"""Inventarios fiscales: filtro de auxiliar limita a partidas de ese auxiliar."""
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


class FiscalInventoryAuxiliaryFilterTest(unittest.TestCase):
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
                """SELECT p.articulo AS auxiliar_id, a.codigo
                   FROM asiento_partidas p
                   JOIN articulos a ON a.id=p.articulo
                   WHERE p.empresa_id=%s AND p.tipo_auxiliar='articulo' AND p.articulo IS NOT NULL
                   ORDER BY p.asiento, p.linea LIMIT 1""",
                (COMPANY,),
            ).fetchone()
            if not sample:
                raise unittest.SkipTest("Sin partidas de artículo para probar.")
            cls.aux_id = sample["auxiliar_id"]
            cls.aux_code = sample["codigo"]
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

    def test_filtro_articulo_solo_partidas_de_ese_articulo(self):
        self.login()
        printed = self.client.get(
            "/contabilidad/reportes/inventario-fiscal/articulos"
            f"?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal&auxiliar={self.aux_id}"
        )
        self.assertEqual(printed.status_code, 200)
        text = printed.get_data(as_text=True)
        self.assertIn("Inventario fiscal de Artículos", text)
        self.assertIn(str(self.aux_code), text)
        # En descripción de partida: "cuenta · codigo · nombre". Otras líneas de artículo distinto no deben aparecer.
        with application.connection() as db:
            other = db.execute(
                """SELECT DISTINCT a.codigo
                   FROM asiento_partidas p
                   JOIN articulos a ON a.id=p.articulo
                   WHERE p.empresa_id=%s AND p.tipo_auxiliar='articulo' AND p.articulo IS DISTINCT FROM %s""",
                (COMPANY, self.aux_id),
            ).fetchall()
        for row in other:
            self.assertNotIn(f" · {row['codigo']} · ", text)

    def test_sin_filtro_auxiliar_solo_lineas_con_articulo(self):
        self.login()
        printed = self.client.get(
            "/contabilidad/reportes/inventario-fiscal/articulos"
            "?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        )
        self.assertEqual(printed.status_code, 200)
        text = printed.get_data(as_text=True)
        # Debe haber partidas; las filas de descripción de cuenta incluyen auxiliar.
        self.assertIn("class=\"asiento\"", text)


if __name__ == "__main__":
    unittest.main()
