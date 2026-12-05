"""Reportes de Cuentas a Cobrar y Cuentas a Pagar (resumido / detallado)."""
import os
import re
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

ROOT = Path(__file__).resolve().parent.parent
COMPANY = 1
PASSWORD = "PruebaNawa2026"


class AccountsBalanceReportTest(unittest.TestCase):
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

    def test_menu_finanzas_contiene_ambos(self):
        self.login()
        html = self.client.get("/dashboard").get_data(as_text=True)
        self.assertIn("/finanzas/reportes/cuentas-a-cobrar", html)
        self.assertIn("/finanzas/reportes/cuentas-a-pagar", html)
        self.assertIn("Cuentas a Cobrar", html)
        self.assertIn("Cuentas a Pagar", html)

    def test_filtros_y_vistas(self):
        self.login()
        for kind, title, party in (
            ("cobrar", "Cuentas a Cobrar", "Cliente"),
            ("pagar", "Cuentas a Pagar", "Proveedor"),
        ):
            page = self.client.get(f"/finanzas/reportes/cuentas-a-{kind}")
            self.assertEqual(page.status_code, 200, kind)
            body = page.get_data(as_text=True)
            form = re.search(r'<form id="invoice-report-filters".*?</form>', body, re.S).group(0)
            self.assertIn(title, body)
            for marker in ("Desde", "Hasta", "Sucursal", party, "Moneda", "Saldo", "Vista", "Resumido", "Detallado"):
                self.assertIn(marker, form, f"{kind}:{marker}")

    def test_impresion_resumen_y_detalle(self):
        self.login()
        for kind, title in (("cobrar", "Cuentas a Cobrar"), ("pagar", "Cuentas a Pagar")):
            for vista, markers in (
                ("resumen", ("Resumido", "Documento", "Docs.", "Total", "Aplicado", "Saldo")),
                ("detalle", ("Detallado", "Emisión", "Vencimiento", "Comprobante", "Condición", "Aplicado", "Saldo")),
            ):
                printed = self.client.get(
                    f"/finanzas/reportes/cuentas-a-{kind}"
                    f"?imprimir=1&hasta=2030-12-31&vista={vista}&saldo=todos"
                )
                self.assertEqual(printed.status_code, 200, f"{kind}:{vista}")
                text = printed.get_data(as_text=True)
                self.assertIn(title, text)
                for marker in markers:
                    self.assertIn(marker, text, f"{kind}:{vista}:{marker}")

    def test_kind_invalido(self):
        self.login()
        self.assertEqual(self.client.get("/finanzas/reportes/cuentas-a-otros").status_code, 404)

    def test_ventana_flotante(self):
        source = (ROOT / "static" / "record-windows.js").read_text(encoding="utf-8")
        self.assertRegex(source, r"cuentas-a-\(\?:cobrar\|pagar\)")


if __name__ == "__main__":
    unittest.main()
