"""Cuentas a Cobrar/Pagar: mismo estilo que Listado de Facturas de Venta."""
import os
import re
import unittest
from datetime import date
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

    def test_filtros_estilo_listado_facturas(self):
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
            for marker in (
                "Desde", "Hasta", "Período", "Por fecha de documento", "Por fecha de vencimiento",
                "Sucursal", party, "Condición", "Moneda", "Saldo", "Vista", "Resumen", "Detalle",
                "Ejecutar", "Limpiar",
            ):
                self.assertIn(marker, form, f"{kind}:{marker}")
            self.assertIn('name="periodo"', form)
            month_start = date.today().replace(day=1).isoformat()
            today = date.today().isoformat()
            self.assertIn(f'name="desde" type="date" value="{month_start}"', form)
            self.assertIn(f'name="hasta" type="date" value="{today}"', form)
            self.assertIn("↓ Exportar", body)
            self.assertIn('name="exportar" value="xlsx"', body)
            self.assertIn('name="exportar" value="pdf"', body)
            self.assertIn('name="exportar" value="csv"', body)

    def test_periodo_default_primer_dia_mes(self):
        start, end = application.report_period_bounds({})
        self.assertEqual(start, date.today().replace(day=1))
        self.assertEqual(end, date.today())

    def test_filtro_por_vencimiento(self):
        self.login()
        for kind in ("cobrar", "pagar"):
            printed = self.client.get(
                f"/finanzas/reportes/cuentas-a-{kind}"
                "?imprimir=1&vista=resumen&periodo=vencimiento&desde=2020-01-01&hasta=2030-12-31"
            )
            self.assertEqual(printed.status_code, 200, kind)
            text = printed.get_data(as_text=True)
            self.assertIn("Vencimiento · 2020-01-01 a 2030-12-31", text)
            self.assertIn("Por fecha de vencimiento", text)

    def test_impresion_resumen_y_detalle(self):
        self.login()
        period = "desde=2020-01-01&hasta=2030-12-31"
        for kind, title, party in (("cobrar", "Cuentas a Cobrar", "Cliente"), ("pagar", "Cuentas a Pagar", "Proveedor")):
            printed = self.client.get(
                f"/finanzas/reportes/cuentas-a-{kind}?imprimir=1&vista=resumen&saldo=con&{period}"
            )
            self.assertEqual(printed.status_code, 200, kind)
            text = printed.get_data(as_text=True)
            for marker in (title, f"Resumen por {party.lower()}", "Volver al listado", "Docs.", party, "Aplicado", "Saldo"):
                self.assertIn(marker, text, f"{kind}:resumen:{marker}")
            self.assertNotIn("Nro. factura", text)
            detail = self.client.get(
                f"/finanzas/reportes/cuentas-a-{kind}?imprimir=1&vista=detalle&saldo=con&{period}"
            )
            self.assertEqual(detail.status_code, 200, kind)
            detail_text = detail.get_data(as_text=True)
            for marker in (title, f"Detalle por {party.lower()}", "Facturas pendientes", "Emisión", "Vencimiento", "party-row"):
                self.assertIn(marker, detail_text, f"{kind}:detalle:{marker}")
            self.assertNotIn("Código", detail_text)

    def test_export_csv(self):
        self.login()
        for kind in ("cobrar", "pagar"):
            response = self.client.get(
                f"/finanzas/reportes/cuentas-a-{kind}?exportar=csv&vista=resumen&saldo=con"
            )
            self.assertEqual(response.status_code, 200, kind)
            self.assertIn("text/csv", response.content_type)
            body = response.get_data(as_text=True)
            self.assertIn("Saldo", body)
            self.assertIn("Aplicado", body)

    def test_kind_invalido(self):
        self.login()
        self.assertEqual(self.client.get("/finanzas/reportes/cuentas-a-otros").status_code, 404)

    def test_ventana_flotante(self):
        source = (ROOT / "static" / "record-windows.js").read_text(encoding="utf-8")
        self.assertRegex(source, r"cuentas-a-\(\?:cobrar\|pagar\)")


if __name__ == "__main__":
    unittest.main()
