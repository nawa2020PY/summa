"""Libro Diario: filtro por cuenta muestra solo partidas de esa cuenta."""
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


class JournalAccountFilterTest(unittest.TestCase):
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
            account = db.execute(
                """SELECT a.id, a.codigo
                   FROM asiento_partidas p
                   JOIN asientos_contables d ON (d.empresa_id,d.id)=(p.empresa_id,p.asiento)
                   JOIN cuentas_contables a ON (a.empresa_id,a.id)=(p.empresa_id,p.cuenta)
                   WHERE d.empresa_id=%s AND d.estado IN ('aprobado','registrado')
                     AND d.fecha BETWEEN %s AND %s
                   GROUP BY a.id, a.codigo
                   HAVING count(*) >= 2
                   ORDER BY count(*) DESC, a.codigo
                   LIMIT 1""",
                (COMPANY, "2020-01-01", "2030-12-31"),
            ).fetchone()
            if not account:
                raise unittest.SkipTest("Sin partidas contables para probar el filtro.")
            cls.account_id = account["id"]
            cls.account_code = account["codigo"]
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

    def test_filtro_cuenta_solo_partidas_de_esa_cuenta(self):
        self.login()
        printed = self.client.get(
            "/contabilidad/reportes/diario"
            f"?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal&cuenta={self.account_id}"
        )
        self.assertEqual(printed.status_code, 200)
        text = printed.get_data(as_text=True)
        self.assertIn("Libro Diario", text)
        self.assertIn("Cuenta:", text)
        self.assertIn(self.account_code, text)
        # Códigos contables en filas de partida (columna Fecha/Cuenta).
        codes = set(re.findall(r"<td>(\d+(?:\.\d+)+)</td>", text))
        self.assertTrue(codes, "Debía haber al menos una partida")
        self.assertEqual(codes, {self.account_code})
        self.assertIn("Sumas del asiento", text)
        self.assertIn("class=\"asiento\"", text)


if __name__ == "__main__":
    unittest.main()
