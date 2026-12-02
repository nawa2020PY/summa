"""Tipos de pago: opción Mostrar en factura POS.

Requiere pos_nawa_pruebas en 5433.
python -m unittest tests.test_tipos_pago_pos
"""
import hashlib
import json
import os
import secrets
import unittest

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class PaymentTypePosVisibilityTest(unittest.TestCase):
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
            tipo = db.execute("""SELECT t.id,t.codigo,t.descripcion FROM tipos_pago t
                JOIN medios_pago m ON m.id=t.medio
                WHERE t.empresa_id=%s AND t.activo AND m.activo AND t.mostrar_en_pos
                ORDER BY t.id LIMIT 1""", (COMPANY,)).fetchone()
            cls.tipo_id = tipo["id"]
            cls.tipo_codigo = tipo["codigo"]
            cls.tipo_descripcion = tipo["descripcion"]
            db.commit()

    @classmethod
    def tearDownClass(cls):
        with application.connection() as db:
            db.execute("""UPDATE tipos_pago SET mostrar_en_pos=true
                          WHERE id=%s AND empresa_id=%s""", (cls.tipo_id, COMPANY))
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

    def tearDown(self):
        with application.connection() as db:
            db.execute("""UPDATE tipos_pago SET mostrar_en_pos=true
                          WHERE id=%s AND empresa_id=%s""", (self.tipo_id, COMPANY))
            db.commit()

    def test_catalog_edit_exposes_mostrar_en_pos(self):
        page = self.client.get(f"/catalogo/tipos_pago/editar/{self.tipo_id}").get_data(as_text=True)
        self.assertIn("Mostrar en factura POS", page)
        self.assertIn('name="mostrar_en_pos"', page)

    def _payment_catalog_ids(self, page):
        marker = 'id="pos-payment-catalog" type="application/json">'
        start = page.index(marker) + len(marker)
        end = page.index("</script>", start)
        return {row["id"] for row in json.loads(page[start:end])}

    def test_pos_hides_types_when_mostrar_en_pos_is_false(self):
        page = self.client.get("/pos").get_data(as_text=True)
        self.assertIn(self.tipo_id, self._payment_catalog_ids(page))
        self.assertIn(f'option value="{self.tipo_id}"', page)
        with application.connection() as db:
            db.execute("""UPDATE tipos_pago SET mostrar_en_pos=false
                          WHERE id=%s AND empresa_id=%s""", (self.tipo_id, COMPANY))
            db.commit()
        page = self.client.get("/pos").get_data(as_text=True)
        self.assertNotIn(self.tipo_id, self._payment_catalog_ids(page))
        payments_template = page.split('id="payments-row"', 1)[1].split("</template>", 1)[0]
        self.assertNotIn(f'option value="{self.tipo_id}"', payments_template)

    def test_migration_command_is_tracked(self):
        import migraciones
        self.assertTrue(migraciones.is_tracked("actualizar-tipos-pago-pos"))


if __name__ == "__main__":
    unittest.main()
