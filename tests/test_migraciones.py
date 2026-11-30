"""Registro de migraciones aplicadas.

Requiere PostgreSQL 17 en el puerto 5433 con la base pos_nawa_pruebas restaurada.
Ejecutar con: python -m unittest tests.test_migraciones
"""
import os
import unittest

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
import migraciones


class TrackedCommandsTest(unittest.TestCase):
    def test_reconoce_los_comandos_que_cambian_la_base(self):
        for name in ("actualizar-ventas", "cargar-plan-cuentas", "ajustar-plan-nawa",
                     "migrar-usuarios-empresa", "activar-multiempresa", "configurar-administracion-general"):
            self.assertTrue(migraciones.is_tracked(name), name)

    def test_ignora_comandos_de_solo_lectura_o_heredados(self):
        for name in ("actualizar", "verificar-multiempresa", "verificar-transacciones",
                     "ensayar-multiempresa", "crear-empresa", "estado-migraciones", "registrar-linea-base"):
            self.assertFalse(migraciones.is_tracked(name), name)


class RegistryCommandsTest(unittest.TestCase):
    def setUp(self):
        self.runner = application.app.test_cli_runner()
        with application.connection() as db:
            db.execute(migraciones.CREATE_TABLE)
            db.execute("DELETE FROM public.esquema_migraciones WHERE comando LIKE 'prueba-%%' OR comando='actualizar-monedas-empresa'")

    def test_comando_migracion_queda_registrado(self):
        result = self.runner.invoke(args=["actualizar-monedas-empresa"])
        self.assertEqual(result.exit_code, 0, result.output)
        with application.connection() as db:
            row = db.execute("SELECT origen,ejecuciones FROM public.esquema_migraciones WHERE comando='actualizar-monedas-empresa'").fetchone()
        self.assertEqual(row["origen"], "ejecutada")
        self.assertEqual(row["ejecuciones"], 1)

    def test_repetir_la_migracion_suma_una_ejecucion(self):
        for _ in range(2):
            self.assertEqual(self.runner.invoke(args=["actualizar-monedas-empresa"]).exit_code, 0)
        with application.connection() as db:
            row = db.execute("SELECT ejecuciones FROM public.esquema_migraciones WHERE comando='actualizar-monedas-empresa'").fetchone()
        self.assertEqual(row["ejecuciones"], 2)

    def test_estado_lista_pendientes(self):
        result = self.runner.invoke(args=["estado-migraciones", "--pendientes"])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertIn("sin registro", result.output)

    def test_linea_base_sin_confirmar_no_escribe(self):
        with application.connection() as db:
            before = db.execute("SELECT count(*) AS n FROM public.esquema_migraciones").fetchone()["n"]
        result = self.runner.invoke(args=["registrar-linea-base"])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertIn("Agregá --confirmar", result.output)
        with application.connection() as db:
            after = db.execute("SELECT count(*) AS n FROM public.esquema_migraciones").fetchone()["n"]
        self.assertEqual(before, after)

    def test_linea_base_rechaza_comandos_desconocidos(self):
        result = self.runner.invoke(args=["registrar-linea-base", "--excepto", "no-existe"])
        self.assertNotEqual(result.exit_code, 0)
        self.assertIn("desconocido", result.output)


if __name__ == "__main__":
    unittest.main()
