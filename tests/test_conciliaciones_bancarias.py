"""Conciliaciones bancarias por saldos sobre asientos de la cuenta contable del banco.

Requiere PostgreSQL 17 en el puerto 5433 con la base pos_nawa_pruebas restaurada y aplicados
actualizar-depositos-bancarios, actualizar-contabilidad-finanzas, actualizar-conciliaciones-bancarias
y actualizar-historia.
Ejecutar con: python -m unittest tests.test_conciliaciones_bancarias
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
TODAY = date.today()
CURRENT = TODAY.strftime("%Y-%m")
PREVIOUS_DAY = TODAY.replace(day=1) - timedelta(days=1)
PREVIOUS = PREVIOUS_DAY.strftime("%Y-%m")


class BankReconciliationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        with application.connection() as db:
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (generate_password_hash(PASSWORD), admin))
            cls.pyg = db.execute("SELECT id FROM monedas WHERE codigo='PYG'").fetchone()["id"]
            payments = {row["codigo"]: row["id"] for row in db.execute(
                "SELECT id,codigo FROM tipos_pago WHERE codigo IN ('PYG-1','CHQ-PYG2')").fetchall()}
            cls.cash, cls.cheque_payment = payments["PYG-1"], payments["CHQ-PYG2"]
            db.commit()

    def setUp(self):
        self.stamp = str(time.time_ns())[-9:]
        self.deposits, self.cheques = [], []
        with application.connection() as db:
            self.ledger = db.execute("""INSERT INTO cuentas_contables(empresa_id,codigo,nombre,clase,naturaleza,imputable,moneda)
                SELECT %s,%s,'Prueba conciliación',clase,naturaleza,true,moneda FROM cuentas_contables WHERE id=26
                RETURNING id""", (COMPANY, "TCB-" + self.stamp)).fetchone()["id"]
            self.bank = db.execute("""INSERT INTO cuentas_bancarias
                (empresa_id,banco,moneda,nombre,numero_cuenta,tipo_cuenta,activo,cuenta_contable)
                VALUES(%s,10,%s,'Prueba conciliación',%s,'Corriente',true,%s) RETURNING id""",
                (COMPANY, self.pyg, "CB-" + self.stamp, self.ledger)).fetchone()["id"]
            db.commit()
        self.client.get("/logout")
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={"csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD})
        self.assertEqual(response.status_code, 302)

    def tearDown(self):
        with application.connection() as db:
            db.execute("DELETE FROM conciliaciones_bancarias WHERE cuenta_bancaria=%s", (self.bank,))
            db.execute("""DELETE FROM asientos_contables WHERE transaccion_origen='DB' AND numero_origen=ANY(%s)""", (self.deposits,))
            db.execute("DELETE FROM depositos_bancarios_valores WHERE deposito=ANY(%s)", (self.deposits,))
            db.execute("DELETE FROM depositos_bancarios WHERE id=ANY(%s)", (self.deposits,))
            db.execute("DELETE FROM cheques_clientes WHERE id=ANY(%s)", (self.cheques,))
            db.execute("DELETE FROM cuentas_bancarias WHERE id=%s", (self.bank,))
            db.execute("DELETE FROM cuentas_contables WHERE id=%s", (self.ledger,))
            db.commit()

    def form(self, path):
        page = self.client.get(path).get_data(as_text=True)
        token = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
        version = re.search(r'name="version" value="(\d+)"', page)
        return token, version.group(1) if version else None

    def new_cheque(self, amount):
        with application.connection() as db:
            cheque = db.execute("""INSERT INTO cheques_clientes
                (empresa_id,numero_cheque,cuenta_bancaria,banco,tipo_cheque,moneda,monto,estado,nombre_cliente)
                VALUES(%s,%s,'CTA-PRUEBA',10,'Al día',%s,%s,'En Cartera','Cliente de prueba') RETURNING id""",
                (COMPANY, "R" + self.stamp + str(len(self.cheques)), self.pyg, amount)).fetchone()["id"]
            db.commit()
        self.cheques.append(cheque)
        return cheque

    def deposit(self, cash=0, cheque=None, day=None):
        """Crea y aprueba un depósito. Devuelve (id, importe)."""
        token, _ = self.form("/finanzas/depositos/nuevo")
        data = {"csrf": token, "accion": "guardar", "fecha": (day or TODAY).isoformat(), "sucursal": 1,
                "cuenta_bancaria": self.bank, "comentario": "Depósito de prueba", "numero_boleta": "RB" + str(time.time_ns()),
                "tipo_pago": [], "cheque_cliente": [], "comentario_pago": [], "importe_pago": []}
        total = Decimal(0)
        if cash:
            data["tipo_pago"].append(str(self.cash)); data["cheque_cliente"].append("")
            data["comentario_pago"].append(""); data["importe_pago"].append(str(cash)); total += cash
        if cheque:
            with application.connection() as db:
                amount = db.execute("SELECT monto FROM cheques_clientes WHERE id=%s", (cheque,)).fetchone()["monto"]
            data["tipo_pago"].append(str(self.cheque_payment)); data["cheque_cliente"].append(str(cheque))
            data["comentario_pago"].append(""); data["importe_pago"].append(""); total += amount
        response = self.client.post("/finanzas/depositos/nuevo", data=data)
        self.assertEqual(response.status_code, 303, response.get_data(as_text=True)[:400])
        item = int(response.headers["Location"].rstrip("/").split("/")[-1].split("?")[0])
        self.deposits.append(item)
        path = f"/finanzas/depositos/{item}"
        token, version = self.form(path)
        approved = self.client.post(path, data={"csrf": token, "accion": "aprobar", "version": version})
        self.assertEqual(approved.status_code, 303, approved.get_data(as_text=True)[:400])
        return item, total

    def candidates(self, period, item=None):
        extra = f"&conciliacion={item}" if item else ""
        return self.client.get(f"/finanzas/conciliaciones/partidas?cuenta={self.bank}&periodo={period}{extra}")

    def save(self, period, balance, keys=None, item=None, headers=None):
        path = "/finanzas/conciliaciones/nuevo" if item is None else f"/finanzas/conciliaciones/{item}"
        cleared = {}
        if keys is None:
            keys = []
            for row in self.candidates(period, item).get_json()["partidas"]:
                keys.append(f"{row['asiento']}-{row['linea']}")
                cleared[keys[-1]] = row["fecha_extracto"]
        token, version = self.form(path)
        data = {"csrf": token, "accion": "guardar", "cuenta_bancaria": self.bank, "periodo": period,
                "saldo_extracto": str(balance), "comentario": "Conciliación de prueba", "partida": keys}
        for key in keys:
            data["fecha_extracto_" + key.replace("-", "_")] = cleared.get(key, PREVIOUS_DAY.isoformat())
        if version:
            data["version"] = version
        return self.client.post(path, data=data, headers=headers)

    def act(self, item, action):
        path = f"/finanzas/conciliaciones/{item}"
        token, version = self.form(path)
        return self.client.post(path, data={"csrf": token, "accion": action, "version": version})

    @staticmethod
    def item_from(response):
        return int(response.headers["Location"].rstrip("/").split("/")[-1].split("?")[0])

    def reconcile(self, period, balance):
        response = self.save(period, balance)
        self.assertEqual(response.status_code, 303, response.get_data(as_text=True)[:400])
        return self.item_from(response)

    def row(self, item):
        with application.connection() as db:
            return db.execute("SELECT * FROM conciliaciones_bancarias WHERE id=%s", (item,)).fetchone()

    def line_codes(self):
        with application.connection() as db:
            return [row["codigo_conciliacion"] for row in db.execute(
                "SELECT codigo_conciliacion FROM asiento_partidas WHERE cuenta=%s ORDER BY asiento,linea", (self.ledger,))]

    def cheque_state(self, cheque):
        with application.connection() as db:
            return db.execute("SELECT estado,fecha_acreditacion FROM cheques_clientes WHERE id=%s", (cheque,)).fetchone()

    def test_codigo_aprobacion_cheque_acreditado_y_reversion(self):
        cheque = self.new_cheque(300000)
        self.deposit(150000, cheque)
        self.assertEqual(self.cheque_state(cheque)["estado"], "Depositado")
        data = self.candidates(CURRENT).get_json()
        self.assertEqual(data["codigo"], TODAY.strftime("CB-%m%Y"))
        self.assertEqual([Decimal(row["importe"]) for row in data["partidas"]], [Decimal(450000)])

        item = self.reconcile(CURRENT, 450000)
        header = self.row(item)
        self.assertEqual((header["codigo"], header["aprobado"], header["anulado"]), (TODAY.strftime("CB-%m%Y"), False, False))
        self.assertEqual(self.line_codes(), [None])
        self.assertEqual(self.cheque_state(cheque)["estado"], "Depositado")

        approved = self.act(item, "aprobar")
        self.assertEqual(approved.status_code, 303)
        self.assertEqual(self.line_codes(), [header["codigo"]])
        self.assertEqual(self.cheque_state(cheque)["estado"], "Acreditado")
        self.assertEqual(self.cheque_state(cheque)["fecha_acreditacion"], TODAY)
        self.assertEqual(self.row(item)["total_partidas"], 450000)
        taken = self.candidates(CURRENT)
        self.assertEqual(taken.status_code, 400)
        self.assertIn("Ya existe la conciliación", taken.get_json()["error"])
        self.assertTrue(all(row["seleccionada"] for row in self.candidates(CURRENT, item).get_json()["partidas"]))

        self.assertEqual(self.act(item, "desaprobar").status_code, 303)
        self.assertEqual(self.line_codes(), [None])
        self.assertEqual(self.cheque_state(cheque)["estado"], "Depositado")
        self.assertIsNone(self.cheque_state(cheque)["fecha_acreditacion"])
        self.assertEqual(len(self.candidates(CURRENT, item).get_json()["partidas"]), 1)

        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.act(item, "anular").status_code, 303)
        self.assertEqual(self.line_codes(), [None])
        self.assertEqual(self.cheque_state(cheque)["estado"], "Depositado")
        with application.connection() as db:
            self.assertEqual(db.execute("SELECT count(*) AS n FROM conciliacion_partidas WHERE conciliacion=%s", (item,)).fetchone()["n"], 0)
        self.assertEqual(len(self.candidates(CURRENT).get_json()["partidas"]), 1)

    def test_solo_se_anula_una_conciliacion_aprobada(self):
        self.deposit(10000)
        item = self.reconcile(CURRENT, 10000)
        pending = self.client.get(f"/finanzas/conciliaciones/{item}").get_data(as_text=True)
        self.assertIn('value="aprobar"', pending)
        self.assertNotIn('value="anular"', pending)
        rejected = self.act(item, "anular")
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("Solo se puede anular un registro aprobado", rejected.get_data(as_text=True))
        self.assertFalse(self.row(item)["anulado"])
        self.assertEqual(self.act(item, "desaprobar").status_code, 400)

        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        approved = self.client.get(f"/finanzas/conciliaciones/{item}").get_data(as_text=True)
        self.assertIn('value="anular"', approved)
        self.assertIn("Acciones", approved)
        self.assertEqual(self.act(item, "anular").status_code, 303)
        self.assertEqual(self.act(item, "anular").status_code, 400)
        self.assertEqual(self.save(CURRENT, 10000, item=item).status_code, 400)

    def test_la_diferencia_distinta_de_cero_impide_aprobar(self):
        self.deposit(10000)
        item = self.reconcile(CURRENT, 9000)
        blocked = self.act(item, "aprobar")
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("La diferencia es", blocked.get_data(as_text=True))
        self.assertFalse(self.row(item)["aprobado"])
        self.assertEqual(self.line_codes(), [None])

    def test_documento_de_origen_no_cambia_mientras_esta_conciliado(self):
        deposit, _ = self.deposit(10000)
        item = self.reconcile(CURRENT, 10000)
        path = f"/finanzas/depositos/{deposit}"
        for state in ("pending", "approved"):
            token, version = self.form(path)
            blocked = self.client.post(path, data={"csrf": token, "accion": "anular", "version": version})
            self.assertEqual(blocked.status_code, 400)
            self.assertIn("incluido en la conciliación bancaria", blocked.get_data(as_text=True))
            token, version = self.form(path)
            blocked = self.client.post(path, data={"csrf": token, "accion": "desaprobar", "version": version})
            self.assertEqual(blocked.status_code, 400)
            if state == "pending":
                self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.act(item, "anular").status_code, 303)
        token, version = self.form(path)
        released = self.client.post(path, data={"csrf": token, "accion": "anular", "version": version})
        self.assertEqual(released.status_code, 303)

    def test_cheque_acreditado_por_conciliacion_no_se_edita_a_mano(self):
        cheque = self.new_cheque(50000)
        self.deposit(0, cheque)
        item = self.reconcile(CURRENT, 50000)
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        path = f"/catalogo/cheques_clientes/editar/{cheque}"
        token, _ = self.form(path)
        response = self.client.post(path, data={
            "csrf": token, "numero_cheque": "EDIT-" + str(cheque), "banco": "10", "cuenta_bancaria": "CTA-PRUEBA",
            "tipo_cheque": "Al día", "moneda": str(self.pyg), "monto": "50000", "cliente": "",
            "nombre_cliente": "Cliente de prueba", "nombre_emisor": "", "comentario": "", "estado": "En Cartera",
            "fecha_emision": "", "fecha_vencimiento": "", "fecha_acreditacion": "", "fecha_deposito": ""})
        self.assertEqual(response.status_code, 400)
        self.assertIn("conciliación bancaria", response.get_data(as_text=True))
        self.assertEqual(self.cheque_state(cheque)["estado"], "Acreditado")

    def test_conciliacion_anterior_aporta_el_saldo_y_se_concilia_en_orden(self):
        self.deposit(40000, day=PREVIOUS_DAY)
        self.deposit(25000)
        first = self.reconcile(PREVIOUS, 40000)
        self.assertEqual(self.act(first, "aprobar").status_code, 303)
        data = self.candidates(CURRENT).get_json()
        self.assertEqual(Decimal(data["anterior"]), 40000)
        self.assertEqual([Decimal(row["importe"]) for row in data["partidas"]], [Decimal(25000)])

        second = self.reconcile(CURRENT, 65000)
        self.assertEqual(self.act(second, "aprobar").status_code, 303)
        self.assertEqual(self.row(second)["saldo_anterior"], 40000)
        blocked = self.act(first, "desaprobar")
        self.assertEqual(blocked.status_code, 400)
        self.assertIn(self.row(second)["codigo"], blocked.get_data(as_text=True))
        self.assertEqual(self.act(second, "desaprobar").status_code, 303)
        self.assertEqual(self.act(first, "desaprobar").status_code, 303)

    def test_no_aprueba_un_mes_si_existe_uno_anterior_pendiente(self):
        self.deposit(40000, day=PREVIOUS_DAY)
        self.deposit(25000)
        first = self.reconcile(PREVIOUS, 40000)
        second = self.reconcile(CURRENT, 65000)
        blocked = self.act(second, "aprobar")
        self.assertEqual(blocked.status_code, 400)
        self.assertIn(self.row(first)["codigo"], blocked.get_data(as_text=True))
        self.assertEqual(self.act(first, "aprobar").status_code, 303)
        self.assertEqual(self.act(second, "aprobar").status_code, 303)
        self.assertEqual(self.act(first, "anular").status_code, 400)

    def test_permite_conciliar_asientos_de_periodos_cerrados(self):
        self.deposit(12000)
        with application.connection() as db:
            db.execute("""UPDATE asientos_contables SET estado='registrado'
                          WHERE id IN (SELECT asiento FROM asiento_partidas WHERE cuenta=%s)""", (self.ledger,))
            db.commit()
        item = self.reconcile(CURRENT, 12000)
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        self.assertEqual(self.line_codes(), [self.row(item)["codigo"]])
        self.assertEqual(self.act(item, "anular").status_code, 303)
        self.assertEqual(self.line_codes(), [None])

    def test_una_partida_conciliada_no_vuelve_a_ofrecerse(self):
        self.deposit(1000)
        item = self.reconcile(CURRENT, 1000)
        self.assertEqual(self.act(item, "aprobar").status_code, 303)
        again = self.save(PREVIOUS, 1000, keys=["999999-1"])
        self.assertEqual(again.status_code, 400)
        self.assertIn("ya no está disponible", again.get_data(as_text=True))
        with application.connection() as db:
            taken = db.execute("SELECT asiento,linea FROM conciliacion_partidas WHERE conciliacion=%s", (item,)).fetchone()
            other = db.execute("""INSERT INTO conciliaciones_bancarias
                (empresa_id,cuenta_bancaria,moneda,periodo,fecha,codigo,saldo_extracto,creado_por)
                VALUES(%s,%s,%s,%s,%s,%s,0,'prueba') RETURNING id""",
                (COMPANY, self.bank, self.pyg, PREVIOUS_DAY.replace(day=1), PREVIOUS_DAY, PREVIOUS_DAY.strftime("CB-%m%Y"))).fetchone()["id"]
            with self.assertRaises(application.psycopg.errors.UniqueViolation):
                db.execute("""INSERT INTO conciliacion_partidas(conciliacion,empresa_id,asiento,linea,fecha_extracto,importe)
                              VALUES(%s,%s,%s,%s,%s,1)""", (other, COMPANY, taken["asiento"], taken["linea"], TODAY))
            db.rollback()

    def test_periodo_unico_por_cuenta_y_validaciones_del_encabezado(self):
        self.deposit(1000)
        self.reconcile(CURRENT, 1000)
        duplicate = self.save(CURRENT, 1000, keys=["1-1"])
        self.assertEqual(duplicate.status_code, 400)
        self.assertIn("Ya existe la conciliación", duplicate.get_data(as_text=True))
        future = (TODAY.replace(day=28) + timedelta(days=10)).strftime("%Y-%m")
        self.assertEqual(self.save(future, 1000, keys=["1-1"]).status_code, 400)
        self.assertEqual(self.save("", 1000, keys=["1-1"]).status_code, 400)
        self.assertEqual(self.save(PREVIOUS, 1000, keys=[]).status_code, 400)
        self.assertEqual(self.candidates(future).status_code, 400)

    def test_guardado_en_linea_devuelve_el_error_sin_cambiar_de_pagina(self):
        response = self.save(CURRENT, 1000, keys=[], headers={"Accept": "application/json"})
        self.assertEqual(response.status_code, 400)
        self.assertIn("Seleccioná al menos una partida", response.get_json()["error"])

    def test_edicion_conserva_partidas_y_fechas_y_cambia_de_mes(self):
        self.deposit(7000)
        item = self.reconcile(CURRENT, 7000)
        page = self.client.get(f"/finanzas/conciliaciones/{item}?editar=1").get_data(as_text=True)
        self.assertIn("data-reconciliation-lines", page)
        self.assertRegex(page, r'name="partida" value="\d+-\d+"[^>]* checked')
        self.assertEqual(self.save(CURRENT, 6500, item=item).status_code, 303)
        self.assertEqual(self.row(item)["saldo_extracto"], 6500)
        self.assertEqual(self.act(item, "aprobar").status_code, 400)

    def test_codigos_cb_no_se_escriben_a_mano_en_asientos_manuales(self):
        with self.assertRaises(ValueError):
            with application.app.test_request_context(method="POST", data={
                    "cuenta": [str(self.ledger)], "comentario_partida": [""], "centro_costo": [""],
                    "centro_beneficio": [""], "tipo_auxiliar": [""], "auxiliar": [""],
                    "codigo_conciliacion": ["CB-012026"], "debe": ["100"], "haber": [""]}):
                application.journal_lines(Decimal(1), {"dec_principal": 0, "dec_secundaria": 2}, 1)

    def test_listado_nuevo_y_ver_responden_con_el_diseño_de_registros(self):
        self.deposit(3000)
        item = self.reconcile(CURRENT, 3000)
        listing = self.client.get("/listado/conciliaciones_bancarias")
        self.assertEqual(listing.status_code, 200)
        page = listing.get_data(as_text=True)
        self.assertIn(TODAY.strftime("CB-%m%Y"), page)
        self.assertIn("Nueva conciliación", page)
        self.assertEqual(self.client.get("/finanzas/conciliaciones/nuevo").status_code, 200)
        detail = self.client.get(f"/finanzas/conciliaciones/{item}").get_data(as_text=True)
        for label in ("Acciones", "Aprobar", "Editar", "Partidas", "Auditoría"):
            self.assertIn(label, detail)


if __name__ == "__main__":
    unittest.main()
