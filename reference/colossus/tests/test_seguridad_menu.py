"""Permisos de menú y de historia de registros con la base de pruebas.

Requiere PostgreSQL 17 en el puerto 5433 con la base pos_nawa_pruebas restaurada.
Ejecutar con: python -m unittest tests.test_seguridad_menu
"""
import os
import re
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
from werkzeug.security import generate_password_hash

ROOT = Path(__file__).resolve().parent.parent
COMPANY = 1
PASSWORD = "PruebaNawa2026"

LINKS = {
    "recibos_venta": "/ventas/recibos",
    "pos": "/pos",
    "ventas": "/listado/ventas",
    "mi_caja": "/caja/mi-caja",
    "sesiones": "/listado/sesiones",
    "clientes": "/listado/clientes",
    "articulos": "/listado/articulos",
    "stock": "/listado/stock",
    "compras": "/listado/compras",
    "proveedores": "/listado/proveedores",
    "solicitudes_nc": "/compras/solicitudes-nc",
    "cierre_stock": "/stock/cierre-mensual",
    "cambio_divisas": "/finanzas/cambio-divisas",
    "cheques_propios": "/listado/cheques_propios",
}


def menu_links(html):
    return set(re.findall(r'href="([^"]+)"', html))


class MenuSecurityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        with application.connection() as db:
            cls.cashier = db.execute(
                "SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='cajero'", (COMPANY,)
            ).fetchone()["id"]
            cls.admin = db.execute(
                "SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)
            ).fetchone()["id"]
            password = generate_password_hash(PASSWORD)
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=ANY(%s)", (password, [cls.cashier, cls.admin]))
            db.execute("DELETE FROM seguridad_asignaciones WHERE usuario=%s", (cls.cashier,))
            db.execute("DELETE FROM seguridad_perfiles WHERE codigo LIKE 'TEST-%%'")
            db.commit()
        cls.client = application.app.test_client()

    def login(self, user):
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post("/login", data={"csrf": token, "empresa": COMPANY, "usuario": user, "clave": PASSWORD})
        self.assertEqual(response.status_code, 302)

    def profile(self, code, policy):
        with application.connection() as db:
            created = db.execute(
                """INSERT INTO seguridad_perfiles(empresa_id,codigo,nombre,activo,modo,politica,creado_por)
                   VALUES(%s,%s,%s,true,'controlado',%s,%s) RETURNING id""",
                (COMPANY, code, code, application.Jsonb(policy), self.admin),
            ).fetchone()["id"]
            db.execute(
                "INSERT INTO seguridad_asignaciones(empresa_id,usuario,perfil,prioridad) VALUES(%s,%s,%s,1)",
                (COMPANY, self.cashier, created),
            )
            db.commit()
        return created

    def clear_profiles(self):
        with application.connection() as db:
            db.execute("DELETE FROM seguridad_asignaciones WHERE usuario=%s", (self.cashier,))
            db.execute("DELETE FROM seguridad_perfiles WHERE codigo LIKE 'TEST-%%'")
            db.commit()

    def tearDown(self):
        self.clear_profiles()

    def test_cajero_sin_perfil_no_ve_enlaces_operativos(self):
        self.login("cajero")
        links = menu_links(self.client.get("/dashboard").get_data(as_text=True))
        for path in LINKS.values():
            self.assertNotIn(path, links, path)
        self.assertEqual(self.client.get("/listado/clientes").status_code, 403)

    def test_cajero_con_perfil_ve_solo_lo_permitido(self):
        self.profile("TEST-VENTAS", {"modulos": ["ventas"], "registros": {"clientes": ["ver"], "ventas": ["ver"]}, "reportes": {}})
        self.login("cajero")
        links = menu_links(self.client.get("/dashboard").get_data(as_text=True))
        self.assertIn(LINKS["clientes"], links)
        self.assertIn(LINKS["ventas"], links)
        self.assertNotIn(LINKS["articulos"], links)
        self.assertNotIn(LINKS["compras"], links)
        self.assertNotIn(LINKS["mi_caja"], links)
        self.assertEqual(self.client.get("/listado/clientes").status_code, 200)
        self.assertEqual(self.client.get("/listado/articulos").status_code, 403)

    def test_cajero_con_historia_consulta_reportes(self):
        self.profile("TEST-HISTORIA", {"modulos": ["seguridad"], "registros": {"perfiles": ["ver"]}, "especiales": {"consultar_historia": ["ejecutar"]}})
        self.login("cajero")
        links = menu_links(self.client.get("/dashboard").get_data(as_text=True))
        self.assertIn("/seguridad/historia/reportes", links)
        self.assertEqual(self.client.get("/seguridad/historia/reportes").status_code, 200)

    def test_administrador_conserva_el_menu_completo(self):
        self.login("admin")
        links = menu_links(self.client.get("/dashboard").get_data(as_text=True))
        for key in ("recibos_venta", "pos", "ventas", "mi_caja", "clientes", "articulos", "compras", "proveedores"):
            self.assertIn(LINKS[key], links, key)


if __name__ == "__main__":
    unittest.main()
