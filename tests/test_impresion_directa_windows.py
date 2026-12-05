"""Ticket RAW y destino de impresión directa (sin diálogo del navegador)."""

from datetime import date, datetime
from decimal import Decimal
from unittest import TestCase, mock
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")

import app as application
import windows_printer


class DirectWindowsPrintTest(TestCase):
    def test_ticket_bytes_include_totals(self):
        doc = {
            "id": 11,
            "numero_legal": "001-001-0000011",
            "emision": date(2026, 11, 30),
            "compra_aprobado_en": datetime(2026, 11, 30, 19, 43, 34),
            "condicion": "Contado",
            "total": Decimal("6000"),
            "timbrado": "12345678",
            "inicio_timbrado": date(2026, 1, 1),
            "fin_timbrado": date(2026, 12, 31),
            "impresiones": 0,
            "sesion": 1,
            "cajero_nombre": "Cajero",
            "moneda_codigo": "PYG",
            "copia_ticket": {
                "empresa": "Nawa Technology E.A.S.",
                "comercial": "Nawa Shop",
                "ruc": "80133589-2",
                "direccion_local": "Ita",
                "ciudad": "Ita",
                "telefono": "021",
                "cliente": {"nombre": "Wilma Aquino", "tipo_documento": "CI", "documento": "123"},
            },
        }
        lines = [{
            "codigo": "AGUA",
            "barras": "7841234567890",
            "descripcion": "Agua Dasani",
            "unidad": "UN",
            "cantidad": Decimal(1),
            "precio": Decimal(2950),
            "total": Decimal(2950),
            "descuento": Decimal(0),
            "iva": Decimal(10),
        }]
        payments = [{"nombre": "Efectivo Guaranies", "importe": Decimal(6000), "moneda_codigo": "PYG"}]
        for paper_width in (58, 80):
            with self.subTest(paper_width=paper_width), application.app.app_context():
                application.g.article_options = False
                payload = application.build_sale_ticket_bytes(
                    doc, lines, payments, {0: Decimal(0), 5: Decimal(0), 10: Decimal(2950)},
                    {5: Decimal(0), 10: Decimal(268)},
                    paper_width=paper_width, total_words="SEIS MIL GUARANÍES", copies=1,
                    ticket_branch={"codigo": "001", "nombre": "Casa matriz"},
                    codepage="cp850")
                self.assertTrue(payload.startswith(b"\x1b\x40\x1b\x74\x02"))  # init + CP850
                self.assertTrue(payload.endswith(b"\x1d\x56\x00"))
                text = payload[4:].decode("cp850", errors="replace")
                self.assertIn("001-001-0000011", text)
                self.assertIn("Nro. 001-001-0000011", text)
                self.assertIn("Factura de Venta", text)
                if paper_width == 58:
                    # En 58 mm tipo y número van en filas separadas (centrados).
                    self.assertNotIn("Factura de Venta Nro.", text)
                self.assertIn("Wilma Aquino", text)
                self.assertIn("7841234567890", text)
                self.assertIn("Agua Dasani", text)
                self.assertIn("IVA 10 %", text)
                self.assertIn("Cant.", text)
                self.assertIn("P.unit.", text)
                self.assertIn("Total", text)
                self.assertIn("UN", text)
                self.assertIn("2950", text.replace(".", "").replace(",", ""))
                self.assertIn("6000", text.replace(".", "").replace(",", ""))
                self.assertIn("SEIS MIL GUARAN", text)

    def test_ticket_58mm_nc_muestra_numero_completo(self):
        """En 58 mm la NC no debe truncar el número legal en la misma fila del título."""
        doc = {
            "id": 58,
            "numero_legal": "001-001-0000058",
            "emision": date(2026, 12, 5),
            "compra_aprobado_en": datetime(2026, 12, 5, 10, 0, 0),
            "condicion": "Contado",
            "total": Decimal("200000"),
            "timbrado": "12345678",
            "inicio_timbrado": date(2026, 1, 1),
            "fin_timbrado": date(2026, 12, 31),
            "impresiones": 0,
            "sesion": 1,
            "cajero_nombre": "Cajero",
            "moneda_codigo": "PYG",
            "copia_ticket": {
                "empresa": "Nawa Technology E.A.S.",
                "ruc": "80133589-2",
                "cliente": {"nombre": "Geraldo Mendoza", "tipo_documento": "CI", "documento": "1"},
            },
        }
        with application.app.app_context():
            application.g.article_options = False
            payload = application.build_sale_ticket_bytes(
                doc, [], [], {0: Decimal(0), 5: Decimal(0), 10: Decimal(0)},
                {5: Decimal(0), 10: Decimal(0)},
                paper_width=58, credit_note=True, copies=1, codepage="cp850",
            )
        text = payload[4:].decode("cp850", errors="replace")
        self.assertIn("Nota de Crédito", text)
        self.assertIn("Nro. 001-001-0000058", text)
        self.assertNotIn("Nota de Crédito Nro.", text)
        # El número completo debe aparecer (antes se truncaba en la fila del título).
        self.assertIn("001-001-0000058", text)

    def test_ticket_codepage_options(self):
        guaranies = application.encode_ticket_text("GUARANÍES", "cp850")
        self.assertEqual(guaranies.decode("cp850"), "GUARANÍES")
        self.assertNotEqual(guaranies, "GUARANÍES".encode("cp437", errors="replace"))
        plain = application.encode_ticket_text("GUARANÍES", "sin_acentos")
        self.assertEqual(plain, b"GUARANIES")
        self.assertTrue(application.ticket_escpos_header("cp850").endswith(b"\x1b\x74\x02"))
        self.assertEqual(application.ticket_escpos_header("sin_acentos"), b"\x1b\x40")

    def test_windows_printer_unavailable_on_linux(self):
        self.assertFalse(windows_printer.available())

    def test_print_sale_ticket_uses_named_printer(self):
        doc = {"id": 1, "numero_legal": "X", "copia_ticket": {"impresora": "POS-58"}, "sesion": None}
        with mock.patch.object(application, "build_sale_ticket_bytes", return_value=b"\x1b\x40ticket"), \
             mock.patch.object(windows_printer, "print_raw", return_value="POS-58") as raw, \
             mock.patch.object(application, "computer_print_settings", return_value=None), \
             mock.patch.object(application, "computer_print_model_installed", return_value=True):
            used = application.print_sale_ticket_windows(
                doc, [], [], {}, {}, paper_width=58, copies=1)
        self.assertEqual(used, "POS-58")
        raw.assert_called_once()
        self.assertEqual(raw.call_args.kwargs["printer_name"], "POS-58")

    def test_sale_ticket_job_includes_base64(self):
        doc = {"id": 1, "numero_legal": "X", "copia_ticket": {"impresora": "POS-58"}, "sesion": None}
        with mock.patch.object(application, "build_sale_ticket_bytes", return_value=b"\x1b\x40ticket"), \
             mock.patch.object(application, "computer_print_settings", return_value=None), \
             mock.patch.object(application, "computer_print_model_installed", return_value=True):
            job = application.sale_ticket_print_job(doc, [], [], {}, {}, paper_width=58, copies=1)
        self.assertEqual(job["printer"], "POS-58")
        self.assertIn("data_base64", job)
        self.assertTrue(job["data_base64"])
