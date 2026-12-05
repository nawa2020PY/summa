"""Inventarios fiscales con el modelo de filtros e impresión del Libro Diario."""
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

    def test_filtros_como_libro_diario(self):
        self.login()
        for kind, label in (
            ("articulos", "Artículo"),
            ("clientes", "Cliente"),
            ("proveedores", "Proveedor"),
        ):
            page = self.client.get(f"/contabilidad/reportes/inventario-fiscal/{kind}")
            self.assertEqual(page.status_code, 200, kind)
            body = page.get_data(as_text=True)
            for marker in ("Desde", "Hasta", "Cuenta", "Sucursal", "Transacción de origen", "Moneda", label, "Ejecutar"):
                self.assertIn(marker, body, f"{kind}:{marker}")
            self.assertNotIn("Incluir asientos de cierre", body)
            self.assertNotIn('name="vista"', body)

    def test_impresion_como_libro_diario(self):
        self.login()
        common = "imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        for kind in ("articulos", "clientes", "proveedores"):
            printed = self.client.get(f"/contabilidad/reportes/inventario-fiscal/{kind}?{common}")
            self.assertEqual(printed.status_code, 200, kind)
            text = printed.get_data(as_text=True)
            for marker in (
                "Inventario fiscal",
                "Empresa:",
                "Página:",
                "Período:",
                "Transporte",
                "Nro.",
                "Fecha / Cuenta",
                "Descripción",
                "Comentario",
                "Debe",
                "Haber",
                "Total general",
            ):
                self.assertIn(marker, text, f"{kind}:{marker}")

    def test_menu_contiene_tres_inventarios(self):
        self.login()
        html = self.client.get("/dashboard").get_data(as_text=True)
        for kind in ("articulos", "clientes", "proveedores"):
            self.assertIn(f"/contabilidad/reportes/inventario-fiscal/{kind}", html)

    def test_kind_invalido(self):
        self.login()
        response = self.client.get("/contabilidad/reportes/inventario-fiscal/otros")
        self.assertEqual(response.status_code, 404)

    def test_abre_en_ventana_como_libro_diario(self):
        """Misma listingUrl que Libro Diario: barra con maximizar y cerrar."""
        source = (ROOT / "static" / "record-windows.js").read_text(encoding="utf-8")
        match = re.search(r"function listingUrl\(url\) \{[\s\S]*?\}", source)
        self.assertIsNotNone(match)
        body = match.group(0)
        self.assertIn("diario", body)
        self.assertRegex(body, r"inventario-fiscal\\?/\(\?:articulos\|clientes\|proveedores\)")
        listing_re = re.compile(
            r"^/(?:seguridad/(?:perfiles|asignaciones)|listado/[^/]+|vales|ventas/recibos|"
            r"finanzas/(?:cambio-divisas|pagos-proveedores|reportes/(?:mayor-bancos|cheques-propios))|"
            r"(?:ventas|compras)/reportes/(?:facturas|libro-iva)|"
            r"contabilidad/reportes/(?:diario|mayor|inventario-fiscal/(?:articulos|clientes|proveedores)|"
            r"estados/(?:balance|analitico|resultados)))/?$"
        )
        for kind in ("articulos", "clientes", "proveedores"):
            self.assertTrue(listing_re.match(f"/contabilidad/reportes/inventario-fiscal/{kind}"))
        self.assertTrue(listing_re.match("/contabilidad/reportes/diario"))
        self.assertFalse(listing_re.match("/contabilidad/reportes/inventario-fiscal/otros"))


if __name__ == "__main__":
    unittest.main()
