"""Planillas de inventario estilo DNIT: artículos, clientes y proveedores."""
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


class DnitInventoryPlanillaTest(unittest.TestCase):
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

    def test_filtros_articulos_sin_cuenta_sucursal(self):
        self.login()
        page = self.client.get("/contabilidad/reportes/inventario-fiscal/articulos")
        body = page.get_data(as_text=True)
        form = re.search(r'<form id="invoice-report-filters".*?</form>', body, re.S).group(0)
        self.assertIn("Planilla de Inventario (RG 23/14", body)
        self.assertIn("Artículo", form)
        self.assertNotIn(">Cuenta<", form)
        self.assertNotIn("Sucursal", form)
        self.assertNotIn("Transacción de origen", form)

    def test_impresion_columnas_dnit(self):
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
        self.assertNotIn(">Debe<", text)

    def test_clientes_planilla_auxiliar(self):
        self.login()
        printed = self.client.get(
            "/contabilidad/reportes/inventario-fiscal/clientes"
            "?imprimir=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        )
        self.assertEqual(printed.status_code, 200)
        text = printed.get_data(as_text=True)
        self.assertIn("Planilla de Inventario de Clientes", text)
        self.assertIn("Documento", text)
        self.assertIn("Nombre / Razón social", text)
        self.assertIn("Saldo", text)
        self.assertNotIn("Fecha / Cuenta", text)
        self.assertNotIn("Sumas del asiento", text)


if __name__ == "__main__":
    unittest.main()
