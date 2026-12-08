"""Artículos → Acciones → Crear Precios.

python -m unittest tests.test_articulo_crear_precios
"""
import hashlib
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


class ArticleCreatePriceActionTest(unittest.TestCase):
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
            article = db.execute("""SELECT id FROM articulos
                WHERE empresa_id=%s AND activo ORDER BY id LIMIT 1""", (COMPANY,)).fetchone()
            cls.article_id = article["id"]
            options = db.execute("""SELECT lista_precio FROM opciones WHERE empresa_id=%s""",
                                 (COMPANY,)).fetchone()
            if not options or not options["lista_precio"]:
                price_list = db.execute("""SELECT id FROM listas_precios
                    WHERE empresa_id=%s AND activo ORDER BY id LIMIT 1""", (COMPANY,)).fetchone()
                if not price_list:
                    raise unittest.SkipTest("Sin lista de precios para la empresa de prueba")
                db.execute("UPDATE opciones SET lista_precio=%s WHERE empresa_id=%s",
                           (price_list["id"], COMPANY))
                cls.list_id = price_list["id"]
            else:
                cls.list_id = options["lista_precio"]
            db.execute("DELETE FROM precios WHERE articulo=%s AND lista=%s",
                       (cls.article_id, cls.list_id))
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
        with application.connection() as db:
            db.execute("DELETE FROM precios WHERE articulo=%s AND lista=%s",
                       (self.article_id, self.list_id))
            db.commit()

    def test_actions_menu_has_create_prices(self):
        page = self.client.get(f"/catalogo/articulos/vista/{self.article_id}").get_data(as_text=True)
        self.assertIn("Crear Precios", page)
        self.assertIn(f"/catalogo/articulos/{self.article_id}/crear-precios", page)

    def test_opens_new_price_when_missing(self):
        response = self.client.get(f"/catalogo/articulos/{self.article_id}/crear-precios",
                                   follow_redirects=False)
        self.assertIn(response.status_code, (302, 303))
        location = response.headers["Location"]
        self.assertIn("/catalogo/precios/editar", location)
        self.assertIn(f"articulo={self.article_id}", location)
        self.assertIn(f"lista={self.list_id}", location)
        page = self.client.get(location).get_data(as_text=True)
        self.assertIn(f'value="{self.article_id}"', page)
        self.assertIn(f'value="{self.list_id}"', page)

    def test_opens_existing_price_for_options_list(self):
        with application.connection() as db:
            price = db.execute("""INSERT INTO precios(lista,articulo,precio,activo,empresa_id)
                VALUES (%s,%s,15000,true,%s) RETURNING id""",
                               (self.list_id, self.article_id, COMPANY)).fetchone()
            db.commit()
            price_id = price["id"]
        response = self.client.get(f"/catalogo/articulos/{self.article_id}/crear-precios",
                                   follow_redirects=False)
        self.assertIn(response.status_code, (302, 303))
        self.assertTrue(response.headers["Location"].endswith(
            f"/catalogo/precios/editar/{price_id}"))


if __name__ == "__main__":
    unittest.main()
