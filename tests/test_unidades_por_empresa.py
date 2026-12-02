"""Unidades de medida por empresa en el módulo Stock.

python -m unittest tests.test_unidades_por_empresa
"""
import hashlib
import os
import secrets
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
import migraciones
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"


class UnitsPerCompanyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        cls.token = secrets.token_urlsafe(32)
        cls.browser = hashlib.sha256(cls.token.encode()).hexdigest()
        with application.connection() as db:
            db.execute(Path(application.__file__).with_name(
                "migracion_unidades_por_empresa.sql").read_text(encoding="utf-8"))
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
            db.execute("DELETE FROM unidades_medida WHERE empresa_id=%s AND codigo='TST'", (COMPANY,))
            db.commit()

    def setUp(self):
        page = self.client.get("/login")
        token = page.get_data(as_text=True).split('name="csrf" value="')[1].split('"')[0]
        self.client.post("/login", data={
            "csrf": token, "empresa": COMPANY, "usuario": self.username, "clave": PASSWORD
        })
        self.client.set_cookie(application.BOX_COOKIE, self.token)

    def test_migration_tracked_and_schema(self):
        self.assertTrue(migraciones.is_tracked("actualizar-unidades-por-empresa"))
        with application.connection() as db:
            column = db.execute("""SELECT 1 FROM information_schema.columns
                WHERE table_name='unidades_medida' AND column_name='empresa_id'""").fetchone()
            self.assertIsNotNone(column)
            unique = db.execute("""SELECT 1 FROM pg_constraint
                WHERE conrelid='public.unidades_medida'::regclass
                  AND conname='unidades_medida_empresa_codigo_key'""").fetchone()
            self.assertIsNotNone(unique)

    def test_stock_menu_lists_units(self):
        menu = self.client.get("/modulos").get_data(as_text=True)
        self.assertIn("Unidades de Medida", menu)
        self.assertIn("/listado/unidades_medida", menu)
        listing = self.client.get("/listado/unidades_medida")
        self.assertEqual(listing.status_code, 200)
        body = listing.get_data(as_text=True)
        self.assertIn("UN", body)
        # Ya no figura en Configuración junto a monedas como catálogo global.
        config_block = menu.split('data-module="configuracion"', 1)[-1].split("</details>", 1)[0]
        self.assertNotIn("/listado/unidades_medida", config_block)

    def test_company_can_create_own_unit(self):
        page = self.client.get("/catalogo/unidades_medida/editar").get_data(as_text=True)
        csrf = page.split('name="csrf" value="')[1].split('"')[0]
        response = self.client.post("/catalogo/unidades_medida/editar", data={
            "csrf": csrf,
            "codigo": "TST",
            "descripcion": "Unidad de prueba",
            "decimales": "2",
            "activo": "on",
        }, follow_redirects=False)
        self.assertIn(response.status_code, (302, 303))
        with application.connection() as db:
            row = db.execute("""SELECT empresa_id, descripcion, decimales FROM unidades_medida
                                WHERE codigo='TST' AND empresa_id=%s""", (COMPANY,)).fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row["empresa_id"], COMPANY)
            self.assertEqual(row["descripcion"], "Unidad de prueba")
            self.assertEqual(row["decimales"], 2)
            other = db.execute("""SELECT 1 FROM unidades_medida
                                  WHERE codigo='TST' AND empresa_id<>%s""", (COMPANY,)).fetchone()
            self.assertIsNone(other)


if __name__ == "__main__":
    unittest.main()
