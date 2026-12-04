"""Vales de compras propios: emisión al aprobar, ticket con barcode sin HRI, opciones."""
import os
import unittest
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from unittest import mock

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application


class ValesComprasUnitTest(unittest.TestCase):
    def test_escpos_code128_sin_hri(self):
        payload = application.escpos_code128_bytes(1001, hri=False)
        self.assertIn(b"\x1d\x48\x00", payload)
        self.assertIn(b"\x1d\x6b\x49", payload)
        self.assertIn(b"{B1001", payload)

    def test_vale_ticket_incluye_beneficiario_sin_numero_texto(self):
        vale = {
            "id": 7,
            "numero": 1001,
            "monto": Decimal("100000"),
            "beneficiario": "Innominado (Confirma antes de usar)",
            "fecha_emision": date(2026, 4, 12),
            "validez_desde": date(2026, 4, 13),
            "validez_hasta": date(2026, 5, 12),
        }
        raw = application.build_vale_ticket_bytes(
            vale, company_name="NAWA SA", currency_code="PYG", paper_width=58
        )
        text = raw.split(b"\x1d\x6b")[0].decode("cp850", errors="replace")
        self.assertIn("VALE DE COMPRAS", text)
        self.assertIn("Innominado", text)
        self.assertIn("Confirma antes de usar", text)
        self.assertIn("NAWA SA", text)
        self.assertNotIn("1001", text)
        self.assertIn(b"\x1d\x48\x00", raw)

    def test_pos_template_tiene_dialogo_beneficiario(self):
        root = Path(application.__file__).resolve().parent
        page = (root / "templates/document_form.html").read_text(encoding="utf-8")
        self.assertIn('id="pos-vale-beneficiario"', page)
        self.assertIn("Innominado (Confirma antes de usar)", page)
        self.assertIn('name="vale_beneficiario"', page)

    def test_pos_js_bloquea_ocasional_y_pide_beneficiario(self):
        root = Path(application.__file__).resolve().parent
        script = (root / "static/pos.js").read_text(encoding="utf-8")
        self.assertIn("askValeBeneficiary", script)
        self.assertIn("vale_compras", script)
        self.assertIn("Consumidor final", script)

    def test_opciones_ventas_tienen_grupos_vales(self):
        root = Path(application.__file__).resolve().parent
        page = (root / "templates/article_options.html").read_text(encoding="utf-8")
        self.assertIn("venta_grupo_vales_compras", page)
        self.assertIn("venta_grupo_emisores_vales", page)
        self.assertIn("vale_options_installed", page)
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertIn("vale_option_form_context", source)
        # Regresión: pasar (valor,) a rows() adapta una tupla y PG rechaza bigint «()».
        self.assertNotIn('(sale_options_for_vales()["grupo_vales"],)', source)
        self.assertNotIn('(sale_options_for_vales()["grupo_emisores"],)', source)

    def test_listado_vales_en_menu_y_plantillas(self):
        root = Path(application.__file__).resolve().parent
        menu = (root / "templates/base.html").read_text(encoding="utf-8")
        self.assertIn("purchase_vouchers", menu)
        self.assertIn(">Vales<", menu)
        listing = (root / "templates/vales.html").read_text(encoding="utf-8")
        self.assertIn("Beneficiario", listing)
        self.assertIn("Factura origen", listing)
        self.assertIn("Canje", listing)
        detail = (root / "templates/vale.html").read_text(encoding="utf-8")
        self.assertIn("Volver a la lista", detail)

    def test_pos_canje_vale_ui_y_backend(self):
        root = Path(application.__file__).resolve().parent
        payments = (root / "static/pos-payments.js").read_text(encoding="utf-8")
        self.assertIn("needsVale", payments)
        self.assertIn("lookupVale", payments)
        self.assertIn("VALE:", payments)
        page = (root / "templates/document_form.html").read_text(encoding="utf-8")
        self.assertIn("pos-payment-vale-panel", page)
        self.assertIn("pos_vale_lookup", page)
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertIn("transition_sale_vales", source)
        self.assertIn('medio_nombre"] == "Vale"', source)
        self.assertNotIn("ensure_vales_schema(g.db)", source)
        self.assertIn("require_vales_schema", source)


class ValesComprasDbTest(unittest.TestCase):
    def setUp(self):
        with application.connection() as db:
            application.ensure_vales_schema(db)

    def test_cli_actualizar_vales(self):
        runner = application.app.test_cli_runner()
        result = runner.invoke(args=["actualizar-vales-compras"])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertIn("Vales de compras", result.output)

    def test_emite_un_vale_por_unidad(self):
        with application.app.test_request_context("/"):
            application.g.article_options = True
            application.g.user = {"empresa": 1, "usuario": "tester"}
            application.g.db = mock.Mock()
            db = mock.Mock()
            calls = {"n": 0}

            def execute(sql, params=None):
                result = mock.Mock()
                if "MAX(numero)" in sql:
                    result.fetchone.return_value = {"siguiente": 10}
                elif "FROM articulos" in sql:
                    result.fetchone.return_value = {"ok": 1}
                elif "INSERT INTO vales" in sql:
                    calls["n"] += 1
                    numero = params[1]
                    result.fetchone.return_value = {
                        "id": calls["n"],
                        "numero": numero,
                        "monto": params[5],
                        "beneficiario": params[7],
                        "validez_desde": params[3],
                        "validez_hasta": params[4],
                        "fecha_emision": params[2],
                        "estado": "Emitido",
                        "tipo": "compras_propios",
                    }
                elif "venta_grupo_vales" in sql:
                    result.fetchone.return_value = {"grupo_vales": 5, "grupo_emisores": None}
                else:
                    result.fetchone.return_value = None
                    result.fetchall.return_value = []
                return result

            db.execute.side_effect = execute
            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(application, "sale_options_for_vales", return_value={"grupo_vales": 5, "grupo_emisores": None}), \
                 mock.patch.object(application, "article_is_vale_compras", return_value=True):
                sale = {
                    "id": 99,
                    "emision": date(2026, 4, 12),
                    "moneda": 1,
                    "cliente": 20,
                    "numero": 555,
                    "sucursal": 1,
                    "caja_emision": None,
                }
                lines = [
                    {
                        "articulo": 77,
                        "cantidad": Decimal("3"),
                        "precio": Decimal("100000"),
                        "vale_beneficiario": "Ana Perez",
                    }
                ]
                issued = application.emit_vales_compras_propios(db, sale, lines, usuario="tester")
            self.assertEqual(len(issued), 3)
            self.assertEqual([v["numero"] for v in issued], [10, 11, 12])
            self.assertTrue(all(v["beneficiario"] == "Ana Perez" for v in issued))
            self.assertTrue(all(v["monto"] == Decimal("100000") for v in issued))
            self.assertEqual(issued[0]["validez_hasta"], date(2026, 4, 12) + timedelta(days=30))


if __name__ == "__main__":
    unittest.main()
