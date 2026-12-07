"""Planillas de inventario fiscal: DNIT (artículos) y auxiliares (clientes/proveedores)."""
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


class FiscalInventoryRouteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        with application.connection() as db:
            cls.admin = db.execute(
                "SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)
            ).fetchone()["id"]
            password = generate_password_hash(PASSWORD)
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (password, cls.admin))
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

    def _form(self, body):
        return re.search(r'<form id="invoice-report-filters".*?</form>', body, re.S).group(0)

    def test_filtros_planilla_sin_cuenta_sucursal(self):
        self.login()
        for kind, title, label in (
            ("articulos", "Planilla de Inventario (RG 23/14", "Artículo"),
            ("clientes", "Planilla de Inventario de Clientes", "Cliente"),
            ("proveedores", "Planilla de Inventario de Proveedores", "Proveedor"),
        ):
            page = self.client.get(f"/contabilidad/reportes/inventario-fiscal/{kind}")
            self.assertEqual(page.status_code, 200, kind)
            body = page.get_data(as_text=True)
            form = self._form(body)
            self.assertIn(title, body, kind)
            for marker in ("Desde", "Hasta", "Moneda", label, "Ejecutar"):
                self.assertIn(marker, form, f"{kind}:{marker}")
            self.assertNotIn(">Cuenta<", form, kind)
            self.assertNotIn("Sucursal", form, kind)
            self.assertNotIn("Transacción de origen", form, kind)

    def test_impresion_articulos_planilla_dnit(self):
        self.login()
        printed = self.client.get(
            "/contabilidad/reportes/inventario-fiscal/articulos"
            "?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        )
        self.assertEqual(printed.status_code, 200)
        text = printed.get_data(as_text=True)
        for marker in (
            "Planilla de Inventario (RG 23/14",
            "Ejercicio Fiscal",
            "Producto o Bien",
            "Código",
            "Descripción",
            "Cantidad",
            "Costo unitario",
            "Alícuota IVA",
        ):
            self.assertIn(marker, text)
        self.assertNotIn("Sumas del asiento", text)
        self.assertIn("@page { size: A4 portrait;", text)
        self.assertNotIn("@page { size: A4 landscape;", text)
        self.assertIn("width: 210mm;", text)
        self.assertIn("min-height: 297mm;", text)

    def test_impresion_clientes_proveedores_planilla(self):
        self.login()
        common = "imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        for kind, group in (("clientes", "Cliente"), ("proveedores", "Proveedor")):
            printed = self.client.get(f"/contabilidad/reportes/inventario-fiscal/{kind}?{common}")
            self.assertEqual(printed.status_code, 200, kind)
            text = printed.get_data(as_text=True)
            for marker in (
                f"Planilla de Inventario de {group}s" if group != "Proveedor" else "Planilla de Inventario de Proveedores",
                "Ejercicio Fiscal",
                group,
                "Documento",
                "Nombre / Razón social",
                "Debe",
                "Haber",
                "Saldo",
            ):
                self.assertIn(marker, text, f"{kind}:{marker}")
            self.assertNotIn("Sumas del asiento", text, kind)
            self.assertNotIn("Fecha / Cuenta", text, kind)
            self.assertNotIn("class=\"asiento\"", text, kind)
            self.assertIn("@page { size: A4 portrait;", text, kind)
            self.assertNotIn("@page { size: A4 landscape;", text, kind)
            self.assertIn("width: 210mm;", text, kind)
            self.assertIn("min-height: 297mm;", text, kind)

    def test_tres_planillas_hoja_vertical(self):
        self.login()
        for kind in ("articulos", "clientes", "proveedores"):
            printed = self.client.get(
                f"/contabilidad/reportes/inventario-fiscal/{kind}"
                "?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
            )
            self.assertEqual(printed.status_code, 200, kind)
            text = printed.get_data(as_text=True)
            self.assertIn("@page { size: A4 portrait;", text, kind)
            self.assertNotIn("@page { size: A4 landscape;", text, kind)
            self.assertIn("width: 210mm;", text, kind)
            self.assertIn("min-height: 297mm;", text, kind)

    def test_menu_contiene_tres_planillas(self):
        self.login()
        html = self.client.get("/dashboard").get_data(as_text=True)
        for kind in ("articulos", "clientes", "proveedores"):
            self.assertIn(f"/contabilidad/reportes/inventario-fiscal/{kind}", html)
        self.assertIn("Planilla de Inventario (Artículos)", html)
        self.assertIn("Planilla de Inventario (Clientes)", html)
        self.assertIn("Planilla de Inventario (Proveedores)", html)

    def test_kind_invalido(self):
        self.login()
        response = self.client.get("/contabilidad/reportes/inventario-fiscal/otros")
        self.assertEqual(response.status_code, 404)

    def test_abre_en_ventana_como_libro_diario(self):
        source = (ROOT / "static" / "record-windows.js").read_text(encoding="utf-8")
        match = re.search(r"function listingUrl\(url\) \{[\s\S]*?\}", source)
        self.assertIsNotNone(match)
        body = match.group(0)
        self.assertRegex(body, r"inventario-fiscal\\?/\(\?:articulos\|clientes\|proveedores\)")


if __name__ == "__main__":
    unittest.main()
