"""Cheques en movimientos financieros.

Entrada: cheques de clientes como en la factura de venta (Registrado -> En Cartera).
Salida: cheques propios como en el pago a proveedores (En Chequera -> Emitido).

Requiere la base pos_nawa_pruebas en el puerto 5433 con actualizar-cheques-movimientos y
actualizar-contabilidad-finanzas aplicados. Ejecutar con: python -m unittest tests.test_movimientos_cheques
"""
import os
import re
import time
import unittest
from datetime import date

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class FinancialMovementChequesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        stamp = str(int(time.time()))[-6:]
        cls.movements, cls.cheques_c, cls.cheques_p = [], [], []
        with application.connection() as db:
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (generate_password_hash(PASSWORD), admin))
            cls.pyg, cls.usd = [db.execute("SELECT id FROM monedas WHERE codigo=%s", (code,)).fetchone()["id"]
                                for code in ("PYG", "USD")]
            payments = {row["codigo"]: row["id"] for row in db.execute(
                "SELECT id,codigo FROM tipos_pago WHERE codigo IN ('PYG-1','CHQ-PYG2')").fetchall()}
            cls.cash, cls.cheque_type = payments["PYG-1"], payments["CHQ-PYG2"]
            cls.old_account = db.execute("SELECT cuenta_contable FROM conceptos_financieros WHERE id=1").fetchone()["cuenta_contable"]
            db.execute("UPDATE conceptos_financieros SET cuenta_contable=26 WHERE id=1")
            cls.account = db.execute("""INSERT INTO cuentas_bancarias
                (empresa_id,banco,moneda,nombre,numero_cuenta,tipo_cuenta,activo,cuenta_contable)
                VALUES(%s,10,%s,'Prueba movimientos',%s,'Corriente',true,26) RETURNING id""",
                (COMPANY, cls.pyg, "MOV-" + stamp)).fetchone()["id"]
            cls.book = db.execute("""INSERT INTO chequeras (empresa_id,cuenta_bancaria,nombre,numero_inicial,numero_final)
                VALUES(%s,%s,'Prueba movimientos',990001,990020) RETURNING id""", (COMPANY, cls.account)).fetchone()["id"]
            db.commit()
        cls.stamp = stamp

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            for item in cls.movements:
                db.execute("DELETE FROM movimiento_financiero_pagos WHERE movimiento=%s", (item,))
                db.execute("DELETE FROM movimiento_financiero_conceptos WHERE movimiento=%s", (item,))
                db.execute("DELETE FROM movimientos_financieros WHERE id=%s", (item,))
            db.execute("DELETE FROM cheques_clientes WHERE id=ANY(%s)", (cls.cheques_c,))
            db.execute("DELETE FROM cheques_propios WHERE id=ANY(%s)", (cls.cheques_p,))
            db.execute("DELETE FROM chequeras WHERE id=%s", (cls.book,))
            db.execute("DELETE FROM cuentas_bancarias WHERE id=%s", (cls.account,))
            db.execute("UPDATE conceptos_financieros SET cuenta_contable=%s WHERE id=1", (cls.old_account,))
            db.commit()

    def new_client_cheque(self, amount, currency=None, state="Registrado"):
        number = f"M{self.stamp}{len(self.cheques_c)}"
        with application.connection() as db:
            item = db.execute("""INSERT INTO cheques_clientes
                (empresa_id,numero_cheque,cuenta_bancaria,banco,tipo_cheque,moneda,monto,estado,nombre_cliente)
                VALUES(%s,%s,'CTA-PRUEBA',10,'Al día',%s,%s,%s,'Cliente de prueba') RETURNING id""",
                (COMPANY, number, currency or self.pyg, amount, state)).fetchone()["id"]
            db.commit()
        self.cheques_c.append(item)
        return item

    def new_own_cheque(self, amount, supplier=None):
        number = 990001 + len(self.cheques_p)
        with application.connection() as db:
            item = db.execute("""INSERT INTO cheques_propios
                (empresa_id,chequera,numero_cheque,cuenta_bancaria,banco,moneda,tipo_cheque,estado,monto,proveedor)
                VALUES(%s,%s,%s,%s,10,%s,'Al día','En Chequera',%s,%s) RETURNING id""",
                (COMPANY, self.book, number, self.account, self.pyg, amount, supplier)).fetchone()["id"]
            db.commit()
        self.cheques_p.append(item)
        return item

    def setUp(self):
        self.client.get("/logout")
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={"csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD})
        self.assertEqual(response.status_code, 302)

    def form(self, path):
        page = self.client.get(path).get_data(as_text=True)
        token = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
        version = re.search(r'name="version" value="(\d+)"', page)
        return token, version.group(1) if version else None

    def save(self, kind, lines, item=None):
        path = "/finanzas/movimientos/nuevo" if item is None else f"/finanzas/movimientos/{item}"
        token, version = self.form(path)
        total = sum(amount for *_, amount in lines)
        data = {"csrf": token, "accion": "guardar", "fecha": date.today().isoformat(), "hora": "10:00:00",
                "sucursal": 1, "tipo": kind, "causa": 1, "moneda": self.pyg, "tasa_cambio": "1",
                "comentario": "Prueba de cheques", "concepto": ["1"], "comentario_concepto": [""],
                "importe_concepto": [str(total)], "tipo_pago": [], "comentario_pago": [],
                "numero_cheque": [], "cheque": [], "importe_pago": []}
        for payment, cheque, amount in lines:
            data["tipo_pago"].append(str(payment))
            data["comentario_pago"].append("")
            data["numero_cheque"].append("")
            data["cheque"].append(str(cheque) if cheque else "")
            data["importe_pago"].append(str(amount))
        if version:
            data["version"] = version
        response = self.client.post(path, data=data)
        if response.status_code == 303 and item is None:
            self.movements.append(int(response.headers["Location"].rstrip("/").split("/")[-1].split("?")[0]))
        return response

    def act(self, item, action):
        path = f"/finanzas/movimientos/{item}"
        token, version = self.form(path)
        return self.client.post(path, data={"csrf": token, "accion": action, "version": version})

    @staticmethod
    def state(table, cheque):
        with application.connection() as db:
            return db.execute(f"SELECT estado FROM {table} WHERE id=%s", (cheque,)).fetchone()["estado"]

    @staticmethod
    def links(item):
        with application.connection() as db:
            return db.execute("SELECT cheque_cliente,cheque_propio,numero_cheque FROM movimiento_financiero_pagos WHERE movimiento=%s",
                              (item,)).fetchall()

    def test_entrada_con_cheque_de_cliente_como_la_factura_de_venta(self):
        cheque = self.new_client_cheque(250000)
        response = self.save("Entrada", [(self.cheque_type, cheque, 250000), (self.cash, None, 50000)])
        self.assertEqual(response.status_code, 303)
        item = self.movements[-1]
        self.assertEqual(self.state("cheques_clientes", cheque), "Registrado")
        link = self.links(item)
        self.assertEqual((link[0]["cheque_cliente"], link[0]["cheque_propio"]), (cheque, None))
        self.assertTrue(link[0]["numero_cheque"].startswith("Cheque Nro. M"))

        own = self.client.get(f"/finanzas/movimientos/cheques?tipo=Entrada&moneda={self.pyg}&movimiento={item}").get_json()["cheques"]
        self.assertIn(cheque, [row["id"] for row in own])
        others = self.client.get(f"/finanzas/movimientos/cheques?tipo=Entrada&moneda={self.pyg}").get_json()["cheques"]
        self.assertNotIn(cheque, [row["id"] for row in others])
        sale = self.client.get(f"/ventas/cheques-disponibles?moneda={self.pyg}&cliente=1").get_json()["cheques"]
        self.assertNotIn(cheque, [row["id"] for row in sale])

        self.assertEqual(self.act(item, "anular").status_code, 400)
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.state("cheques_clientes", cheque), "En Cartera")
        again = self.client.get(f"/finanzas/movimientos/cheques?tipo=Entrada&moneda={self.pyg}").get_json()["cheques"]
        self.assertNotIn(cheque, [row["id"] for row in again])

        with application.connection() as db:
            db.execute("UPDATE cheques_clientes SET estado='Depositado' WHERE id=%s", (cheque,))
            db.commit()
        blocked = self.act(item, "anular")
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("ya figura Depositado", blocked.get_data(as_text=True))
        self.assertEqual(self.act(item, "desaprobar").status_code, 400)
        with application.connection() as db:
            db.execute("UPDATE cheques_clientes SET estado='En Cartera' WHERE id=%s", (cheque,))
            db.commit()

        self.assertEqual(self.act(item, "desaprobar").status_code, 303)
        self.assertEqual(self.state("cheques_clientes", cheque), "Registrado")
        self.assertEqual(self.links(item)[0]["cheque_cliente"], cheque)
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.act(item, "anular").status_code, 303)
        self.assertEqual(self.state("cheques_clientes", cheque), "Registrado")
        self.assertEqual([row["cheque_cliente"] for row in self.links(item)], [None, None])

    def test_salida_con_cheque_propio_como_el_pago_a_proveedores(self):
        cheque = self.new_own_cheque(180000)
        response = self.save("Salida", [(self.cheque_type, cheque, 180000), (self.cash, None, 20000)])
        self.assertEqual(response.status_code, 303)
        item = self.movements[-1]
        self.assertEqual(self.state("cheques_propios", cheque), "En Chequera")
        self.assertEqual(self.links(item)[0]["cheque_propio"], cheque)

        supplier = self.client.get(f"/finanzas/pagos-proveedores/datos?fecha={date.today()}&proveedor=1&moneda={self.pyg}")
        if supplier.status_code == 200:
            self.assertNotIn(cheque, [row["id"] for row in supplier.get_json()["cheques"]])
        own = self.client.get(f"/finanzas/movimientos/cheques?tipo=Salida&moneda={self.pyg}&movimiento={item}").get_json()["cheques"]
        self.assertIn(cheque, [row["id"] for row in own])
        others = self.client.get(f"/finanzas/movimientos/cheques?tipo=Salida&moneda={self.pyg}").get_json()["cheques"]
        self.assertNotIn(cheque, [row["id"] for row in others])

        self.assertEqual(self.act(item, "anular").status_code, 400)
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.state("cheques_propios", cheque), "Emitido")
        listed = self.client.get(f"/finanzas/movimientos/cheques?tipo=Salida&moneda={self.pyg}").get_json()["cheques"]
        self.assertNotIn(cheque, [row["id"] for row in listed])

        with application.connection() as db:
            db.execute("UPDATE cheques_propios SET estado='Acreditado' WHERE id=%s", (cheque,))
            db.commit()
        blocked = self.act(item, "anular")
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("ya figura Acreditado", blocked.get_data(as_text=True))
        with application.connection() as db:
            db.execute("UPDATE cheques_propios SET estado='Emitido' WHERE id=%s", (cheque,))
            db.commit()

        self.assertEqual(self.act(item, "anular").status_code, 303)
        self.assertEqual(self.state("cheques_propios", cheque), "En Chequera")
        self.assertEqual([row["cheque_propio"] for row in self.links(item)], [None, None])

    def test_controles_de_seleccion(self):
        client_cheque = self.new_client_cheque(100000)
        own_cheque = self.new_own_cheque(100000)
        usd_cheque = self.new_client_cheque(100, self.usd)
        supplier_cheque = self.new_own_cheque(100000, supplier=1)
        for kind, cheque, amount, message in (
            ("Entrada", None, 100000, "Seleccioná un cheque de cliente"),
            ("Entrada", client_cheque, 90000, "cheque de cliente Registrado"),
            ("Entrada", usd_cheque, 100000, "cheque de cliente Registrado"),
            ("Entrada", own_cheque, 100000, "cheque de cliente Registrado"),
            ("Salida", None, 100000, "Seleccioná un cheque propio"),
            ("Salida", own_cheque, 90000, "cheque propio debe estar En Chequera"),
            ("Salida", supplier_cheque, 100000, "sin proveedor asignado"),
            ("Salida", client_cheque, 100000, "cheque propio debe estar En Chequera"),
        ):
            response = self.save(kind, [(self.cheque_type, cheque, amount)])
            self.assertEqual(response.status_code, 400, (kind, cheque, amount))
            self.assertIn(message, response.get_data(as_text=True))
        response = self.save("Entrada", [(self.cash, client_cheque, 100000)])
        self.assertEqual(response.status_code, 400)
        self.assertIn("Solo las formas de pago Cheque", response.get_data(as_text=True))
        response = self.save("Entrada", [(self.cheque_type, client_cheque, 50000), (self.cheque_type, client_cheque, 50000)])
        self.assertEqual(response.status_code, 400)

        self.assertEqual(self.save("Entrada", [(self.cheque_type, client_cheque, 100000)]).status_code, 303)
        duplicated = self.save("Entrada", [(self.cheque_type, client_cheque, 100000)])
        self.assertEqual(duplicated.status_code, 400)
        self.assertIn("ya está vinculado", duplicated.get_data(as_text=True))
        item = self.movements[-1]
        self.assertEqual(self.save("Entrada", [(self.cheque_type, client_cheque, 100000)], item=item).status_code, 303)


if __name__ == "__main__":
    unittest.main()
