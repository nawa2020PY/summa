"""POS: prefijo de cantidad con * antes del artículo.

python -m unittest tests.test_pos_cantidad_prefijo
"""
import os
import re
import unittest
from pathlib import Path

os.environ.setdefault("DATABASE_URL", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa password=devpass")
os.environ.setdefault("DATABASE_URL_APP", "host=localhost port=5433 dbname=pos_nawa_pruebas user=pos_nawa_web password=devpass")
os.environ.setdefault("POS_SECRET", "clave-de-prueba-para-tests")

import app as application


def parse_quantity_prefix(value):
    """Espejo de la lógica de static/pos.js para validar el contrato."""
    trimmed = (value or "").strip()
    if not trimmed.endswith("*"):
        return None
    raw = trimmed[:-1].strip().replace(" ", "")
    if not raw:
        return None
    normalized = raw.replace(",", ".")
    if not re.fullmatch(r"\d+(\.\d+)?", normalized):
        return None
    qty = float(normalized)
    if qty <= 0:
        return None
    return qty


class PosQuantityPrefixTest(unittest.TestCase):
    def test_parse_decimal_and_integer_prefixes(self):
        self.assertEqual(parse_quantity_prefix("0.310*"), 0.310)
        self.assertEqual(parse_quantity_prefix("0,310*"), 0.310)
        self.assertEqual(parse_quantity_prefix("7*"), 7.0)
        self.assertEqual(parse_quantity_prefix(" 12,5 * "), 12.5)
        self.assertIsNone(parse_quantity_prefix("0.310"))
        self.assertIsNone(parse_quantity_prefix("*"))
        self.assertIsNone(parse_quantity_prefix("abc*"))
        self.assertIsNone(parse_quantity_prefix("0*"))

    def test_pos_script_implements_prefix_flow(self):
        source = (Path(application.__file__).parent / "static" / "pos.js").read_text(encoding="utf-8")
        self.assertIn("parseQuantityPrefix", source)
        self.assertIn("pendingQuantity", source)
        self.assertIn("validateQuantityForUnit", source)
        self.assertIn("solo admite cantidades enteras", source)
        self.assertIn("Se limpió la cantidad pendiente", source)

    def test_pos_page_mentions_quantity_prefix(self):
        page = Path(application.__file__).parent.joinpath(
            "templates", "document_form.html").read_text(encoding="utf-8")
        self.assertIn("cantidad*", page)
        self.assertIn("pos.js', v='1.42.2-f11-escape'", page.replace('"', "'"))
        source = (Path(application.__file__).parent / "static" / "pos.js").read_text(encoding="utf-8")
        self.assertIn("releasePosFullscreen", source)
        self.assertIn("isLeavingPosControl", source)
        self.assertIn("embeddedInPosShell", source)
        self.assertIn("posFocusArticleField", source)
        self.assertIn("focusArticleOnOpen", source)
        nav = (Path(application.__file__).parent / "static" / "navigation.js").read_text(encoding="utf-8")
        self.assertIn("openPosInFullscreen", nav)
        self.assertIn("closePosFullscreenLayer", nav)
        self.assertIn("pos-fullscreen-layer", nav)
        self.assertIn("focusPosArticleField", nav)
        # Escape en la capa POS no debe sacar F11.
        self.assertIn("event.preventDefault()", nav)
        self.assertIn("[0, 16, 50, 100, 200, 400]", nav)
        self.assertIn("1.20.271-pos-f11-escape", (Path(application.__file__).parent / "templates" / "base.html").read_text(encoding="utf-8"))
        css = (Path(application.__file__).parent / "static" / "style.css").read_text(encoding="utf-8")
        self.assertIn("#pos-fullscreen-layer", css)


if __name__ == "__main__":
    unittest.main()
