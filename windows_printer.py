"""Impresión RAW a una cola de Windows sin diálogo del navegador."""

from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes


class WindowsPrintError(RuntimeError):
    pass


def available():
    return sys.platform == "win32"


def _raise_last(action):
    code = ctypes.GetLastError()
    raise WindowsPrintError(f"No se pudo {action} (error Windows {code}).")


def default_printer_name():
    if not available():
        raise WindowsPrintError("La impresión directa solo funciona en Windows.")
    winspool = ctypes.WinDLL("winspool.drv")
    needed = wintypes.DWORD(0)
    if not winspool.GetDefaultPrinterW(None, ctypes.byref(needed)) and ctypes.GetLastError() != 122:
        _raise_last("leer la impresora predeterminada")
    if not needed.value:
        raise WindowsPrintError("Windows no tiene una impresora predeterminada.")
    buffer = ctypes.create_unicode_buffer(needed.value)
    if not winspool.GetDefaultPrinterW(buffer, ctypes.byref(needed)):
        _raise_last("leer la impresora predeterminada")
    return buffer.value


def list_printers():
    """Nombres de colas visibles para el proceso actual (puede diferir de tu sesión si Waitress corre como servicio)."""
    if not available():
        return []
    winspool = ctypes.WinDLL("winspool.drv")

    class PRINTER_INFO_4(ctypes.Structure):
        _fields_ = [
            ("pPrinterName", wintypes.LPWSTR),
            ("pServerName", wintypes.LPWSTR),
            ("Attributes", wintypes.DWORD),
        ]

    flags = 2 | 4  # PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS
    needed = wintypes.DWORD(0)
    returned = wintypes.DWORD(0)
    winspool.EnumPrintersW(flags, None, 4, None, 0, ctypes.byref(needed), ctypes.byref(returned))
    if not needed.value:
        return []
    buffer = (ctypes.c_byte * needed.value)()
    if not winspool.EnumPrintersW(flags, None, 4, buffer, needed, ctypes.byref(needed), ctypes.byref(returned)):
        return []
    info_size = ctypes.sizeof(PRINTER_INFO_4)
    printers = []
    for index in range(returned.value):
        info = PRINTER_INFO_4.from_buffer(buffer, index * info_size)
        if info.pPrinterName:
            printers.append(info.pPrinterName)
    return printers


def resolve_printer_name(preferred=None):
    name = (preferred or "").strip()
    if name:
        return name
    return default_printer_name()


def print_raw(data, printer_name=None, document_title="Colossus"):
    """Envía bytes RAW a la cola de Windows (típico para térmicas POS-58/POS-80)."""
    if not available():
        raise WindowsPrintError("La impresión directa solo funciona en Windows.")
    if isinstance(data, str):
        payload = data.encode("cp850", errors="replace")
    else:
        payload = bytes(data)
    if not payload:
        raise WindowsPrintError("No hay contenido para imprimir.")

    target = resolve_printer_name(printer_name)
    names = list_printers()
    if names and target not in names:
        # Coincidencia sin distinguir mayúsculas; evita fallar por "pos-58" vs "POS-58".
        match = next((item for item in names if item.casefold() == target.casefold()), None)
        if match:
            target = match
        else:
            listed = ", ".join(names[:12]) + ("…" if len(names) > 12 else "")
            raise WindowsPrintError(
                f'No se encontró la impresora "{target}" en este proceso. '
                f"Colas visibles: {listed or 'ninguna'}. "
                "Si POS-58 no está en la lista, Waitress no está corriendo en tu sesión de Windows: "
                "abrí herramientas\\Iniciar_agente_impresion.bat y volvé a imprimir."
            )

    winspool = ctypes.WinDLL("winspool.drv")
    handle = wintypes.HANDLE()
    if not winspool.OpenPrinterW(target, ctypes.byref(handle), None):
        listed = ", ".join(names[:12]) + ("…" if len(names) > 12 else "")
        raise WindowsPrintError(
            f'No se pudo abrir la impresora "{target}". '
            f"Colas visibles: {listed or 'ninguna'}. "
            "Usá el nombre exacto en Catálogo → Computadoras → Impresora (ej. POS-58) "
            "o iniciá el agente de impresión en tu sesión."
        )

    class DOC_INFO_1(ctypes.Structure):
        _fields_ = [
            ("pDocName", wintypes.LPWSTR),
            ("pOutputFile", wintypes.LPWSTR),
            ("pDatatype", wintypes.LPWSTR),
        ]

    info = DOC_INFO_1(document_title, None, "RAW")
    try:
        job = winspool.StartDocPrinterW(handle, 1, ctypes.byref(info))
        if not job:
            _raise_last(f'iniciar el trabajo en "{target}"')
        try:
            if not winspool.StartPagePrinter(handle):
                _raise_last(f'iniciar la página en "{target}"')
            written = wintypes.DWORD(0)
            if not winspool.WritePrinter(handle, payload, len(payload), ctypes.byref(written)):
                _raise_last(f'enviar datos a "{target}"')
            if not winspool.EndPagePrinter(handle):
                _raise_last(f'cerrar la página en "{target}"')
        finally:
            winspool.EndDocPrinter(handle)
    finally:
        winspool.ClosePrinter(handle)
    return target
