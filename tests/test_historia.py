"""Historia de registros en facturas, stock, asientos, pedidos y movimientos.

Cada prueba trabaja dentro de una transacción que se revierte al terminar.
"""
import os
import unittest

import psycopg
from psycopg.rows import dict_row

DSN = os.environ.get("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
TABLES = ("documentos", "documentos_stock", "asientos_contables", "ordenes_venta", "ordenes_compra",
          "movimientos_financieros", "clientes", "articulos", "usuarios", "empresas", "sucursales", "monedas")
KEYS = ("ventas", "compras", "notas", "entradas_stock", "salidas_stock", "traslados_stock", "asientos_contables",
        "ordenes_venta", "ordenes_compra", "movimientos_financieros", "clientes", "articulos", "usuarios",
        "empresas", "sucursales", "monedas")


class HistoryTriggersTest(unittest.TestCase):
    def setUp(self):
        self.db = psycopg.connect(DSN, row_factory=dict_row)
        company = self.db.execute("SELECT empresa_id FROM historia_config LIMIT 1").fetchone()
        if not company:
            company = self.db.execute("SELECT id AS empresa_id FROM empresas ORDER BY id LIMIT 1").fetchone()
        self.company = company["empresa_id"]
        user = self.db.execute("SELECT id FROM usuarios WHERE empresa_id=%s AND rol='Administrador' ORDER BY id LIMIT 1",
                               (self.company,)).fetchone()
        self.db.execute("SELECT set_config('nawa.empresa',%s,true),set_config('nawa.usuario',%s,true),"
                        "set_config('pos.usuario_stock',%s,true),set_config('pos.usuario_venta',%s,true)",
                        (str(self.company), str(user["id"]), str(user["id"]), str(user["id"])))
        modes = '{' + ','.join(f'"{t}":"versiones"' for t in KEYS) + '}'
        self.db.execute("""INSERT INTO historia_config(empresa_id,activo,modos) VALUES(%s,true,%s::jsonb)
            ON CONFLICT(empresa_id) DO UPDATE SET activo=true,modos=excluded.modos""", (self.company, modes))

    def tearDown(self):
        self.db.rollback()
        self.db.close()

    def events(self, table, item):
        return [row["accion"] for row in self.db.execute(
            "SELECT accion FROM historia_eventos WHERE recurso=%s AND registro=%s ORDER BY id", (table, item))]

    def test_los_disparadores_estan_instalados(self):
        for table in TABLES:
            found = self.db.execute("""SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass(%s) AND tgname='nawa_historia'""",
                                    ("public." + table,)).fetchone()
            self.assertTrue(found, table)

    def test_factura_registra_desaprobar_y_aprobar(self):
        row = self.db.execute("""SELECT id FROM documentos WHERE empresa_id=%s AND tipo='Venta' AND aprobado AND NOT anulado
            ORDER BY id LIMIT 1""", (self.company,)).fetchone()
        if not row:
            self.skipTest("No hay facturas aprobadas en la base de pruebas.")
        item = row["id"]
        self.db.execute("UPDATE documentos SET aprobado=false WHERE id=%s", (item,))
        self.db.execute("UPDATE documentos SET aprobado=true WHERE id=%s", (item,))
        self.assertEqual(self.events("ventas", item), ["Desaprobar", "Aprobar"])

    def test_factura_registra_anulacion_con_version_anterior(self):
        row = self.db.execute("""SELECT id FROM documentos WHERE empresa_id=%s AND tipo='Venta' AND aprobado AND NOT anulado
            ORDER BY id LIMIT 1""", (self.company,)).fetchone()
        if not row:
            self.skipTest("No hay facturas en la base de pruebas.")
        self.db.execute("UPDATE documentos SET anulado=true WHERE id=%s", (row["id"],))
        event = self.db.execute("SELECT accion,anterior,nuevo FROM historia_eventos WHERE recurso='ventas' AND registro=%s",
                                (row["id"],)).fetchone()
        self.assertEqual(event["accion"], "Anular")
        self.assertFalse(event["anterior"]["anulado"])
        self.assertTrue(event["nuevo"]["anulado"])

    def test_asiento_con_estado_texto_sigue_funcionando(self):
        row = self.db.execute("SELECT id,estado FROM asientos_contables WHERE empresa_id=%s ORDER BY id LIMIT 1",
                              (self.company,)).fetchone()
        if not row:
            self.skipTest("No hay asientos en la base de pruebas.")
        self.db.execute("UPDATE asientos_contables SET estado='anulado' WHERE id=%s", (row["id"],))
        self.assertEqual(self.events("asientos_contables", row["id"]), ["Anular"] if row["estado"] != "anulado" else [])

    def test_maestros_registran_cambios(self):
        row = self.db.execute("SELECT id,nombre FROM clientes WHERE empresa_id=%s ORDER BY id LIMIT 1", (self.company,)).fetchone()
        self.db.execute("UPDATE clientes SET nombre=nombre || ' x' WHERE id=%s", (row["id"],))
        self.assertEqual(self.events("clientes", row["id"]), ["Editar"])

    def test_usuarios_no_guardan_la_clave(self):
        row = self.db.execute("SELECT id FROM usuarios WHERE empresa_id=%s ORDER BY id LIMIT 1", (self.company,)).fetchone()
        self.db.execute("UPDATE usuarios SET nombre=nombre || ' x' WHERE id=%s", (row["id"],))
        event = self.db.execute("SELECT anterior,nuevo FROM historia_eventos WHERE recurso='usuarios' AND registro=%s",
                                (row["id"],)).fetchone()
        self.assertNotIn("clave_hash", event["anterior"])
        self.assertNotIn("clave_hash", event["nuevo"])

    def test_tablas_sin_empresa_usan_la_empresa_activa(self):
        row = self.db.execute("SELECT id FROM monedas ORDER BY id LIMIT 1").fetchone()
        self.db.execute("UPDATE monedas SET descripcion=descripcion || ' x' WHERE id=%s", (row["id"],))
        self.assertEqual(self.events("monedas", row["id"]), ["Editar"])

    def test_el_rol_operativo_registra_sin_privilegios_sobre_la_historia(self):
        row = self.db.execute("SELECT id FROM clientes WHERE empresa_id=%s ORDER BY id LIMIT 1", (self.company,)).fetchone()
        self.db.rollback()
        web = psycopg.connect(os.environ.get("DATABASE_URL_APP", DSN.replace("user=pos_nawa ", "user=pos_nawa_web ")),
                              row_factory=dict_row)
        try:
            web.execute("SET ROLE nawa_operativo")
            web.execute("SELECT set_config('nawa.empresa',%s,true)", (str(self.company),))
            web.execute("""INSERT INTO historia_config(empresa_id,activo,modos) VALUES(%s,true,'{"clientes":"eventos"}'::jsonb)
                ON CONFLICT(empresa_id) DO UPDATE SET activo=true,modos=excluded.modos""", (self.company,))
            web.execute("UPDATE clientes SET nombre=nombre || ' x' WHERE id=%s", (row["id"],))
            actions = [r["accion"] for r in web.execute(
                "SELECT accion FROM historia_eventos WHERE recurso='clientes' AND registro=%s", (row["id"],))]
            self.assertEqual(actions, ["Editar"])
        finally:
            web.rollback()
            web.close()

    def line_events(self, order):
        return self.db.execute("""SELECT * FROM historia_eventos WHERE recurso='ordenes_venta' AND registro=%s
            AND detalle='orden_venta_articulos' ORDER BY id""", (order,)).fetchall()

    def rewrite_lines(self, order, quantity_extra):
        self.db.execute("CREATE TEMP TABLE copia AS SELECT * FROM orden_venta_articulos WHERE orden=%s", (order,))
        self.db.execute("DELETE FROM orden_venta_articulos WHERE orden=%s", (order,))
        self.db.execute("""INSERT INTO orden_venta_articulos(empresa_id,orden,articulo,codigo,nombre,unidad,cantidad,costo,total,
            descuento_regla,descuento_porcentaje,descuento_monto)
            SELECT empresa_id,orden,articulo,codigo,nombre,unidad,cantidad + CASE WHEN id=(SELECT min(id) FROM copia)
            THEN %s ELSE 0 END,costo,total,descuento_regla,descuento_porcentaje,descuento_monto FROM copia""", (quantity_extra,))

    def first_order_with_lines(self):
        row = self.db.execute("SELECT orden FROM orden_venta_articulos WHERE empresa_id=%s ORDER BY orden LIMIT 1",
                              (self.company,)).fetchone()
        if not row:
            self.skipTest("No hay pedidos de venta con renglones.")
        return row["orden"]

    def test_guardar_sin_cambios_no_muestra_renglones(self):
        from record_history import detail_changes
        order = self.first_order_with_lines()
        self.rewrite_lines(order, 0)
        events = self.line_events(order)
        self.assertTrue(events)
        self.assertEqual(detail_changes("orden_venta_articulos", events), [])

    def test_cambiar_un_renglon_muestra_solo_ese_cambio(self):
        from record_history import detail_changes
        order = self.first_order_with_lines()
        self.rewrite_lines(order, 3)
        changes = detail_changes("orden_venta_articulos", self.line_events(order))
        self.assertEqual(len(changes), 1)
        self.assertTrue(changes[0][0].endswith("cantidad"))
        self.assertEqual(changes[0][2] - changes[0][1], 3)

    def test_cabecera_y_renglones_de_una_transaccion_son_un_solo_evento(self):
        from record_history import consolidate_events
        order = self.first_order_with_lines()
        self.db.execute("UPDATE ordenes_venta SET total=total + 1 WHERE id=%s", (order,))
        self.db.execute("UPDATE ordenes_venta SET total=total + 1 WHERE id=%s", (order,))
        self.rewrite_lines(order, 2)
        found = self.db.execute("SELECT * FROM historia_eventos WHERE recurso='ordenes_venta' AND registro=%s",
                                (order,)).fetchall()
        self.assertGreater(len(found), 3)
        events = consolidate_events(found)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["accion"], "Editar")
        fields = [change[0] for change in events[0]["changes"]]
        self.assertIn("total", fields)
        self.assertTrue(any(field.endswith("cantidad") for field in fields))

    def test_crear_en_una_transaccion_queda_como_un_solo_evento_crear(self):
        from record_history import consolidate_events
        order = self.first_order_with_lines()
        self.db.execute("""INSERT INTO ordenes_venta(empresa_id,fecha,cliente,deposito,lista,moneda,condicion,termino_pago,total,creado_por)
            SELECT empresa_id,fecha,cliente,deposito,lista,moneda,condicion,termino_pago,total,creado_por
            FROM ordenes_venta WHERE id=%s""", (order,))
        new = self.db.execute("SELECT max(id) AS id FROM ordenes_venta").fetchone()["id"]
        self.db.execute("""INSERT INTO orden_venta_articulos(empresa_id,orden,articulo,codigo,nombre,unidad,cantidad,costo,total,
            descuento_regla,descuento_porcentaje,descuento_monto)
            SELECT empresa_id,%s,articulo,codigo,nombre,unidad,cantidad,costo,total,descuento_regla,descuento_porcentaje,
            descuento_monto FROM orden_venta_articulos WHERE orden=%s""", (new, order))
        self.db.execute("UPDATE ordenes_venta SET total=total + 1 WHERE id=%s", (new,))
        found = self.db.execute("SELECT * FROM historia_eventos WHERE recurso='ordenes_venta' AND registro=%s",
                                (new,)).fetchall()
        events = consolidate_events(found)
        self.assertEqual([event["accion"] for event in events], ["Crear"])
        self.assertTrue(any("Renglón agregado" in change[0] for change in events[0]["changes"]))

    def test_sin_configuracion_no_registra(self):
        self.db.execute("UPDATE historia_config SET activo=false WHERE empresa_id=%s", (self.company,))
        row = self.db.execute("""SELECT id FROM documentos WHERE empresa_id=%s AND tipo='Venta' AND aprobado AND NOT anulado
            ORDER BY id LIMIT 1""", (self.company,)).fetchone()
        if not row:
            self.skipTest("No hay facturas en la base de pruebas.")
        self.db.execute("UPDATE documentos SET aprobado=false WHERE id=%s", (row["id"],))
        self.assertEqual(self.events("ventas", row["id"]), [])


class HistoryPagesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.setdefault("DATABASE_URL_APP", DSN.replace("user=pos_nawa ", "user=pos_nawa_web "))
        os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")
        global application
        import app as application
        from werkzeug.security import generate_password_hash
        application.app.config["TESTING"] = True
        with application.connection() as db:
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE empresa_id=1 AND usuario='admin'",
                       (generate_password_hash("PruebaNawa2026"),))
            cls.sale = db.execute("SELECT id FROM documentos WHERE empresa_id=1 AND tipo='Venta' ORDER BY id LIMIT 1").fetchone()["id"]
            cls.journal = db.execute("SELECT id FROM asientos_contables WHERE empresa_id=1 ORDER BY id LIMIT 1").fetchone()["id"]
            cls.order = db.execute("SELECT id FROM ordenes_venta WHERE empresa_id=1 ORDER BY id LIMIT 1").fetchone()
            db.commit()
        cls.client = application.app.test_client()
        import re
        page = cls.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        cls.client.post("/login", data={"csrf": token, "empresa": 1, "usuario": "admin", "clave": "PruebaNawa2026"})

    def test_factura_ofrece_historia(self):
        html = self.client.get(f"/documento/{self.sale}").get_data(as_text=True)
        self.assertIn(f"/seguridad/historia/ventas/{self.sale}", html)

    def test_asiento_ofrece_historia(self):
        html = self.client.get(f"/contabilidad/asientos/{self.journal}").get_data(as_text=True)
        self.assertIn(f"/seguridad/historia/asientos_contables/{self.journal}", html)

    def test_pedido_de_venta_ofrece_historia(self):
        if not self.order:
            self.skipTest("No hay pedidos de venta.")
        html = self.client.get(f"/ventas/ordenes/{self.order['id']}").get_data(as_text=True)
        self.assertIn(f"/seguridad/historia/ordenes_venta/{self.order['id']}", html)

    def test_opciones_lista_todos_los_registros(self):
        html = self.client.get("/seguridad/historia/opciones").get_data(as_text=True)
        for label in ("Clientes", "Artículos", "Usuarios", "Proveedores", "Bancos", "Plan de cuentas", "Empresas",
                      "Facturas de Venta", "Facturas de Compra", "Entradas de Stock", "Cheques de Clientes"):
            self.assertIn(f"<td>{label}</td>", html, label)
        self.assertLessEqual(html.count("No instalado"), 1)

    def test_pagina_de_historia_responde(self):
        response = self.client.get(f"/seguridad/historia/ventas/{self.sale}")
        self.assertEqual(response.status_code, 200)
        self.assertIn("Facturas de Venta", response.get_data(as_text=True))


if __name__ == "__main__":
    unittest.main()
