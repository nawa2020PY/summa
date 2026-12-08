"""Orientación de hoja de planillas de inventario (sin base de datos)."""
import unittest
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace

from jinja2 import Environment, FileSystemLoader

ROOT = Path(__file__).resolve().parent.parent


class FiscalInventoryPageOrientationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = Environment(loader=FileSystemLoader(str(ROOT / "templates")))
        env.globals["g"] = SimpleNamespace(profile_report_print=True)
        cls.tpl = env.get_template("fiscal_inventory_print.html")

    def _render(self, kind):
        return self.tpl.render(
            title=f"Planilla {kind}",
            kind=kind,
            model="dnit" if kind == "articulos" else "planilla",
            report=[],
            pages=[],
            filters={},
            filter_url="/",
            start=date(2026, 1, 1),
            end=date(2026, 12, 31),
            ejercicio=2026,
            company="NAWA",
            currency="PYG",
            precision=0,
            account_label=None,
            auxiliary_label=None,
            aux_label="Aux",
            party_group="Grupo",
            format_decimal=lambda *args, **kwargs: "0",
            printed=datetime(2026, 12, 7, 12, 0, 0),
        )

    def test_tres_planillas_verticales(self):
        for kind in ("articulos", "clientes", "proveedores"):
            with self.subTest(kind=kind):
                text = self._render(kind)
                self.assertIn("@page { size: A4 portrait;", text)
                self.assertNotIn("@page { size: A4 landscape;", text)
                self.assertIn("width: 210mm;", text)
                self.assertIn("min-height: 297mm;", text)


if __name__ == "__main__":
    unittest.main()
