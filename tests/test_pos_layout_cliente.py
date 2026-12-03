"""Ajustes POS: layout y alta rápida de cliente.

Requiere pos_nawa_pruebas en 5433.
python -m unittest tests.test_pos_layout_cliente
"""
import hashlib
import os
import secrets
import time
import unittest

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class PosLayoutCustomerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        stamp = str(int(time.time()))[-6:]
        cls.doc = f"8{stamp}"
        cls.token = secrets.token_urlsafe(32)
        cls.browser = hashlib.sha256(cls.token.encode()).hexdigest()
        with application.connection() as db:
            user = db.execute("""SELECT id,sucursal,usuario FROM usuarios
                WHERE empresa_id=%s AND sucursal IS NOT NULL AND rol='Administrador'
                ORDER BY id LIMIT 1""", (COMPANY,)).fetchone()
            cls.username = user["usuario"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s",
                       (generate_password_hash(PASSWORD), user["id"]))
            box = db.execute("""SELECT c.id FROM cajas c
                JOIN computadoras e ON e.id=c.computadora
                WHERE e.empresa_id=%s AND e.sucursal=%s AND c.activo
                ORDER BY c.id LIMIT 1""", (COMPANY, user["sucursal"])).fetchone()
            cls.box_id = box["id"]
            db.execute("""UPDATE cajas SET navegador_reserva=%s,reservada_en=now(),reservada_por=%s
                          WHERE id=%s""", (cls.browser, cls.username, cls.box_id))
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("""UPDATE cajas SET navegador_reserva=NULL,reservada_en=NULL,reservada_por=NULL
                          WHERE id=%s AND navegador_reserva=%s""", (cls.box_id, cls.browser))
            db.commit()

    def setUp(self):
        page = self.client.get("/login")
        token = page.get_data(as_text=True).split('name="csrf" value="')[1].split('"')[0]
        self.client.post("/login", data={
            "csrf": token, "empresa": COMPANY, "usuario": self.username, "clave": PASSWORD
        })
        self.client.set_cookie(application.BOX_COOKIE, self.token)

    def test_pos_page_has_layout_hooks(self):
        page = self.client.get("/pos").get_data(as_text=True)
        self.assertIn('id="pos-barcode"', page)
        self.assertNotIn('id="add-barcode"', page)
        self.assertIn("pos-scan-actions", page)
        self.assertIn("pos-items-scroll", page)
        self.assertIn('id="create-customer"', page)
        self.assertIn('id="pos-create-customer"', page)
        self.assertIn('id="show-pos-payments"', page)
        self.assertIn('id="show-pos-payment-review"', page)
        self.assertIn("Ver pagos", page)
        self.assertNotIn('id="pos-payment-summary"', page)
        self.assertIn("Código de Barra", page)
        self.assertIn("Monto IVA", page)
        self.assertIn('class="pos-checkout"', page)
        self.assertNotIn("Ver / quitar", page)
        self.assertIn("pos-scan-actions", page)
        # Acciones operativas arriba, junto al código
        scan_block = page.split('class="pos-scan"', 1)[1].split('id="pos-scan-status"', 1)[0]
        self.assertIn("Buscar artículo", scan_block)
        self.assertIn("Buscar cliente", scan_block)
        self.assertIn("Crear cliente", scan_block)
        self.assertIn("Pagos", scan_block)
        self.assertIn("Confirmar venta", scan_block)
        self.assertIn('id="confirm-pos-sale"', scan_block)
        self.assertIn("pos-action-primary", scan_block)
        self.assertNotIn("Volver a facturas", page)
        self.assertNotIn("Factura tradicional", page)
        self.assertIn("Punto de Venta", page)
        self.assertIn('class="pos-menu-link"', page)
        self.assertIn("Volver al menú", page)
        self.assertIn("/modulos", page)
        self.assertIn("data-exit-pos", page)
        self.assertNotIn("pos-window-controls", page)
        self.assertNotIn('data-pos-window="close"', page)

    def test_create_customer_uses_sale_defaults(self):
        page = self.client.get("/pos")
        html = page.get_data(as_text=True)
        self.assertEqual(page.status_code, 200)
        csrf = html.split('name="csrf" value="')[1].split('"')[0]
        response = self.client.post("/pos/clientes/crear", data={
            "csrf": csrf,
            "tipo_documento": "CI",
            "documento": self.doc,
            "nombre": "Cliente POS Prueba",
            "direccion": "Calle 1",
            "correo": "",
            "telefono": "",
        }, headers={"Accept": "application/json"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        payload = response.get_json()["cliente"]
        self.assertEqual(payload["nombre"], "Cliente POS Prueba")
        self.assertFalse(payload["exento"])
        with application.connection() as db:
            row = db.execute("""SELECT c.lista_precio,c.grupo,c.exento,o.lista_precio lista_opciones,
                                       oc.grupo grupo_ocasional
                                FROM clientes c
                                JOIN opciones o ON o.empresa_id=c.empresa_id
                                LEFT JOIN clientes oc ON oc.id=o.venta_cliente_ocasional
                                WHERE c.id=%s""", (payload["id"],)).fetchone()
            self.assertEqual(row["lista_precio"], row["lista_opciones"])
            self.assertEqual(row["grupo"], row["grupo_ocasional"])
            self.assertFalse(row["exento"])
            db.execute("DELETE FROM clientes WHERE id=%s", (payload["id"],))
            db.commit()

    def test_diplomatic_is_exempt(self):
        page = self.client.get("/pos")
        csrf = page.get_data(as_text=True).split('name="csrf" value="')[1].split('"')[0]
        response = self.client.post("/pos/clientes/crear", data={
            "csrf": csrf,
            "tipo_documento": "Diplomático",
            "documento": self.doc + "D",
            "nombre": "Diplomático POS",
        }, headers={"Accept": "application/json"})
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        payload = response.get_json()["cliente"]
        self.assertTrue(payload["exento"])
        with application.connection() as db:
            db.execute("DELETE FROM clientes WHERE id=%s", (payload["id"],))
            db.commit()


if __name__ == "__main__":
    unittest.main()
