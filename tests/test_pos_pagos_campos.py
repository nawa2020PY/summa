"""POS: pagos con tarjeta/transferencia/cheque exigen los mismos campos que la factura.

Requiere pos_nawa_pruebas en 5433.
python -m unittest tests.test_pos_pagos_campos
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


class PosPaymentFieldsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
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

    def test_pos_catalog_marks_required_payment_fields(self):
        page = self.client.get("/pos").get_data(as_text=True)
        self.assertIn("requiere_cupon", page)
        self.assertIn("requiere_transaccion", page)
        self.assertIn("requiere_cheque", page)
        self.assertIn("requiere_vale", page)
        self.assertIn('id="pos-payment-cheque-panel"', page)
        self.assertIn('id="pos-payment-vale-panel"', page)
        self.assertIn('id="pos-payment-reference-label"', page)
        self.assertIn('id="show-pos-payment-review"', page)
        self.assertIn('id="pos-payment-review"', page)
        self.assertIn('id="pos-payment-delete-confirm"', page)
        self.assertNotIn('id="pos-clear-payments"', page)
        self.assertNotIn("Ver / quitar", page)
        self.assertIn("pos-payments.js?v=1.42.1-vale-ocasional-escape", page)
        self.assertIn("1.20.270-vale-beneficiario", page)
        self.assertIn('id="pos-sale-saved"', page)
        self.assertIn('id="pos-sale-saved-number"', page)
        self.assertIn("pos-line-barcode", page)
        self.assertIn("Monto IVA", page)
        self.assertNotIn('id="pos-payment-summary"', page)
        self.assertIn('id="pos-payment-cash-panel"', page)
        self.assertIn('id="pos-payment-tendered"', page)
        self.assertIn('id="pos-payment-change"', page)
        self.assertIn('id="pos-payment-total"', page)
        self.assertIn(">Pagar</button>", page)
        self.assertNotIn(">Agregar pago</button>", page)
        template = (application.Path(__file__).resolve().parents[1] / "templates" / "document_form.html").read_text(encoding="utf-8")
        self.assertIn('id="pos-sale-saved-change"', template)
        self.assertIn("Factura confirmada", template)
        css = (application.Path(__file__).resolve().parents[1] / "static" / "style.css").read_text(encoding="utf-8")
        self.assertIn("#pos-payment-types [hidden]", css)
        self.assertIn("#pos-payment-entry [hidden]", css)
        self.assertIn(".pos-cash-tendered", css)
        js = (application.Path(__file__).resolve().parents[1] / "static" / "pos-payments.js").read_text(encoding="utf-8")
        self.assertIn("isCash", js)
        self.assertIn("posUltimoVuelto", js)
        self.assertIn("autoConfirmSale", js)
        self.assertIn("formatTenderedInput", js)
        self.assertIn("formatAmountInput", js)
        self.assertIn("parseGroupedAmount", js)
        self.assertIn('id="pos-payment-tendered" type="text"', page)
        self.assertIn('id="pos-payment-card-amount" type="text"', page)
        self.assertIn('id="pos-payment-amount" type="text"', page)
        self.assertIn("focusNextCardField", js)
        self.assertIn("focusCardManualButton", js)
        self.assertIn("Campo obligatorio.", js)
        self.assertIn("isDebitCard", js)
        self.assertIn("isCardPayment", js)
        self.assertIn('id="pos-payment-card-installments-field"', page)
        self.assertIn("closePaymentsToSale", js)
        self.assertIn("posMaintainFullscreen", js)
        self.assertIn("createClientCheque", js)
        self.assertIn("isFinalConsumerCustomer", js)
        self.assertIn("focusNextChequeField", js)
        self.assertIn("isChequeAdvanceKey", js)
        self.assertIn("focusChequePayButton", js)
        self.assertIn("pos-payment-alert", js)
        self.assertIn("showPaymentAlert", js)
        self.assertIn("Math.min(given, due)", js)
        self.assertNotIn("El monto entregado no cubre el total a pagar.", js)
        self.assertIn("#pos-payment-entry-status.pos-payment-alert", css)
        self.assertIn("#pos-payment-types-hint.pos-payment-alert", css)
        self.assertIn("pos-cheque-amount-field", page)
        self.assertIn('id="pos-cheque-number"', page)
        self.assertIn('id="pos-cheque-bank"', page)
        self.assertIn("data-searchable-combo", page)
        self.assertIn('id="pos-cheque-type" type="text"', page)
        self.assertNotIn("pos-cheque-issuer", page)
        self.assertNotIn(">Emisor<", page)
        self.assertIn("nombre_emisor: (chequeClient", js)
        self.assertIn("combo-panel-in-dialog", css)
        combo = (application.Path(__file__).resolve().parents[1] / "static" / "searchable-combobox.js").read_text(encoding="utf-8")
        self.assertIn("combo-panel-in-dialog", combo)
        self.assertIn("dialog[open]", combo)
        self.assertIn("data-cheque-create-url=", page)
        self.assertIn("/ventas/cheques-clientes", page)
        self.assertIn("confirmCheque", js)
        self.assertNotIn("Cheque disponible", page)
        self.assertNotIn("Nuevo cheque / seleccionar", page)

    def test_backend_cheque_path_applies_to_pos(self):
        with open(application.__file__, encoding="utf-8") as handle:
            source = handle.read()
        self.assertIn('payment["medio_nombre"] in ("Tarjeta de crédito", "Tarjeta de débito")', source)
        self.assertIn('payment["medio_nombre"] == "Transferencia"', source)
        self.assertIn("def create_sale_client_cheque", source)
        self.assertIn("No se permiten pagos con cheque para Consumidor final.", source)
        self.assertIn(
            "No se permiten pagos con vale para Consumidor final. Cambiá el cliente.",
            source,
        )
        self.assertIn('Seleccioná un cheque de cliente para el pago.', source)
        self.assertNotIn(
            'kind == "Venta" and not quick and condition == "Contado" and payment["medio_nombre"] == "Cheque"',
            source,
        )


if __name__ == "__main__":
    unittest.main()
