"""Directiva: solo se anula un registro aprobado (ver AGENTS.md).

Requiere la base pos_nawa_pruebas en el puerto 5433.
Ejecutar con: python -m unittest tests.test_anulacion
"""
import os
import re
import unittest
from datetime import date

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"
MESSAGE = "Solo se puede anular un registro aprobado"


class AnnulOnlyApprovedTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        with application.connection() as db:
            admin = db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)).fetchone()["id"]
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (generate_password_hash(PASSWORD), admin))
            db.commit()
        cls.created = []

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            for table, item in reversed(cls.created):
                db.execute(f"DELETE FROM {table} WHERE id=%s", (item,))
            db.commit()

    def setUp(self):
        self.client.get("/logout")
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={"csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD})
        self.assertEqual(response.status_code, 302)

    def insert(self, table, query, *values):
        with application.connection() as db:
            item = db.execute(query, values).fetchone()["id"]
            db.commit()
        self.created.append((table, item))
        return item

    def post_action(self, path, action, version_page=None):
        page = self.client.get(version_page or path).get_data(as_text=True)
        token = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
        version = re.search(r'name="version" value="(\d+)"', page)
        data = {"csrf": token, "accion": action}
        if version:
            data["version"] = version.group(1)
        return self.client.post(path, data=data), page

    def assert_pending_cannot_annul(self, path, table, item, state_sql):
        response, page = self.post_action(path, "anular")
        self.assertEqual(response.status_code, 400, path)
        self.assertIn(MESSAGE, response.get_data(as_text=True))
        self.assertNotIn('value="anular"', page)
        with application.connection() as db:
            self.assertEqual(db.execute(f"SELECT {state_sql} AS anulado FROM {table} WHERE id=%s", (item,)).fetchone()["anulado"], False)

    def test_movimiento_financiero_pendiente_no_se_anula(self):
        item = self.insert("movimientos_financieros", """INSERT INTO movimientos_financieros
            (empresa_id,fecha,hora,sucursal,tipo,causa,moneda,tasa_cambio,creado_por)
            VALUES(%s,%s,'10:00',1,'Entrada',(SELECT id FROM causas_movimientos_financieros ORDER BY id LIMIT 1),1,1,'admin')
            RETURNING id""", COMPANY, date.today())
        self.assert_pending_cannot_annul(f"/finanzas/movimientos/{item}", "movimientos_financieros", item, "anulado")

    def test_cambio_de_divisas_pendiente_no_se_anula(self):
        item = self.insert("cambios_divisas", """INSERT INTO cambios_divisas
            (empresa,fecha,sucursal,forma_entrega,forma_recibe,moneda_entrega,moneda_recibe,entregado,recibido,valor_local,comision,creado_por)
            VALUES(%s,%s,1,2,(SELECT id FROM tipos_pago WHERE moneda=2 LIMIT 1),1,2,100,1,100,0,'admin') RETURNING id""",
            COMPANY, date.today())
        self.assert_pending_cannot_annul(f"/finanzas/cambio-divisas/{item}", "cambios_divisas", item, "estado='anulado'")

    def test_recibo_de_venta_pendiente_no_se_anula(self):
        item = self.insert("recibos_venta", """INSERT INTO recibos_venta (empresa_id,fecha,sucursal,cliente,moneda,importe,creado_por)
            VALUES(%s,%s,1,(SELECT id FROM clientes ORDER BY id LIMIT 1),1,1000,'admin') RETURNING id""", COMPANY, date.today())
        self.assert_pending_cannot_annul(f"/ventas/recibos/{item}", "recibos_venta", item, "estado='anulado'")

    def test_pago_a_proveedor_pendiente_no_se_anula(self):
        item = self.insert("pagos_proveedores", """INSERT INTO pagos_proveedores
            (empresa_id,fecha,sucursal,proveedor,moneda,importe,aplicaciones,pagos,tasa_local,tasa_secundaria,pagador,creado_por)
            VALUES(%s,%s,1,(SELECT id FROM proveedores ORDER BY id LIMIT 1),1,1000,'[]','[]',1,7000,'admin','admin') RETURNING id""",
            COMPANY, date.today())
        self.assert_pending_cannot_annul(f"/finanzas/pagos-proveedores/{item}", "pagos_proveedores", item, "estado='anulado'")

    def test_asiento_manual_pendiente_no_se_anula(self):
        item = self.insert("asientos_contables", """INSERT INTO asientos_contables
            (empresa_id,fecha,sucursal,comentario,moneda_principal,moneda_secundaria,moneda_origen,tasa_secundaria,tasa_origen,creado_por)
            VALUES(%s,%s,1,'Prueba de anulación',1,2,1,7000,1,'admin') RETURNING id""", COMPANY, date.today())
        self.assert_pending_cannot_annul(f"/contabilidad/asientos/{item}", "asientos_contables", item, "estado='anulado'")

    def test_chequera_pendiente_no_se_anula(self):
        item = self.insert("chequeras", """INSERT INTO chequeras (empresa_id,cuenta_bancaria,nombre,numero_inicial,numero_final)
            VALUES(%s,(SELECT id FROM cuentas_bancarias ORDER BY id LIMIT 1),'Prueba de anulación',900001,900003) RETURNING id""",
            COMPANY)
        page = self.client.get(f"/catalogo/chequeras/vista/{item}").get_data(as_text=True)
        self.assertNotIn('value="anular"', page)
        token = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
        response = self.client.post(f"/finanzas/chequeras/{item}/estado", data={"csrf": token, "accion": "anular"})
        self.assertEqual(response.status_code, 400)
        self.assertIn(MESSAGE, response.get_data(as_text=True))
        with application.connection() as db:
            self.assertEqual(db.execute("SELECT estado_generacion FROM chequeras WHERE id=%s", (item,)).fetchone()["estado_generacion"], "pendiente")

    def test_vale_pendiente_no_se_anula(self):
        with application.connection() as db:
            application.ensure_vales_schema(db)
            numero = db.execute(
                "SELECT COALESCE(MAX(numero),0)+1 AS n FROM vales WHERE empresa_id=%s",
                (COMPANY,),
            ).fetchone()["n"]
            currency = db.execute(
                "SELECT id FROM monedas WHERE activo ORDER BY local DESC,id LIMIT 1"
            ).fetchone()["id"]
            item = db.execute(
                """INSERT INTO vales (
                       empresa_id, numero, tipo, estado, fecha_emision, validez_desde, validez_hasta,
                       monto, moneda, beneficiario, origen_tipo, aprobado, anulado, creado_por
                   ) VALUES (
                       %s,%s,'compras_propios','Emitido',%s,%s,%s,1000,%s,'Anulación pendiente','Factura',
                       false,false,'admin'
                   ) RETURNING id""",
                (COMPANY, int(numero) + 800000, date.today(), date.today(), date.today(), currency),
            ).fetchone()["id"]
            db.commit()
        self.created.append(("vales", item))
        self.assert_pending_cannot_annul(f"/vales/{item}", "vales", item, "anulado")


if __name__ == "__main__":
    unittest.main()
