"""Vales de compras: emisión, ticket, opciones, listado, canje POS y schema sin DDL web.

Correr antes de empacar/subir:
  python -m unittest tests.test_vales_compras -v
"""
import hashlib
import inspect
import os
import secrets
import unittest
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from unittest import mock

os.environ.setdefault(
    "DATABASE_URL",
    "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass",
)
os.environ.setdefault(
    "DATABASE_URL_APP",
    "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass",
)
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application
import migraciones
from werkzeug.exceptions import HTTPException
from werkzeug.security import generate_password_hash

COMPANY = 1
PASSWORD = "PruebaNawa2026"
ROOT = Path(application.__file__).resolve().parent


def _source(*names):
    return "\n".join(inspect.getsource(getattr(application, name)) for name in names)


class ValesComprasStaticTest(unittest.TestCase):
    """Contratos de código/UI que no dependen de filas de negocio."""

    def test_escpos_code128_sin_hri_y_con_hri(self):
        sin_hri = application.escpos_code128_bytes(1001, hri=False)
        self.assertIn(b"\x1d\x48\x00", sin_hri)
        self.assertNotIn(b"\x1d\x48\x02", sin_hri)
        self.assertIn(b"\x1d\x6b\x49", sin_hri)
        self.assertIn(b"{B1001", sin_hri)
        con_hri = application.escpos_code128_bytes(88, hri=True)
        self.assertIn(b"\x1d\x48\x02", con_hri)
        with self.assertRaises(ValueError):
            application.escpos_code128_bytes("", hri=False)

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
        self.assertRegex(text, r"Monto.*100")
        self.assertNotIn("1001", text)
        self.assertIn(b"\x1d\x48\x00", raw)
        payload = application.build_vale_ticket_payload(vale, company_name="NAWA SA", currency_symbol="PYG")
        self.assertEqual(payload["numero"], 1001)
        self.assertEqual(payload["vale_id"], 7)
        self.assertIn(b"{B1001", payload["payload"])

    def test_format_vale_amount(self):
        self.assertIn("100", application.format_vale_amount(Decimal("100"), "PYG"))
        self.assertIn("PYG", application.format_vale_amount("50.5", "PYG"))

    def test_pos_template_tiene_dialogo_beneficiario_y_panel_canje(self):
        page = (ROOT / "templates/document_form.html").read_text(encoding="utf-8")
        self.assertIn('id="pos-vale-beneficiario"', page)
        self.assertIn("Innominado (Confirma antes de usar)", page)
        self.assertIn('data-default-beneficiario="Innominado (Confirma antes de usar)"', page)
        self.assertIn('data-vale-grupo=', page)
        self.assertIn('name="vale_beneficiario"', page)
        self.assertIn("1.42.2-f11-escape", page)
        self.assertIn("data-vale-check-url", page)
        self.assertIn("pos-vale-beneficiario-dialog", page)
        self.assertIn(">Aceptar<", page)
        self.assertNotIn(">Cancelar</button>", page.split("pos-vale-beneficiario-form", 1)[-1].split("</dialog>", 1)[0])
        self.assertNotIn(">Confirmar<", page.split("pos-vale-beneficiario-form", 1)[-1].split("</dialog>", 1)[0])
        self.assertIn("pos-payment-vale-panel", page)
        self.assertIn("pos_vale_lookup", page)
        self.assertIn("pos-vale-number", page)
        self.assertIn("pos-vale-lookup", page)
        css = (ROOT / "static/style.css").read_text(encoding="utf-8")
        self.assertIn(".pos-vale-beneficiario-dialog", css)
        self.assertIn(".pos-vale-beneficiario-field", css)

    def test_pos_js_bloquea_ocasional_y_pide_beneficiario(self):
        script = (ROOT / "static/pos.js").read_text(encoding="utf-8")
        self.assertIn("askValeBeneficiary", script)
        self.assertIn("isValeComprasArticle", script)
        self.assertIn("isOccasionalCustomer", script)
        self.assertIn("isValeComprasArticle", script)
        self.assertIn("resolveValeComprasArticle", script)
        self.assertIn("valeCheckUrl", script)
        self.assertIn("blockOccasionalValeSale", script)
        self.assertIn("resolveValeComprasArticle(article)", script)
        self.assertIn("vale_compras", script)
        self.assertIn("VALE_DEFAULT", script)
        self.assertIn("VALE_GRUPO", script)
        self.assertIn("Innominado (Confirma antes de usar)", script)
        self.assertIn("showModal", script)
        self.assertIn("label.startsWith('consumidor final')", script)
        # Regla confirmada: no vender vale a Consumidor final / ocasional.
        self.assertIn(
            "No se pueden vender vales de compras a Consumidor final. Seleccioná un cliente identificado.",
            script,
        )
        # Si es ocasional, corta antes de pedir beneficiario.
        self.assertIn("blockOccasionalValeSale();", script)
        self.assertIn("nunca abrir Beneficiario si es Consumidor final", script)
        self.assertIn("await askValeBeneficiary()", script)
        add_article = script.split("async function addArticle", 1)[1]
        self.assertLess(
            add_article.index("blockOccasionalValeSale();"),
            add_article.index("await askValeBeneficiary()"),
        )
        # Preload del default al abrir el diálogo (solo si ya hay cliente identificado).
        self.assertIn("valeInput.value = VALE_DEFAULT", script)
        # Escape cancela y vuelve al campo artículo sin salir de F11.
        self.assertIn("addEventListener('cancel'", script)
        self.assertIn("focusArticleField()", script)
        self.assertIn("pos-vale-beneficiario", script)
        self.assertIn("maintainPosFullscreen()", script)
        self.assertIn("sin salir de F11", script)
        # Escape nunca debe dejar salir de pantalla completa en el POS.
        self.assertIn("event.preventDefault()", script)
        self.assertIn("paymentDialogIsOpen()", script)
        self.assertIn("closeTopNonPaymentDialog()", script)
        self.assertIn("[0, 16, 50, 100, 200, 400]", script)
        # Fallo al abrir el diálogo no debe aceptar el default silenciosamente.
        self.assertRegex(
            script,
            r"No se pudo abrir el diálogo de beneficiario del vale[\s\S]*finish\(null\)",
        )
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertIn("No se pueden vender vales de compras a Consumidor final.", source)
        self.assertIn("Seleccioná un cliente identificado.", source)
        self.assertIn("def article_matches_vale_group", source)
        self.assertIn('item["vale_compras"] = bool(is_vale)', source)

    def test_pos_payments_js_canje_completo(self):
        payments = (ROOT / "static/pos-payments.js").read_text(encoding="utf-8")
        self.assertIn("needsVale", payments)
        self.assertIn("lookupVale", payments)
        self.assertIn("VALE:", payments)
        self.assertIn("requiere_vale", payments)
        self.assertIn("valeLookupUrl", payments)
        self.assertIn("pos-vale-id", payments)
        # Importe del cobro toma el monto del vale (completo, sin editar).
        self.assertRegex(payments, r"amount\.value\s*=\s*.*valeAmountValue|vale\.monto")
        self.assertIn("amount.readOnly = true", payments)
        self.assertIn("No se permite canje parcial", payments)
        self.assertIn("valeNumber?.focus()", payments)
        self.assertIn("/^\\d+$/", payments)
        # Vale + Consumidor final: error y no abrir ventana de canje.
        self.assertIn("isValeMediumButton", payments)
        self.assertIn(
            "No se permiten pagos con vale para Consumidor final. Cambiá el cliente.",
            payments,
        )
        self.assertIn("needsVale(type) && isFinalConsumerCustomer()", payments)
        self.assertIn("isValeMediumButton(medium) && isFinalConsumerCustomer()", payments)
        # Escape en canje Vale cierra pagos y vuelve al artículo sin salir de F11.
        self.assertIn("enteringPayment && chosen && needsVale(chosen)", payments)
        self.assertIn("closePaymentsToSale()", payments)
        self.assertIn("restorePosFullscreen()", payments)
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertIn(
            "No se permiten pagos con vale para Consumidor final. Cambiá el cliente.",
            source,
        )
        self.assertIn("create_vale_redemption_credit_notes", source)
        self.assertIn("vale_redemption_credit_note_lines", source)
        self.assertIn("load_vale_redemption_credit_notes", source)
        self.assertIn("VALE_REDEMPTION_NC_MOTIVO_PREFIX", source)
        self.assertIn("beneficiario por defecto", source)
        self.assertIn("silent_print_sale_ticket(note[\"id\"])", source)
        nc_src = inspect.getsource(application.create_vale_redemption_credit_notes)
        self.assertIn("FROM monedas WHERE id=%s", nc_src)
        self.assertNotIn('precision_for("monedas", sale["moneda"]', nc_src)

    def test_opciones_ventas_condicionan_grupos_vales(self):
        page = (ROOT / "templates/article_options.html").read_text(encoding="utf-8")
        self.assertIn("venta_grupo_vales_compras", page)
        self.assertIn("venta_grupo_emisores_vales", page)
        self.assertIn("vale_options_installed", page)
        self.assertIn("{% if vale_options_installed %}", page)

    def test_listado_vales_en_menu_y_plantillas(self):
        menu = (ROOT / "templates/base.html").read_text(encoding="utf-8")
        self.assertIn("nav_link('vales','Vales'", menu)
        self.assertIn("1.20.264-vales-window", menu)
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertIn('"vales": "Vales"', source)
        self.assertIn('"vales": """SELECT v.id', source)
        listing = (ROOT / "templates/list.html").read_text(encoding="utf-8")
        self.assertIn("'vales'", listing)
        self.assertIn("purchase_voucher", listing)
        self.assertIn("factura_origen", listing)
        self.assertIn("Beneficiario", listing)
        detail = (ROOT / "templates/vale.html").read_text(encoding="utf-8")
        self.assertIn("Volver a la lista", detail)
        self.assertIn("listing", detail)
        self.assertIn('value="aprobar"', detail)
        self.assertIn('value="desaprobar"', detail)
        self.assertIn('value="anular"', detail)
        self.assertIn('value="guardar"', detail)
        self.assertIn('name="beneficiario"', detail)
        self.assertIn("transaction_status", detail)
        self.assertIn("audit_grid", detail)
        self.assertIn("Auditoría", detail)
        profiles = (ROOT / "security_profiles.py").read_text(encoding="utf-8")
        self.assertIn('"vales"', profiles)
        self.assertRegex(profiles, r'TRANSACTIONS = set\("[^"]*\bvales\b')
        self.assertNotRegex(profiles, r'READ_ONLY = \{[^}]*"vales"')

    def test_vales_abre_como_ventana_de_registros(self):
        """Igual que facturas: /vales es listado; /vales/<id> es ficha en record-windows."""
        import re

        script = (ROOT / "static/record-windows.js").read_text(encoding="utf-8")
        # Misma lógica que listingUrl / recordUrl (origen local, sin exportar/imprimir).
        listing_re = re.compile(
            r"^/(?:seguridad/(?:perfiles|asignaciones)|listado/[^/]+|vales|ventas/recibos|"
            r"finanzas/(?:cambio-divisas|pagos-proveedores|reportes/(?:mayor-bancos|cheques-propios|cuentas-a-(?:cobrar|pagar)))|"
            r"(?:ventas|compras)/reportes/(?:facturas|libro-iva)|"
            r"contabilidad/reportes/(?:diario|mayor|inventario-fiscal/(?:articulos|clientes|proveedores)|"
            r"estados/(?:balance|analitico|resultados)))/?$"
        )
        record_re = re.compile(
            r"^/(?:catalogo/[^/]+/(?:vista|editar)(?:/\d+)?|ficha/[^/]+|documento/\d+(?:/comprobante)?|"
            r"nuevo/[^/]+(?:/\d+)?|vales/\d+|ventas/(?:recibos/(?:nuevo|\d+(?:/imprimir)?)|\d+/editar|"
            r"ordenes/(?:nueva|\d+))|compras/(?:\d+/editar|ordenes/(?:nueva|\d+))|"
            r"inventario/(?:documentos/[^/]+/(?:nuevo|\d+)|conteos/nuevo|[^/]+/\d+)|"
            r"seguridad/historia/(?:opciones|reportes|[a-z_]+/\d+)|seguridad/perfiles/(?:nuevo|\d+)|"
            r"configuracion/opciones|contabilidad/asientos/\d+|caja/(?:abrir|\d+)|"
            r"finanzas/(?:movimientos|cambio-divisas|pagos-proveedores|depositos|conciliaciones)/"
            r"(?:nuevo|\d+(?:/imprimir)?)|finanzas/chequeras/\d+/plantilla-impresion|"
            r"finanzas/cheques-propios/\d+/imprimir)/?$"
        )
        self.assertIn(r"listado\/[^/]+|vales|ventas\/recibos", script)
        self.assertIn(r"vales\/\d+", script)
        self.assertTrue(listing_re.match("/vales"))
        self.assertTrue(listing_re.match("/vales/"))
        self.assertTrue(listing_re.match("/listado/ventas"))
        self.assertTrue(listing_re.match("/listado/vales"))
        self.assertFalse(listing_re.match("/vales/12"))
        self.assertTrue(record_re.match("/vales/12"))
        self.assertTrue(record_re.match("/vales/12/"))
        self.assertFalse(record_re.match("/vales"))
        self.assertFalse(record_re.match("/listado/vales"))
        self.assertIn("Cerrar ventana", script)
        self.assertIn("Minimizar ventana", script)
        self.assertIn("Maximizar ventana", script)
        # Listados ocultan minimizar (igual que ventas); sí tienen cerrar/maximizar.
        self.assertIn("record.minimize.hidden = record.isListing && !bankReport", script)

    def test_web_no_ejecuta_ddl_de_vales(self):
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertNotIn("ensure_vales_schema(g.db)", source)
        self.assertIn("require_vales_schema", source)
        self.assertIn("vale_option_form_context", source)
        # Regresión Opciones Generales: tupla a rows() → PG 22P02 bigint «()».
        self.assertNotIn('(sale_options_for_vales()["grupo_vales"],)', source)
        self.assertNotIn('(sale_options_for_vales()["grupo_emisores"],)', source)
        for fn in (
            "purchase_vouchers",
            "purchase_voucher",
            "emit_vales_compras_propios",
            "load_vales_for_sale",
            "lookup_vale_for_redemption",
            "transition_sale_vales",
            "pos_vale_lookup",
            "save_general_options",
        ):
            body = inspect.getsource(getattr(application, fn))
            self.assertNotIn("ensure_vales_schema(", body, msg=fn)
        self.assertIn("ensure_vales_schema(db)", source)
        self.assertIn('actualizar-vales-compras', source)
        apply_src = inspect.getsource(application.apply_schema)
        self.assertIn("ensure_vales_schema(", apply_src)

    def test_migracion_sql_y_comando_tracked(self):
        self.assertTrue(migraciones.is_tracked("actualizar-vales-compras"))
        compras = (ROOT / "migracion_vales_compras.sql").read_text(encoding="utf-8")
        canje = (ROOT / "migracion_vales_canje.sql").read_text(encoding="utf-8")
        self.assertIn("venta_grupo_vales_compras", compras)
        self.assertIn("CREATE TABLE IF NOT EXISTS public.vales", compras)
        self.assertIn("documento_pagos", canje)
        self.assertIn("canje_documento", canje)
        ensure = inspect.getsource(application.ensure_vales_schema)
        self.assertIn("migracion_vales_compras.sql", ensure)
        self.assertIn("migracion_vales_canje.sql", ensure)
        self.assertIn("migracion_vales_transaccional.sql", ensure)
        transaccional = (ROOT / "migracion_vales_transaccional.sql").read_text(encoding="utf-8")
        self.assertIn("ADD COLUMN IF NOT EXISTS aprobado", transaccional)
        self.assertIn("ADD COLUMN IF NOT EXISTS anulado", transaccional)
        self.assertIn("aprobado = false", transaccional)
        self.assertIn("anulado = false", transaccional)

    def test_zip_empaquetado_excluye_env_real(self):
        script = (ROOT / "empaquetar_zip.sh").read_text(encoding="utf-8")
        self.assertIn("pos-nawa.env", script)
        self.assertRegex(script, r"exclude|\.env|ENV")
        # No anidar ZIPs: inflan la descarga de forma absurda.
        self.assertIn("--exclude='*.zip'", script)
        self.assertIn("zip -9", script)
        self.assertIn("ZIP anidados", script)


class ValesComprasLogicTest(unittest.TestCase):
    """Reglas de emisión, lookup y contexto de opciones (sin depender del estado UI)."""

    def test_require_vales_schema_falla_si_falta(self):
        with application.app.test_request_context("/"):
            with mock.patch.object(application, "vales_schema_installed", return_value=False):
                with self.assertRaises(ValueError) as ctx:
                    application.require_vales_schema()
                self.assertIn("actualizar-vales-compras", str(ctx.exception))

    def test_menu_vales_usa_schema_base_no_exige_aprobado(self):
        """Sin migración transaccional el menú no debe desaparecer."""
        source = Path(application.__file__).read_text(encoding="utf-8")
        self.assertIn("def vales_base_schema_installed", source)
        can_list = inspect.getsource(application.can_list)
        self.assertIn("vales_base_schema_installed()", can_list)
        self.assertNotIn('section == "vales" and not vales_schema_installed()', can_list)
        with application.app.test_request_context("/"):
            application.g.user = {"empresa": 1, "rol": "Administrador"}
            with mock.patch.object(application, "vales_base_schema_installed", return_value=True), \
                 mock.patch.object(application, "vales_schema_installed", return_value=False), \
                 mock.patch.object(application, "is_admin", return_value=True), \
                 mock.patch.object(application, "security_installed", return_value=False):
                self.assertTrue(application.can_list("vales"))
            with mock.patch.object(application, "vales_base_schema_installed", return_value=False), \
                 mock.patch.object(application, "is_admin", return_value=True), \
                 mock.patch.object(application, "security_installed", return_value=False):
                self.assertFalse(application.can_list("vales"))

    def test_article_matches_vale_group_y_sale_options_sin_article_options(self):
        self.assertTrue(application.article_matches_vale_group(7, 7))
        self.assertTrue(application.article_matches_vale_group("7", 7))
        self.assertFalse(application.article_matches_vale_group(7, 8))
        self.assertFalse(application.article_matches_vale_group(None, 7))
        self.assertFalse(application.article_matches_vale_group(7, None))
        with application.app.test_request_context("/"):
            application.g.article_options = False
            application.g.user = {"empresa": COMPANY}
            with mock.patch.object(application, "vale_options_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "one",
                     return_value={"grupo_vales": 3, "grupo_emisores": None},
                 ):
                options = application.sale_options_for_vales()
            self.assertEqual(options["grupo_vales"], 3)

    def test_emit_sin_schema_no_hace_nada(self):
        with application.app.test_request_context("/"):
            application.g.user = {"empresa": 1, "usuario": "t"}
            with mock.patch.object(application, "vales_schema_installed", return_value=False):
                issued = application.emit_vales_compras_propios(mock.Mock(), {"id": 1}, [])
        self.assertEqual(issued, [])

    def test_load_vales_sin_schema_vacio(self):
        with application.app.test_request_context("/"):
            with mock.patch.object(application, "vales_schema_installed", return_value=False):
                self.assertEqual(application.load_vales_for_sale(mock.Mock(), 1), [])

    def test_emit_rechaza_cantidad_fraccionaria_y_precio_cero(self):
        with application.app.test_request_context("/"):
            application.g.article_options = True
            application.g.user = {"empresa": 1, "usuario": "tester"}
            sale = {
                "id": 99,
                "emision": date(2026, 4, 12),
                "moneda": 1,
                "cliente": 20,
                "numero": 555,
                "sucursal": 1,
                "caja_emision": None,
            }
            db = mock.Mock()
            result = mock.Mock()
            result.fetchone.return_value = {"siguiente": 1}
            db.execute.return_value = result
            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "sale_options_for_vales",
                     return_value={"grupo_vales": 5, "grupo_emisores": None},
                 ), \
                 mock.patch.object(application, "article_is_vale_compras", return_value=True):
                with self.assertRaises(ValueError) as frac:
                    application.emit_vales_compras_propios(
                        db,
                        sale,
                        [{"articulo": 1, "cantidad": Decimal("1.5"), "precio": Decimal("10")}],
                    )
                self.assertIn("enteras", str(frac.exception))
                with self.assertRaises(ValueError) as zero:
                    application.emit_vales_compras_propios(
                        db,
                        sale,
                        [{"articulo": 1, "cantidad": Decimal("1"), "precio": Decimal("0")}],
                    )
                self.assertIn("mayor a cero", str(zero.exception))

    def test_emite_un_vale_por_unidad_con_beneficiario_default(self):
        with application.app.test_request_context("/"):
            application.g.article_options = True
            application.g.user = {"empresa": 1, "usuario": "tester"}
            db = mock.Mock()
            calls = {"n": 0}

            def execute(sql, params=None):
                result = mock.Mock()
                if "MAX(numero)" in sql:
                    result.fetchone.return_value = {"siguiente": 10}
                elif "INSERT INTO vales" in sql:
                    calls["n"] += 1
                    result.fetchone.return_value = {
                        "id": calls["n"],
                        "numero": params[1],
                        "monto": params[5],
                        "beneficiario": params[7],
                        "validez_desde": params[3],
                        "validez_hasta": params[4],
                        "fecha_emision": params[2],
                        "estado": "Emitido",
                        "tipo": "compras_propios",
                        "aprobado": False,
                        "anulado": False,
                    }
                else:
                    result.fetchone.return_value = None
                    result.fetchall.return_value = []
                return result

            db.execute.side_effect = execute
            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "sale_options_for_vales",
                     return_value={"grupo_vales": 5, "grupo_emisores": None},
                 ), \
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
                issued = application.emit_vales_compras_propios(
                    db,
                    sale,
                    [
                        {
                            "articulo": 77,
                            "cantidad": Decimal("3"),
                            "precio": Decimal("100000"),
                            "vale_beneficiario": "Ana Perez",
                        }
                    ],
                    usuario="tester",
                )
                defaulted = application.emit_vales_compras_propios(
                    db,
                    sale,
                    [{"articulo": 77, "cantidad": Decimal("1"), "precio": Decimal("50")}],
                    usuario="tester",
                )
            self.assertEqual(len(issued), 3)
            self.assertEqual([v["numero"] for v in issued], [10, 11, 12])
            self.assertTrue(all(v["beneficiario"] == "Ana Perez" for v in issued))
            self.assertTrue(all(v["aprobado"] is False for v in issued))
            self.assertTrue(all(v["anulado"] is False for v in issued))
            self.assertEqual(issued[0]["validez_hasta"], date(2026, 4, 12) + timedelta(days=30))
            self.assertEqual(defaulted[0]["beneficiario"], application.VALE_BENEFICIARIO_DEFAULT)
            insert_sql = next(
                call.args[0] for call in db.execute.call_args_list if "INSERT INTO vales" in call.args[0]
            )
            self.assertIn("aprobado, anulado", insert_sql)
            self.assertIn("false,false", insert_sql)

    def test_vale_option_form_context_pasa_escalares_a_rows(self):
        captured = []

        def fake_rows(query, *values):
            captured.append(values)
            return []

        with application.app.test_request_context("/"):
            application.g.article_options = True
            with mock.patch.object(application, "vale_options_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "sale_options_for_vales",
                     return_value={"grupo_vales": None, "grupo_emisores": None},
                 ), \
                 mock.patch.object(application, "rows", side_effect=fake_rows):
                ctx = application.vale_option_form_context()
            self.assertTrue(ctx["vale_options_installed"])
            self.assertEqual(ctx["vale_options"]["grupo_vales"], None)
            self.assertEqual(len(captured), 2)
            for values in captured:
                self.assertEqual(len(values), 1)
                self.assertIsNone(values[0])
                self.assertFalse(isinstance(values[0], tuple))

    def test_vale_option_form_context_sin_schema_no_consulta_grupos(self):
        with application.app.test_request_context("/"):
            application.g.article_options = True
            with mock.patch.object(application, "vale_options_installed", return_value=False), \
                 mock.patch.object(application, "rows") as rows_mock:
                ctx = application.vale_option_form_context()
            rows_mock.assert_not_called()
            self.assertFalse(ctx["vale_options_installed"])
            self.assertEqual(ctx["article_group_choices"], [])
            self.assertEqual(ctx["issuer_group_choices"], [])

    def test_lookup_vale_validaciones(self):
        today = date(2026, 4, 15)
        base = {
            "id": 9,
            "numero": 1001,
            "tipo": "compras_propios",
            "estado": "Emitido",
            "aprobado": True,
            "anulado": False,
            "monto": Decimal("100"),
            "moneda": 1,
            "moneda_codigo": "PYG",
            "beneficiario": "Ana Perez",
            "validez_desde": date(2026, 4, 1),
            "validez_hasta": date(2026, 4, 30),
            "fecha_emision": date(2026, 4, 1),
            "articulo": 7,
            "origen_documento": 55,
            "origen_tipo": "Factura",
        }
        with application.app.test_request_context("/"):
            application.g.user = {"empresa": 1}
            with mock.patch.object(application, "require_vales_schema"), \
                 mock.patch.object(application, "one") as one_mock:
                one_mock.return_value = None
                with self.assertRaises(ValueError) as missing:
                    application.lookup_vale_for_redemption("999", currency_id=1, as_of=today)
                self.assertIn("No existe", str(missing.exception))

                one_mock.return_value = {**base, "tipo": "descuentos"}
                with self.assertRaises(ValueError) as tipo:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("propios", str(tipo.exception))

                one_mock.return_value = {**base, "anulado": True}
                with self.assertRaises(ValueError) as anulado:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("anulado", str(anulado.exception).lower())

                one_mock.return_value = {**base, "aprobado": False}
                with self.assertRaises(ValueError) as pendiente:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("aprobado", str(pendiente.exception).lower())

                one_mock.return_value = {
                    **base,
                    "beneficiario": application.VALE_BENEFICIARIO_DEFAULT,
                }
                with self.assertRaises(ValueError) as innominado:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("beneficiario", str(innominado.exception).lower())

                one_mock.return_value = {**base, "estado": "Canjeado"}
                with self.assertRaises(ValueError) as estado:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("Canjeado", str(estado.exception))

                one_mock.return_value = base
                with self.assertRaises(ValueError) as moneda:
                    application.lookup_vale_for_redemption("1001", currency_id=2, as_of=today)
                self.assertIn("moneda", str(moneda.exception).lower())

                one_mock.side_effect = [
                    {**base, "validez_hasta": date(2026, 4, 10)},
                ]
                with self.assertRaises(ValueError) as vigencia:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("vigente", str(vigencia.exception))

                one_mock.side_effect = [base, {"id": 1}]
                with self.assertRaises(ValueError) as linked:
                    application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertIn("vinculado", str(linked.exception))

                one_mock.side_effect = [base, None]
                found = application.lookup_vale_for_redemption("1001", currency_id=1, as_of=today)
                self.assertEqual(found["id"], 9)

                with self.assertRaises(ValueError):
                    application.lookup_vale_for_redemption("ABC", currency_id=1, as_of=today)

    def test_transition_sale_vales_aprueba_y_revierte(self):
        with application.app.test_request_context("/"):
            application.g.user = {"empresa": 1, "usuario": "cajero"}
            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "rows",
                     return_value=[{"id": 3, "numero": 10, "estado": "Emitido", "pago_id": 44}],
                 ), \
                 mock.patch.object(application, "sql") as sql_mock:
                application.transition_sale_vales(100, "Emitido", "Canjeado")
            self.assertTrue(sql_mock.called)
            update_sql = sql_mock.call_args[0][0]
            self.assertIn("Canjeado", update_sql)
            self.assertEqual(sql_mock.call_args[0][1], 100)

            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "rows",
                     return_value=[{"id": 3, "numero": 10, "estado": "Canjeado", "pago_id": 44}],
                 ), \
                 mock.patch.object(application, "sql") as sql_mock:
                application.transition_sale_vales(100, "Canjeado", "Emitido")
            self.assertIn("Emitido", sql_mock.call_args[0][0])

            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(
                     application,
                     "rows",
                     return_value=[{"id": 3, "numero": 10, "estado": "Anulado", "pago_id": 44}],
                 ):
                with self.assertRaises(ValueError) as bad:
                    application.transition_sale_vales(100, "Emitido", "Canjeado")
                self.assertIn("Anulado", str(bad.exception))

    def test_nc_canje_usa_decimales_por_id_moneda(self):
        """documentos.moneda es id; no pasar el id a precision_for(codigo)."""
        sale = {
            "id": 50,
            "sucursal": 1,
            "deposito": 1,
            "cliente": 2,
            "sesion": 3,
            "lista": 1,
            "emision": date(2026, 12, 5),
            "condicion": "Contado",
            "vencimiento": date(2026, 12, 5),
            "numero_legal": "001-001-0000099",
            "caja_emision": 1,
            "moneda": 1,
            "termino_pago": None,
            "moneda_local": 1,
            "tasa_cambio": None,
            "tasa_aplicada": None,
            "conversion": None,
            "total_local": Decimal("200000"),
            "total": Decimal("200000"),
            "copia_ticket": {},
        }
        line = {
            "vale_id": 9,
            "vale_numero": 4,
            "articulo": 7,
            "codigo": "VALE",
            "descripcion": "Vale compras",
            "unidad": "UN",
            "barras": None,
            "iva": Decimal("10"),
            "importe_iva": Decimal("18182"),
            "precio": Decimal("200000"),
            "total": Decimal("200000"),
            "beneficiario": "Fulano",
        }
        one_calls = []

        def fake_one(query, *values):
            one_calls.append((query, values))
            q = " ".join(str(query).split())
            if "FROM documentos WHERE id=%s AND tipo='Venta'" in q:
                return sale
            if "FROM monedas WHERE id=%s" in q:
                self.assertEqual(values[0], 1)
                return {"decimales": 0}
            if "INSERT INTO documentos" in q:
                self.assertIn("solicitud", q)
                # solicitud debe ser UUID (NOT NULL en documentos).
                solicitud = next(
                    (v for v in values if hasattr(v, "hex") or isinstance(v, application.uuid.UUID)),
                    None,
                )
                self.assertIsNotNone(solicitud)
                return {"id": 88}
            if "INSERT INTO documento_articulos" in q:
                return {"id": 1}
            return None

        with application.app.test_request_context("/"):
            application.g.user = {"id": 1, "empresa": 1}
            with mock.patch.object(application, "vales_schema_installed", return_value=True), \
                 mock.patch.object(application, "has_credit_note", return_value=False), \
                 mock.patch.object(
                     application, "vale_redemption_credit_note_lines", return_value=[line]
                 ), \
                 mock.patch.object(application, "one", side_effect=fake_one), \
                 mock.patch.object(application, "sql"), \
                 mock.patch.object(application, "approve_issued_document"), \
                 mock.patch.object(
                     application, "sale_balance", return_value=Decimal("200000")
                 ), \
                 mock.patch.object(application, "precision_for") as prec_mock:
                note_ids = application.create_vale_redemption_credit_notes(50)
        self.assertEqual(note_ids, [88])
        prec_mock.assert_not_called()
        self.assertTrue(
            any("FROM monedas WHERE id=%s" in " ".join(str(q).split()) for q, _ in one_calls)
        )
        nc_src = inspect.getsource(application.create_vale_redemption_credit_notes)
        self.assertIn("uuid.uuid4()", nc_src)
        self.assertIn("solicitud", nc_src)

    def test_purchase_vouchers_redirige_al_listado(self):
        with application.app.test_request_context("/vales"):
            application.g.user = {"empresa": 1, "sucursal": 1, "usuario": "a", "rol": "Administrador"}
            with mock.patch.object(application, "can_list", return_value=True):
                response = application.purchase_vouchers()
            self.assertEqual(response.status_code, 302)
            self.assertIn("/listado/vales", response.headers["Location"])

    def test_listado_vales_503_si_falta_schema(self):
        with application.app.test_request_context("/listado/vales"):
            application.g.user = {"empresa": 1, "sucursal": 1, "usuario": "a", "rol": "Administrador"}
            with mock.patch.object(application, "can_list", return_value=True), \
                 mock.patch.object(application, "vales_schema_installed", return_value=False), \
                 mock.patch.object(application, "is_admin", return_value=True), \
                 mock.patch.object(application, "security_installed", return_value=False):
                with self.assertRaises(HTTPException) as ctx:
                    application.listing("vales")
                self.assertEqual(ctx.exception.code, 503)

    def test_pos_vale_lookup_sin_schema_y_sin_moneda(self):
        with application.app.test_request_context("/pos/vales/buscar"):
            application.g.user = {"empresa": 1}
            with mock.patch.object(application, "can_list", return_value=True), \
                 mock.patch.object(application, "vales_schema_installed", return_value=False):
                body, status = application.pos_vale_lookup()
            self.assertEqual(status, 409)
            self.assertFalse(body["ok"])

        with application.app.test_request_context("/pos/vales/buscar?numero=1"):
            application.g.user = {"empresa": 1}
            with mock.patch.object(application, "can_list", return_value=True), \
                 mock.patch.object(application, "vales_schema_installed", return_value=True):
                body, status = application.pos_vale_lookup()
            self.assertEqual(status, 400)
            self.assertIn("moneda", body["error"].lower())


class ValesComprasDbTest(unittest.TestCase):
    """Migración, CLI e integridad de columnas en la base de pruebas."""

    def setUp(self):
        with application.connection() as db:
            application.ensure_vales_schema(db)

    def test_cli_actualizar_vales(self):
        runner = application.app.test_cli_runner()
        result = runner.invoke(args=["actualizar-vales-compras"])
        self.assertEqual(result.exit_code, 0, result.output)
        self.assertIn("Vales de compras", result.output)

    def test_schema_columnas_y_flags(self):
        with application.connection() as db:
            for table, column in (
                ("opciones", "venta_grupo_vales_compras"),
                ("opciones", "venta_grupo_emisores_vales"),
                ("documento_pagos", "vale"),
                ("documento_articulos", "vale_beneficiario"),
                ("vales", "canje_documento"),
                ("vales", "canje_pago"),
                ("vales", "aprobado"),
                ("vales", "anulado"),
                ("vales", "version"),
                ("vales", "aprobado_en"),
                ("vales", "desaprobado_en"),
                ("vales", "anulado_en"),
                ("vales", "editado_en"),
            ):
                row = db.execute(
                    """SELECT 1 AS ok FROM information_schema.columns
                       WHERE table_schema='public' AND table_name=%s AND column_name=%s""",
                    (table, column),
                ).fetchone()
                self.assertIsNotNone(row, msg=f"{table}.{column}")
            self.assertIsNotNone(
                db.execute("SELECT to_regclass('public.vales') AS t").fetchone()["t"]
            )
        with application.app.test_request_context("/"):
            application.g.article_options = True
            application.g.user = {"empresa": COMPANY}
            with application.connection() as db:
                application.g.db = db
                application.g.pop("vales_schema_installed", None)
                application.g.pop("vale_options_installed", None)
                self.assertTrue(application.vales_schema_installed())
                self.assertTrue(application.vale_options_installed())
                options = application.sale_options_for_vales()
                self.assertIn("grupo_vales", options)
                self.assertIn("grupo_emisores", options)


class ValesComprasHttpTest(unittest.TestCase):
    """HTTP: Opciones Generales y listado /vales con sesión real."""

    @classmethod
    def setUpClass(cls):
        application.app.config["TESTING"] = True
        cls.client = application.app.test_client()
        cls.token = secrets.token_urlsafe(32)
        cls.browser = hashlib.sha256(cls.token.encode()).hexdigest()
        with application.connection() as db:
            application.ensure_vales_schema(db)
            user = db.execute(
                """SELECT id,sucursal,usuario FROM usuarios
                   WHERE empresa_id=%s AND sucursal IS NOT NULL AND rol='Administrador'
                   ORDER BY id LIMIT 1""",
                (COMPANY,),
            ).fetchone()
            if not user:
                raise unittest.SkipTest("No hay administrador de prueba en la base")
            cls.username = user["usuario"]
            cls.branch_id = user["sucursal"]
            db.execute(
                "UPDATE usuarios SET clave_hash=%s WHERE id=%s",
                (generate_password_hash(PASSWORD), user["id"]),
            )
            box = db.execute(
                """SELECT c.id FROM cajas c
                   JOIN computadoras e ON e.id=c.computadora
                   WHERE e.empresa_id=%s AND e.sucursal=%s AND c.activo
                   ORDER BY c.id LIMIT 1""",
                (COMPANY, user["sucursal"]),
            ).fetchone()
            cls.box_id = box["id"] if box else None
            if cls.box_id:
                db.execute(
                    """UPDATE cajas SET navegador_reserva=%s,reservada_en=now(),reservada_por=%s
                       WHERE id=%s""",
                    (cls.browser, cls.username, cls.box_id),
                )
            db.commit()

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "box_id", None):
            with application.connection() as db:
                db.execute(
                    """UPDATE cajas SET navegador_reserva=NULL,reservada_en=NULL,reservada_por=NULL
                       WHERE id=%s AND navegador_reserva=%s""",
                    (cls.box_id, cls.browser),
                )
                db.commit()

    def setUp(self):
        page = self.client.get("/login")
        token = page.get_data(as_text=True).split('name="csrf" value="')[1].split('"')[0]
        self.client.post(
            "/login",
            data={
                "csrf": token,
                "empresa": COMPANY,
                "usuario": self.username,
                "clave": PASSWORD,
            },
        )
        if self.box_id:
            self.client.set_cookie(application.BOX_COOKIE, self.token)

    def test_opciones_generales_abre_sin_error_22p02(self):
        response = self.client.get("/configuracion/opciones?pestana=ventas")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:500])
        body = response.get_data(as_text=True)
        self.assertNotIn("Revisá los datos. Hay un valor inválido", body)
        self.assertNotIn("sintaxis de entrada no es válida para tipo bigint", body)
        self.assertIn("Opciones", body)
        self.assertIn('name="venta_grupo_vales_compras"', body)
        self.assertIn('name="venta_grupo_emisores_vales"', body)

    def test_listado_vales_abre(self):
        redirected = self.client.get("/vales")
        self.assertEqual(redirected.status_code, 302)
        self.assertIn("/listado/vales", redirected.headers["Location"])
        response = self.client.get("/listado/vales")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:500])
        body = response.get_data(as_text=True)
        self.assertIn("Beneficiario", body)
        self.assertIn("Aprob.", body)
        self.assertIn("Anul.", body)
        self.assertIn('data-list-section="vales"', body)
        self.assertIn("Exportar", body)
        self.assertIn("Por página", body)
        self.assertIn("Filtrar", body)
        self.assertIn("Limpiar", body)
        self.assertIn("record-windows.js", body)
        self.assertIn("1.20.264-vales-window", body)
        self.assertNotIn("debe ser dueño de la tabla", body)

    def test_pos_vale_lookup_numero_invalido(self):
        response = self.client.get("/pos/vales/buscar?numero=no-es-numero&moneda=1")
        self.assertEqual(response.status_code, 409)
        payload = response.get_json()
        self.assertFalse(payload["ok"])
        self.assertIn("número", payload["error"].lower())

    def test_pos_incluye_dialogo_beneficiario_con_default(self):
        response = self.client.get("/pos")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True)[:400])
        body = response.get_data(as_text=True)
        self.assertIn('id="pos-vale-beneficiario"', body)
        self.assertIn('data-default-beneficiario="Innominado (Confirma antes de usar)"', body)
        self.assertIn("1.42.2-f11-escape", body)
        self.assertIn("articulo-es-vale", body)
        self.assertIn(">Aceptar<", body)
        self.assertIn('name="vale_beneficiario"', body)

    def test_buscar_articulo_marca_vale_compras_segun_grupo(self):
        with application.connection() as db:
            previous = db.execute(
                "SELECT venta_grupo_vales_compras FROM opciones WHERE empresa_id=%s",
                (COMPANY,),
            ).fetchone()["venta_grupo_vales_compras"]
            article = db.execute(
                """SELECT id,codigo,grupo FROM articulos
                   WHERE empresa_id=%s AND grupo IS NOT NULL AND activo
                   ORDER BY id LIMIT 1""",
                (COMPANY,),
            ).fetchone()
            other = db.execute(
                """SELECT id,codigo,grupo FROM articulos
                   WHERE empresa_id=%s AND activo AND grupo IS DISTINCT FROM %s
                   ORDER BY id LIMIT 1""",
                (COMPANY, article["grupo"]),
            ).fetchone()
            db.execute(
                "UPDATE opciones SET venta_grupo_vales_compras=%s WHERE empresa_id=%s",
                (article["grupo"], COMPANY),
            )
            db.commit()
        try:
            hit = self.client.get(
                f"/articulos/buscar?scope=ventas&exacto=1&q={article['codigo']}"
            ).get_json()["articulos"][0]
            self.assertIs(hit.get("vale_compras"), True)
            self.assertEqual(hit.get("grupo"), article["grupo"])
            self.assertEqual(hit.get("vale_grupo"), article["grupo"])
            self.assertEqual(hit.get("decimales_cantidad"), 0)
            if other:
                miss = self.client.get(
                    f"/articulos/buscar?scope=ventas&exacto=1&q={other['codigo']}"
                ).get_json()["articulos"][0]
                self.assertIs(miss.get("vale_compras"), False)
                self.assertEqual(miss.get("vale_grupo"), article["grupo"])
            pos = self.client.get("/pos").get_data(as_text=True)
            self.assertIn(f'data-vale-grupo="{article["grupo"]}"', pos)
            self.assertIn("articulo-es-vale", pos)
            check = self.client.get(
                f"/pos/articulo-es-vale?articulo={article['id']}"
            ).get_json()
            self.assertTrue(check["ok"])
            self.assertIs(check["vale_compras"], True)
            self.assertEqual(check["grupo_vales"], article["grupo"])
            if other:
                miss_check = self.client.get(
                    f"/pos/articulo-es-vale?articulo={other['id']}"
                ).get_json()
                self.assertTrue(miss_check["ok"])
                self.assertIs(miss_check["vale_compras"], False)
        finally:
            with application.connection() as db:
                db.execute(
                    "UPDATE opciones SET venta_grupo_vales_compras=%s WHERE empresa_id=%s",
                    (previous, COMPANY),
                )
                db.commit()


class ValesComprasRedemptionDbTest(unittest.TestCase):
    """Alta temporal de vale y reglas de canje contra PostgreSQL."""

    @classmethod
    def setUpClass(cls):
        with application.connection() as db:
            application.ensure_vales_schema(db)
            currency = db.execute(
                "SELECT id,codigo FROM monedas WHERE activo ORDER BY local DESC,id LIMIT 1"
            ).fetchone()
            cls.currency_id = currency["id"]
            cls.currency_code = currency["codigo"]
            other = db.execute(
                "SELECT id FROM monedas WHERE activo AND id<>%s ORDER BY id LIMIT 1",
                (cls.currency_id,),
            ).fetchone()
            cls.other_currency = other["id"] if other else None

    def setUp(self):
        self.vale_ids = []
        with application.connection() as db:
            application.ensure_vales_schema(db)
            numero = db.execute(
                "SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM vales WHERE empresa_id=%s",
                (COMPANY,),
            ).fetchone()["n"]
            self.numero = int(numero) + 900000  # rango alto para no chocar con datos reales
            row = db.execute(
                """INSERT INTO vales (
                       empresa_id, numero, tipo, estado, fecha_emision, validez_desde, validez_hasta,
                       monto, moneda, beneficiario, origen_tipo, aprobado, anulado
                   ) VALUES (
                       %s,%s,'compras_propios','Emitido',CURRENT_DATE,CURRENT_DATE,
                       CURRENT_DATE + 30, 15000, %s, 'Test Canje', 'Factura', true, false
                   ) RETURNING id, numero""",
                (COMPANY, self.numero, self.currency_id),
            ).fetchone()
            self.vale_id = row["id"]
            self.vale_ids.append(self.vale_id)
            db.commit()

    def tearDown(self):
        with application.connection() as db:
            for vale_id in self.vale_ids:
                db.execute("DELETE FROM documento_pagos WHERE vale=%s", (vale_id,))
                db.execute("DELETE FROM vales WHERE id=%s", (vale_id,))
            db.commit()

    def test_lookup_ok_y_rechazos_reales(self):
        with application.app.test_request_context("/"):
            application.g.user = {"empresa": COMPANY}
            with application.connection() as db:
                application.g.db = db
                application.g.pop("vales_schema_installed", None)
                db.execute("UPDATE vales SET aprobado=false WHERE id=%s", (self.vale_id,))
                db.commit()
                with self.assertRaises(ValueError) as pendiente:
                    application.lookup_vale_for_redemption(
                        self.numero, currency_id=self.currency_id, as_of=date.today()
                    )
                self.assertIn("aprobado", str(pendiente.exception).lower())
                db.execute(
                    "UPDATE vales SET aprobado=true, anulado=false WHERE id=%s",
                    (self.vale_id,),
                )
                db.commit()
                vale = application.lookup_vale_for_redemption(
                    self.numero, currency_id=self.currency_id, as_of=date.today()
                )
                self.assertEqual(vale["id"], self.vale_id)
                self.assertEqual(Decimal(str(vale["monto"])), Decimal("15000"))

                db.execute("UPDATE vales SET estado='Canjeado' WHERE id=%s", (self.vale_id,))
                with self.assertRaises(ValueError):
                    application.lookup_vale_for_redemption(
                        self.numero, currency_id=self.currency_id, as_of=date.today()
                    )
                db.execute("UPDATE vales SET estado='Emitido' WHERE id=%s", (self.vale_id,))

                if self.other_currency:
                    with self.assertRaises(ValueError) as moneda:
                        application.lookup_vale_for_redemption(
                            self.numero, currency_id=self.other_currency, as_of=date.today()
                        )
                    self.assertIn("moneda", str(moneda.exception).lower())

                db.execute(
                    """UPDATE vales SET validez_desde=CURRENT_DATE + 5,
                           validez_hasta=CURRENT_DATE + 35 WHERE id=%s""",
                    (self.vale_id,),
                )
                with self.assertRaises(ValueError) as vigencia:
                    application.lookup_vale_for_redemption(
                        self.numero, currency_id=self.currency_id, as_of=date.today()
                    )
                self.assertIn("vigente", str(vigencia.exception))


if __name__ == "__main__":
    unittest.main()
