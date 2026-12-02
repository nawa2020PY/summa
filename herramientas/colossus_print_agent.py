"""Agente local: imprime tickets RAW en la sesión de Windows del cajero (sin diálogo de Chrome).

Escuchá solo en 127.0.0.1:19158. Iniciá con Iniciar_agente_impresion.bat y dejalo abierto
mientras usás Colossus.
"""

from __future__ import annotations

import json
import sys
from base64 import b64decode
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import windows_printer

HOST = "127.0.0.1"
PORT = 19158


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), format % args))

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._cors()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path.rstrip("/") not in ("", "/salud", "/health"):
            return self._json(404, {"ok": False, "error": "Ruta desconocida."})
        default = None
        try:
            default = windows_printer.default_printer_name()
        except windows_printer.WindowsPrintError:
            pass
        self._json(200, {
            "ok": True,
            "agent": "colossus-print",
            "default": default,
            "printers": windows_printer.list_printers(),
        })

    def do_POST(self):
        if self.path.rstrip("/") != "/imprimir":
            return self._json(404, {"ok": False, "error": "Ruta desconocida."})
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return self._json(400, {"ok": False, "error": "JSON inválido."})
        try:
            payload = b64decode(data.get("data_base64") or "", validate=False)
        except Exception:
            return self._json(400, {"ok": False, "error": "data_base64 inválido."})
        if not payload:
            return self._json(400, {"ok": False, "error": "Sin datos para imprimir."})
        try:
            printer = windows_printer.print_raw(
                payload,
                printer_name=data.get("printer") or None,
                document_title=data.get("title") or "Colossus",
            )
        except windows_printer.WindowsPrintError as error:
            return self._json(503, {
                "ok": False,
                "error": str(error),
                "printers": windows_printer.list_printers(),
            })
        self._json(200, {"ok": True, "printer": printer})


def main():
    if not windows_printer.available():
        print("Este agente solo funciona en Windows.", file=sys.stderr)
        return 1
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Agente Colossus de impresión en http://{HOST}:{PORT}")
    print("Dejá esta ventana abierta mientras usás el POS. Ctrl+C para salir.")
    try:
        default = windows_printer.default_printer_name()
    except windows_printer.WindowsPrintError as error:
        default = f"(sin predeterminada: {error})"
    print("Predeterminada:", default)
    print("Colas:", ", ".join(windows_printer.list_printers()) or "(ninguna)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nAgente detenido.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
