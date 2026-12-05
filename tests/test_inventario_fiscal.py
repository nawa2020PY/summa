"""Inventarios fiscales con el mismo flujo de Balance Analítico / Libros IVA."""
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

    def test_filtros_como_balance_analitico(self):
        self.login()
        for kind in ("articulos", "clientes", "proveedores"):
            page = self.client.get(f"/contabilidad/reportes/inventario-fiscal/{kind}")
            self.assertEqual(page.status_code, 200, kind)
            body = page.get_data(as_text=True)
            self.assertIn("Desde", body)
            self.assertIn("Hasta", body)
            self.assertIn("Moneda", body)
            self.assertIn("Incluir asientos de cierre", body)
            self.assertIn('name="generar" value="1"', body)
            self.assertIn("Ejecutar", body)
            self.assertNotIn('name="vista"', body)

    def test_impresion_columnas_modelo(self):
        self.login()
        common = "imprimir=1&generar=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        articles = self.client.get(f"/contabilidad/reportes/inventario-fiscal/articulos?{common}")
        self.assertEqual(articles.status_code, 200)
        text = articles.get_data(as_text=True)
        self.assertIn("Planilla de Inventario (RG 23/14", text)
        for label in ("Código", "Descripción", "Cantidad", "Costo unitario", "Alícuota IVA", "Saldo final"):
            self.assertIn(label, text)

        clients = self.client.get(f"/contabilidad/reportes/inventario-fiscal/clientes?{common}")
        self.assertEqual(clients.status_code, 200)
        clients_text = clients.get_data(as_text=True)
        self.assertIn("Inventario de saldos por auxiliar de clientes", clients_text)
        for label in ("Código / RUC", "Nombre", "Saldo inicial", "Debe", "Haber", "Saldo final"):
            self.assertIn(label, clients_text)

        suppliers = self.client.get(f"/contabilidad/reportes/inventario-fiscal/proveedores?{common}")
        self.assertEqual(suppliers.status_code, 200)
        self.assertIn("Inventario de saldos por auxiliar de proveedores", suppliers.get_data(as_text=True))

    def test_menu_contiene_tres_inventarios(self):
        self.login()
        html = self.client.get("/dashboard").get_data(as_text=True)
        for kind in ("articulos", "clientes", "proveedores"):
            self.assertIn(f"/contabilidad/reportes/inventario-fiscal/{kind}", html)

    def test_kind_invalido(self):
        self.login()
        response = self.client.get("/contabilidad/reportes/inventario-fiscal/otros")
        self.assertEqual(response.status_code, 404)

    def test_articulos_incluye_cantidad_o_costo_cuando_hay_datos(self):
        self.login()
        printed = self.client.get(
            "/contabilidad/reportes/inventario-fiscal/articulos"
            "?imprimir=1&generar=1&desde=2020-01-01&hasta=2030-12-31&base=principal"
        )
        self.assertEqual(printed.status_code, 200)
        text = printed.get_data(as_text=True)
        self.assertTrue("Cantidad" in text and "Costo unitario" in text)


if __name__ == "__main__":
    unittest.main()
