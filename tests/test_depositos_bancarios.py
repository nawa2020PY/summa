"""Depósitos bancarios con efectivo y cheques de la moneda de la cuenta bancaria.

Requiere PostgreSQL 17 en el puerto 5433 con la base pos_nawa_pruebas restaurada y
actualizar-depositos-bancarios, actualizar-contabilidad-finanzas y actualizar-historia aplicados.
Ejecutar con: python -m unittest tests.test_depositos_bancarios
"""
import os
import re
import time
import unittest
from datetime import date, timedelta
from decimal import Decimal

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class BankDepositTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        stamp = str(int(time.time()))[-6:]
        with application.connection() as db:
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (generate_password_hash(PASSWORD), admin))
            currency = {row["codigo"]: row["id"] for row in db.execute(
                "SELECT id,codigo FROM monedas WHERE codigo IN ('PYG','USD')").fetchall()}
            payments = {row["codigo"]: row["id"] for row in db.execute(
                "SELECT id,codigo FROM tipos_pago WHERE codigo IN ('PYG-1','EFEC-USD','CHQ-PYG2')").fetchall()}
            cls.cash_pyg, cls.cash_usd, cls.cheque_pyg = payments["PYG-1"], payments["EFEC-USD"], payments["CHQ-PYG2"]
            cls.pyg, cls.usd = currency["PYG"], currency["USD"]
            cls.bank_pyg = db.execute("""INSERT INTO cuentas_bancarias
                (empresa_id,banco,moneda,nombre,numero_cuenta,tipo_cuenta,activo,cuenta_contable)
                VALUES(%s,10,%s,'Prueba depósitos PYG',%s,'Corriente',true,26) RETURNING id""",
                (COMPANY, cls.pyg, "DEP-" + stamp)).fetchone()["id"]
            cls.cheque_a = cls.new_cheque(db, "A" + stamp, cls.pyg, 300000)
            cls.cheque_b = cls.new_cheque(db, "B" + stamp, cls.pyg, 200000)
            cls.cheque_usd = cls.new_cheque(db, "U" + stamp, cls.usd, 100)
            db.commit()
        cls.branch = 1

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("""DELETE FROM depositos_bancarios WHERE cuenta_bancaria=%s""", (cls.bank_pyg,))
            db.execute("DELETE FROM cheques_clientes WHERE id=ANY(%s)", ([cls.cheque_a, cls.cheque_b, cls.cheque_usd],))
            db.execute("DELETE FROM cuentas_bancarias WHERE id=%s", (cls.bank_pyg,))
            db.commit()

    @staticmethod
    def new_cheque(db, number, currency, amount):
        return db.execute("""INSERT INTO cheques_clientes
            (empresa_id,numero_cheque,cuenta_bancaria,banco,tipo_cheque,moneda,monto,estado,nombre_cliente)
            VALUES(%s,%s,'CTA-PRUEBA',10,'Al día',%s,%s,'En Cartera','Cliente de prueba') RETURNING id""",
            (COMPANY, number, currency, amount)).fetchone()["id"]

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

    def save(self, lines, item=None, comment="Prueba de depósito", headers=None, boleta=None):
        if boleta is None:
            boleta = f"B{time.time_ns()}"
        path = "/finanzas/depositos/nuevo" if item is None else f"/finanzas/depositos/{item}"
        token, version = self.form(path)
        data = {"csrf": token, "accion": "guardar", "fecha": date.today().isoformat(), "sucursal": self.branch,
                "cuenta_bancaria": self.bank_pyg, "comentario": comment,
                "numero_boleta": boleta, "tipo_pago": [], "cheque_cliente": [], "comentario_pago": [], "importe_pago": []}
        for payment, cheque, amount in lines:
            data["tipo_pago"].append(str(payment))
            data["cheque_cliente"].append(str(cheque) if cheque else "")
            data["comentario_pago"].append("")
            data["importe_pago"].append(str(amount) if amount else "")
        if version:
            data["version"] = version
        return self.client.post(path, data=data, headers=headers)

    def act(self, item, action):
        path = f"/finanzas/depositos/{item}"
        token, version = self.form(path)
        return self.client.post(path, data={"csrf": token, "accion": action, "version": version})

    @staticmethod
    def discard(item):
        with application.connection() as db:
            db.execute("DELETE FROM depositos_bancarios_valores WHERE deposito=%s", (item,))
            db.execute("DELETE FROM depositos_bancarios WHERE id=%s", (item,))
            db.commit()

    @staticmethod
    def item_from(response):
        return int(response.headers["Location"].rstrip("/").split("/")[-1].split("?")[0])

    def cheque_state(self, cheque):
        with application.connection() as db:
            return db.execute("SELECT estado,fecha_deposito FROM cheques_clientes WHERE id=%s", (cheque,)).fetchone()

    def journal(self, item):
        with application.connection() as db:
            return db.execute("""SELECT a.estado,sum(p.debe_principal) AS debe,sum(p.haber_principal) AS haber
                FROM asientos_contables a JOIN asiento_partidas p ON p.asiento=a.id
                WHERE a.transaccion_origen='DB' AND a.numero_origen=%s GROUP BY a.estado""", (item,)).fetchall()

    def test_efectivo_y_cheque_en_un_mismo_deposito(self):
        response = self.save([(self.cash_pyg, None, 150000), (self.cheque_pyg, self.cheque_a, None)], boleta="B-1500")
        self.assertEqual(response.status_code, 303)
        item = self.item_from(response)
        self.assertEqual(self.cheque_state(self.cheque_a)["estado"], "En Cartera")

        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.cheque_state(self.cheque_a)["estado"], "Depositado")
        self.assertEqual(self.cheque_state(self.cheque_a)["fecha_deposito"], date.today())
        approved = self.client.get(f"/finanzas/depositos/{item}")
        self.assertEqual(approved.status_code, 200)
        page = approved.get_data(as_text=True)
        self.assertIn("Registro aprobado correctamente.", page)
        self.assertIn("Aprobación confirmada", page)
        self.assertIn("data-approval-dialog", page)
        total = self.journal(item)
        self.assertEqual(len(total), 1)
        self.assertEqual(total[0]["estado"], "aprobado")
        self.assertEqual(total[0]["debe"], total[0]["haber"])
        self.assertEqual(total[0]["debe"], 450000)

        self.assertEqual(self.act(item, "anular").status_code, 303)
        self.assertEqual(self.cheque_state(self.cheque_a)["estado"], "En Cartera")
        self.assertIsNone(self.cheque_state(self.cheque_a)["fecha_deposito"])
        self.assertEqual({row["estado"] for row in self.journal(item)}, {"anulado"})

    def test_solo_se_anula_un_deposito_aprobado_sin_cheques_que_cambiaron_de_estado(self):
        item = self.item_from(self.save([(self.cash_pyg, None, 5000), (self.cheque_pyg, self.cheque_a, None)]))
        try:
            pending = self.client.get(f"/finanzas/depositos/{item}").get_data(as_text=True)
            self.assertIn('value="aprobar"', pending)
            self.assertNotIn('value="anular"', pending)
            rejected = self.act(item, "anular")
            self.assertEqual(rejected.status_code, 400)
            self.assertIn("Solo se puede anular un registro aprobado", rejected.get_data(as_text=True))
            with application.connection() as db:
                self.assertFalse(db.execute("SELECT anulado FROM depositos_bancarios WHERE id=%s", (item,)).fetchone()["anulado"])

            self.assertEqual(self.act(item, "aprobar").status_code, 303)
            approved = self.client.get(f"/finanzas/depositos/{item}").get_data(as_text=True)
            self.assertIn('value="anular"', approved)

            with application.connection() as db:
                db.execute("UPDATE cheques_clientes SET estado='Acreditado' WHERE id=%s", (self.cheque_a,))
                db.commit()
            blocked = self.act(item, "anular")
            self.assertEqual(blocked.status_code, 400)
            self.assertIn("ya figura Acreditado", blocked.get_data(as_text=True))
            self.assertEqual(self.act(item, "desaprobar").status_code, 400)
            with application.connection() as db:
                state = db.execute("SELECT aprobado,anulado FROM depositos_bancarios WHERE id=%s", (item,)).fetchone()
                self.assertEqual((state["aprobado"], state["anulado"]), (True, False))
                db.execute("UPDATE cheques_clientes SET estado='Depositado' WHERE id=%s", (self.cheque_a,))
                db.commit()

            self.assertEqual(self.act(item, "anular").status_code, 303)
            self.assertEqual(self.cheque_state(self.cheque_a)["estado"], "En Cartera")
            again = self.act(item, "anular")
            self.assertEqual(again.status_code, 400)
        finally:
            with application.connection() as db:
                db.execute("UPDATE cheques_clientes SET estado='En Cartera',fecha_deposito=NULL WHERE id=%s", (self.cheque_a,))
                db.commit()

    def test_cheque_de_otra_moneda_no_entra_al_deposito(self):
        response = self.save([(self.cheque_pyg, self.cheque_usd, None)])
        self.assertEqual(response.status_code, 400)
        self.assertIn("En Cartera y en la moneda de la cuenta", response.get_data(as_text=True))

    def test_efectivo_de_otra_moneda_no_entra_al_deposito(self):
        response = self.save([(self.cash_usd, None, 100)])
        self.assertEqual(response.status_code, 400)
        self.assertIn("en la moneda de la cuenta bancaria", response.get_data(as_text=True))

    def test_cheque_no_puede_estar_en_dos_depositos(self):
        first = self.save([(self.cheque_pyg, self.cheque_b, None)], comment="Primero")
        self.assertEqual(first.status_code, 303)
        second = self.save([(self.cheque_pyg, self.cheque_b, None)], comment="Segundo")
        self.assertEqual(second.status_code, 400)
        self.assertIn("ya está en otro depósito bancario", second.get_data(as_text=True))
        self.discard(self.item_from(first))

    def test_linea_de_cheque_sin_cheque_o_efectivo_con_cheque_se_rechaza(self):
        self.assertEqual(self.save([(self.cheque_pyg, None, None)]).status_code, 400)
        self.assertEqual(self.save([(self.cash_pyg, self.cheque_a, 1000)]).status_code, 400)

    def test_listado_y_nuevo_deposito_responden(self):
        self.assertEqual(self.client.get("/listado/depositos_bancarios").status_code, 200)
        self.assertEqual(self.client.get("/finanzas/depositos/nuevo").status_code, 200)

    def edit_cheque(self, cheque, estado, monto):
        path = f"/catalogo/cheques_clientes/editar/{cheque}"
        token, _ = self.form(path)
        return self.client.post(path, data={
            "csrf": token, "numero_cheque": "EDIT-" + str(cheque), "banco": "10", "cuenta_bancaria": "CTA-PRUEBA",
            "tipo_cheque": "Al día", "moneda": str(self.pyg), "monto": str(monto), "cliente": "",
            "nombre_cliente": "Cliente de prueba", "nombre_emisor": "", "comentario": "", "estado": estado,
            "fecha_emision": "", "fecha_vencimiento": "", "fecha_acreditacion": "", "fecha_deposito": "",
        })

    def test_cheque_depositado_solo_cambia_con_el_deposito(self):
        item = self.item_from(self.save([(self.cheque_pyg, self.cheque_b, None)], comment="Catálogo"))
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.cheque_state(self.cheque_b)["estado"], "Depositado")

        blocked = self.edit_cheque(self.cheque_b, "Acreditado", 200000)
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("lo asigna un depósito bancario", blocked.get_data(as_text=True))
        changed = self.edit_cheque(self.cheque_b, "Depositado", 250000)
        self.assertEqual(changed.status_code, 400)
        self.assertIn("Desaprobá el depósito", changed.get_data(as_text=True))
        self.assertEqual(self.cheque_state(self.cheque_b)["estado"], "Depositado")

        self.act(item, "desaprobar")
        self.assertEqual(self.cheque_state(self.cheque_b)["estado"], "En Cartera")
        self.discard(item)

    def test_edicion_muestra_efectivo_y_cheques_del_deposito(self):
        response = self.save([(self.cash_pyg, None, 1234), (self.cheque_pyg, self.cheque_b, None)], comment="Editable")
        item = self.item_from(response)
        page = self.client.get(f"/finanzas/depositos/{item}?editar=1").get_data(as_text=True)
        self.assertIn('data-deposit-template', page)
        self.assertIn(f'value="{self.cheque_b}" data-currency="{self.pyg}"', page)
        self.assertRegex(page, r'value="1234(\.0+)?"')
        self.discard(item)

    def test_guardado_en_linea_devuelve_el_error_sin_cambiar_de_pagina(self):
        ajax = {"Accept": "application/json"}
        response = self.save([(self.cheque_pyg, self.cheque_usd, None)], headers=ajax)
        self.assertEqual(response.status_code, 400)
        self.assertIn("En Cartera y en la moneda de la cuenta", response.get_json()["error"])

        token, _ = self.form("/finanzas/depositos/nuevo")
        data = {"csrf": token, "accion": "guardar", "fecha": date.today().isoformat(), "sucursal": self.branch,
                "cuenta_bancaria": self.bank_pyg, "numero_boleta": "LINEAS", "comentario": "",
                "tipo_pago": [str(self.cash_pyg), str(self.cash_pyg)], "cheque_cliente": [""],
                "comentario_pago": ["", ""], "importe_pago": ["1", "2"]}
        response = self.client.post("/finanzas/depositos/nuevo", data=data, headers=ajax)
        self.assertEqual(response.status_code, 400)
        self.assertIn("Revisá las líneas", response.get_json()["error"])
        data["numero_boleta"] = "   "
        response = self.client.post("/finanzas/depositos/nuevo", data=data, headers=ajax)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"], "Ingresá el número de boleta.")

        response = self.save([(self.cash_pyg, None, 1000)], comment="En línea", headers=ajax)
        self.assertEqual(response.status_code, 200)
        url = response.get_json()["url"]
        self.assertRegex(url, r"/finanzas/depositos/\d+")
        self.discard(int(re.search(r"/depositos/(\d+)", url).group(1)))

    def test_numero_de_boleta_se_guarda_y_no_se_repite_en_la_cuenta(self):
        first = self.save([(self.cash_pyg, None, 1000)], boleta=" 998877 ")
        self.assertEqual(first.status_code, 303)
        item = self.item_from(first)
        with application.connection() as db:
            self.assertEqual(db.execute("SELECT numero_boleta FROM depositos_bancarios WHERE id=%s", (item,)).fetchone()["numero_boleta"], "998877")
        self.assertIn('value="998877"', self.client.get(f"/finanzas/depositos/{item}").get_data(as_text=True))
        self.assertIn("998877", self.client.get("/listado/depositos_bancarios").get_data(as_text=True))

        duplicate = self.save([(self.cash_pyg, None, 500)], boleta="998877")
        self.assertEqual(duplicate.status_code, 400)
        self.assertIn("ya está registrada en otro depósito", duplicate.get_data(as_text=True))
        self.assertEqual(self.save([(self.cash_pyg, None, 500)], item=item, boleta="998877").status_code, 303)
        missing = self.save([(self.cash_pyg, None, 500)], boleta="")
        self.assertEqual(missing.status_code, 400)
        self.assertIn("Ingresá el número de boleta.", missing.get_data(as_text=True))
        self.assertEqual(self.save([(self.cash_pyg, None, 500)], boleta="   ").status_code, 400)
        self.assertEqual(self.save([(self.cash_pyg, None, 500)], boleta="x" * 41).status_code, 400)

        self.discard(item)
        again = self.save([(self.cash_pyg, None, 500)], boleta="998877")
        self.assertEqual(again.status_code, 303)
        self.discard(self.item_from(again))

    def test_pestanas_pagos_y_auditoria(self):
        page = self.client.get("/finanzas/depositos/nuevo").get_data(as_text=True)
        self.assertIn('data-tab="pagos"', page)
        self.assertIn('data-tab="terminos"', page)
        self.assertIn('data-tab="auditoria"', page)
        self.assertIn("data-deposit-validation-dialog", page)
        self.assertIn('data-precision-source="cuenta_bancaria"', page)
        self.assertRegex(page, r'name="numero_boleta"[^>]*required')

    def test_terminos_guardan_y_muestran_las_tasas_con_los_decimales_de_cada_moneda(self):
        response = self.save([(self.cash_pyg, None, 1234567)])
        item = self.item_from(response)
        with application.connection() as db:
            row = db.execute("SELECT tasa_cambio,tasa_secundaria FROM depositos_bancarios WHERE id=%s", (item,)).fetchone()
        self.assertEqual(row["tasa_cambio"], 1)
        self.assertGreater(row["tasa_secundaria"], 1)
        page = self.client.get(f"/finanzas/depositos/{item}").get_data(as_text=True)
        self.assertRegex(page, r'data-deposit-rate value="1"')
        self.assertRegex(page, r'data-deposit-secondary data-precision="2" value="[\d.]+,\d{2}"')
        self.assertIn('data-deposit-total>1.234.567<', page)
        self.assertIn('class="records-scroll"', page)
        self.assertIn('class="records-table"', page)
        self.assertNotIn("entry-table", page)
        self.assertNotIn('name="tasa_cambio"', page)
        edit = self.client.get(f"/finanzas/depositos/{item}?editar=1").get_data(as_text=True)
        self.assertIn("entry-table", edit)
        self.assertIn('data-add-deposit', edit)
        self.discard(item)

        data = self.client.get(f"/finanzas/depositos/datos?cuenta={self.bank_pyg}&fecha={date.today().isoformat()}")
        self.assertEqual(data.status_code, 200)
        self.assertEqual(data.get_json()["tasa"], "1")
        self.assertTrue(data.get_json()["secundaria"])
        self.assertEqual(self.client.get(f"/finanzas/depositos/datos?cuenta={self.bank_pyg}&fecha=mal").status_code, 400)

    def test_listado_tiene_columna_acciones_con_el_icono_de_ver(self):
        item = self.item_from(self.save([(self.cash_pyg, None, 100)]))
        page = self.client.get("/listado/depositos_bancarios").get_data(as_text=True)
        self.assertIn('class="record-actions">Acciones<', page)
        self.assertIn(f'href="/finanzas/depositos/{item}"', page)
        self.assertIn("Ver depósito bancario", page)
        self.discard(item)

    def delete_cheques(self, *ids):
        token, _ = self.form("/listado/cheques_clientes")
        return self.client.post("/catalogo/cheques_clientes/eliminar", data={"csrf": token, "registro": [str(item) for item in ids]}, follow_redirects=True)

    def test_cheque_de_cliente_solo_se_borra_en_estado_registrado(self):
        stamp = str(time.time_ns())
        with application.connection() as db:
            registered = self.new_cheque(db, "R" + stamp, self.pyg, 1000)
            held = self.new_cheque(db, "C" + stamp, self.pyg, 1000)
            db.execute("UPDATE cheques_clientes SET estado='Registrado' WHERE id=%s", (registered,))
            db.commit()
        try:
            registered_page = self.client.get(f"/catalogo/cheques_clientes/vista/{registered}").get_data(as_text=True)
            held_page = self.client.get(f"/catalogo/cheques_clientes/vista/{held}").get_data(as_text=True)
            self.assertIn(">Eliminar<", registered_page)
            self.assertNotIn(">Eliminar<", held_page)
            listing = self.client.get("/listado/cheques_clientes").get_data(as_text=True)
            self.assertIn(f'name="registro" value="{registered}"', listing)
            self.assertNotIn(f'name="registro" value="{held}"', listing)
            for label in ("Nombre cliente", "Nombre emisor", "Comentario", "Fecha de acreditación", "Fecha deposito",
                          "Número de cheque", "Tipo cheque", "Fecha emision", "Fecha vencimiento"):
                self.assertNotIn(label, listing)
            for label in ("Número <span", "Tipo <span", "Emisión <span", "Vencimiento <span"):
                self.assertIn(label, listing)
            self.assertIn("Estado", listing)
            self.assertIn("Número de cheque", held_page)
            self.assertIn("Tipo de cheque", held_page)
            self.assertIn("Fecha de emisión", held_page)
            self.assertNotIn('data-record-field="nombre_cliente"', held_page)
            self.assertIn('data-record-field="cliente"', held_page)
            for field in ("nombre_emisor", "comentario", "fecha_acreditacion", "fecha_deposito"):
                self.assertIn(f'data-record-field="{field}"', held_page)

            blocked = self.delete_cheques(held)
            self.assertIn("Solo se puede eliminar un cheque de cliente en estado Registrado", blocked.get_data(as_text=True))
            self.assertIn("En Cartera", blocked.get_data(as_text=True))
            self.assertEqual(self.client.get(f"/catalogo/cheques_clientes/vista/{held}").status_code, 200)

            mixed = self.delete_cheques(registered, held)
            self.assertEqual(mixed.status_code, 200)
            self.assertEqual(self.client.get(f"/catalogo/cheques_clientes/vista/{registered}").status_code, 200)

            removed = self.delete_cheques(registered)
            self.assertIn("Registros eliminados: 1.", removed.get_data(as_text=True))
            missing = self.client.get(f"/catalogo/cheques_clientes/vista/{registered}")
            self.assertEqual(missing.status_code, 400)
            self.assertIn("Registro inexistente.", missing.get_data(as_text=True))
        finally:
            with application.connection() as db:
                db.execute("DELETE FROM cheques_clientes WHERE id=ANY(%s)", ([registered, held],))
                db.commit()


    def test_pegar_cheques_en_cartera_con_vencimiento_hasta_la_fecha(self):
        today = date.today()
        stamp = str(time.time_ns())[-8:]
        with application.connection() as db:
            due = self.new_cheque(db, "V" + stamp, self.pyg, 15000)
            earlier = self.new_cheque(db, "E" + stamp, self.pyg, 8000)
            later = self.new_cheque(db, "L" + stamp, self.pyg, 9000)
            undated = self.new_cheque(db, "N" + stamp, self.pyg, 7000)
            registered = self.new_cheque(db, "G" + stamp, self.pyg, 6000)
            foreign = self.new_cheque(db, "F" + stamp, self.usd, 50)
            occupied = self.new_cheque(db, "O" + stamp, self.pyg, 4000)
            db.execute("""UPDATE cheques_clientes SET fecha_vencimiento=%s WHERE id=%s""", (today, due))
            db.execute("""UPDATE cheques_clientes SET fecha_vencimiento=%s WHERE id=%s""", (today - timedelta(days=1), earlier))
            db.execute("""UPDATE cheques_clientes SET fecha_vencimiento=%s WHERE id=%s""", (today + timedelta(days=1), later))
            db.execute("""UPDATE cheques_clientes SET fecha_vencimiento=%s, estado='Registrado' WHERE id=%s""", (today, registered))
            db.execute("""UPDATE cheques_clientes SET fecha_vencimiento=%s WHERE id=%s""", (today, foreign))
            db.execute("""UPDATE cheques_clientes SET fecha_vencimiento=%s WHERE id=%s""", (today, occupied))
            db.commit()
        created = [due, earlier, later, undated, registered, foreign, occupied]
        deposit = None
        try:
            page = self.client.get("/finanzas/depositos/nuevo").get_data(as_text=True)
            self.assertIn("data-paste-cheques", page)
            self.assertIn("Pegar cheques", page)

            missing = self.client.get("/finanzas/depositos/cheques", query_string={"cuenta": self.bank_pyg})
            self.assertEqual(missing.status_code, 400)
            unknown = self.client.get("/finanzas/depositos/cheques", query_string={"cuenta": 0, "fecha": today.isoformat()})
            self.assertEqual(unknown.status_code, 404)

            response = self.client.get("/finanzas/depositos/cheques", query_string={
                "cuenta": self.bank_pyg, "fecha": today.isoformat()})
            self.assertEqual(response.status_code, 200)
            payload = response.get_json()
            self.assertEqual(payload["tipo_pago"], self.cheque_pyg)
            found = {row["id"]: row for row in payload["cheques"]}
            self.assertEqual({due, earlier, occupied}, {due, earlier, occupied} & set(found))
            self.assertEqual(Decimal(found[due]["monto"]), Decimal(15000))
            self.assertEqual(found[due]["cliente"], "Cliente de prueba")
            for excluded in (later, undated, registered, foreign):
                self.assertNotIn(excluded, found)

            saved = self.save([(self.cheque_pyg, occupied, None)], comment="Ocupa el cheque")
            self.assertEqual(saved.status_code, 303)
            deposit = self.item_from(saved)
            held = self.client.get("/finanzas/depositos/cheques", query_string={
                "cuenta": self.bank_pyg, "fecha": today.isoformat()}).get_json()
            self.assertNotIn(occupied, {row["id"] for row in held["cheques"]})
            own = self.client.get("/finanzas/depositos/cheques", query_string={
                "cuenta": self.bank_pyg, "fecha": today.isoformat(), "deposito": deposit}).get_json()
            self.assertIn(occupied, {row["id"] for row in own["cheques"]})
            view = self.client.get(f"/finanzas/depositos/{deposit}").get_data(as_text=True)
            self.assertNotIn("data-paste-cheques", view)
        finally:
            with application.connection() as db:
                if deposit:
                    db.execute("DELETE FROM depositos_bancarios_valores WHERE deposito=%s", (deposit,))
                    db.execute("DELETE FROM depositos_bancarios WHERE id=%s", (deposit,))
                db.execute("DELETE FROM cheques_clientes WHERE id=ANY(%s)", (created,))
                db.commit()


if __name__ == "__main__":
    unittest.main()
