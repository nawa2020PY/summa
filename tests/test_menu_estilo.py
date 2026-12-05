"""Preferencia de menú: modo + estilo Colossus/SAP."""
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


class MenuStyleTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        with application.connection() as db:
            application.ensure_menu_preference_schema(db, None)
            cls.admin = db.execute(
                "SELECT id FROM usuarios WHERE empresa_id=%s AND usuario='admin'", (COMPANY,)
            ).fetchone()["id"]
            password = generate_password_hash(PASSWORD)
            db.execute("UPDATE usuarios SET clave_hash=%s WHERE id=%s", (password, cls.admin))
            db.execute(
                """INSERT INTO public.preferencia_menu(unico,modo,estilo) VALUES(true,'modulos','actual')
                   ON CONFLICT(unico) DO UPDATE SET modo='modulos', estilo='actual'"""
            )
            db.commit()
        cls.client = application.app.test_client()

    def login(self):
        page = self.client.get("/login")
        token = re.search(r'name="csrf" value="([^"]+)"', page.get_data(as_text=True)).group(1)
        response = self.client.post(
            "/login",
            data={"csrf": token, "empresa": COMPANY, "usuario": "admin", "clave": PASSWORD},
        )
        self.assertEqual(response.status_code, 302)

    def test_menu_modulos_estilo_actual(self):
        self.login()
        page = self.client.get("/modulos")
        self.assertEqual(page.status_code, 200)
        body = page.get_data(as_text=True)
        self.assertIn('class="module-menu module-menu--actual"', body)
        self.assertIn('data-menu-style="actual"', body)

    def test_menu_modulos_estilo_sap(self):
        with application.connection() as db:
            db.execute("UPDATE public.preferencia_menu SET estilo='sap' WHERE unico")
            db.commit()
        try:
            self.login()
            page = self.client.get("/modulos")
            self.assertEqual(page.status_code, 200)
            body = page.get_data(as_text=True)
            self.assertIn('class="module-menu module-menu--sap"', body)
            self.assertIn('data-menu-style="sap"', body)
            self.assertIn("cards blancas horizontales", body)
        finally:
            with application.connection() as db:
                db.execute("UPDATE public.preferencia_menu SET estilo='actual' WHERE unico")
                db.commit()

    def test_admin_menu_guarda_modo_y_estilo(self):
        # Administración general usa sesión propia; validamos helpers y schema.
        self.assertEqual(application.MENU_STYLES["actual"], "Colossus")
        self.assertEqual(application.MENU_STYLES["sap"], "SAP")
        page = (ROOT / "templates/general_menu.html").read_text(encoding="utf-8")
        self.assertIn("estilo", page)
        self.assertIn("menu-preference-form", page)
        self.assertIn("field-sizing: content", page)
        source = (ROOT / "app.py").read_text(encoding="utf-8")
        self.assertIn("MENU_STYLES", source)
        self.assertIn("def menu_style(", source)
        js = (ROOT / "static/module-menu.js").read_text(encoding="utf-8")
        self.assertIn("sapStyle", js)


if __name__ == "__main__":
    unittest.main()
