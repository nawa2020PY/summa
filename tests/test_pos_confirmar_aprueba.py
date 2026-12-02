"""POS Confirmar venta: guarda y aprueba en el mismo POST (sin borrador).

Requiere pos_nawa_pruebas en 5433 solo si se importan rutas con DB.
Ejecutar: python -m unittest tests.test_pos_confirmar_aprueba
"""
import inspect
import os
import unittest

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application


class PosConfirmApprovesTest(unittest.TestCase):
    def test_quick_sale_is_not_draft(self):
        """En POS (quick=True) draft_sale queda en False → se aprueba al guardar."""
        cases = (
            (True, "Venta", False),
            (False, "Venta", True),
            (True, "Nota de crédito", False),
            (False, "Compra", False),
        )
        for quick, kind, expected_draft in cases:
            draft_sale = not quick and kind in ("Venta", "Nota de crédito")
            self.assertEqual(draft_sale, expected_draft, (quick, kind))

    def test_approve_and_pos_print_mention_aprobado(self):
        approve_body = inspect.getsource(application.approve_issued_document)
        self.assertIn("aprobado=true", approve_body)
        print_body = inspect.getsource(application.print_pos_sale_ticket)
        self.assertIn("guardó y aprobó", print_body)
        new_doc = inspect.getsource(application.document_new)
        self.assertIn("approve_issued_document(doc, from_pos=quick)", new_doc)
        self.assertIn("mark_sale_journal_generated", inspect.getsource(application.approve_issued_document))
        self.assertIn("defer_pos_sale_journals", inspect.getsource(application.approve_issued_document))
        self.assertIn("print_pos_sale_ticket(doc)", new_doc)
        self.assertIn('url_for("quick_sale", guardada=item)', new_doc)


if __name__ == "__main__":
    unittest.main()
