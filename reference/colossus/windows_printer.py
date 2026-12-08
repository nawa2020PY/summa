"""Impresión directa a una cola de Windows (predeterminada o nombrada), sin diálogo del navegador."""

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
    """Colas visibles para el proceso de Colossus (el mismo usuario que inició Waitress)."""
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
    """Usa el nombre indicado o, si está vacío, la predeterminada de Windows."""
    name = (preferred or "").strip()
    if name:
        return name
    return default_printer_name()


def _match_printer(target, names):
    if not names:
        return target
    if target in names:
        return target
    match = next((item for item in names if item.casefold() == target.casefold()), None)
    return match or target


def _write_job(target, payload, document_title, datatype):
    winspool = ctypes.WinDLL("winspool.drv")
    handle = wintypes.HANDLE()
    if not winspool.OpenPrinterW(target, ctypes.byref(handle), None):
        return False, ctypes.GetLastError()

    class DOC_INFO_1(ctypes.Structure):
        _fields_ = [
            ("pDocName", wintypes.LPWSTR),
            ("pOutputFile", wintypes.LPWSTR),
            ("pDatatype", wintypes.LPWSTR),
        ]

    info = DOC_INFO_1(document_title, None, datatype)
    try:
        job = winspool.StartDocPrinterW(handle, 1, ctypes.byref(info))
        if not job:
            return False, ctypes.GetLastError()
        try:
            if not winspool.StartPagePrinter(handle):
                return False, ctypes.GetLastError()
            written = wintypes.DWORD(0)
            if not winspool.WritePrinter(handle, payload, len(payload), ctypes.byref(written)):
                return False, ctypes.GetLastError()
            if not winspool.EndPagePrinter(handle):
                return False, ctypes.GetLastError()
        finally:
            winspool.EndDocPrinter(handle)
    finally:
        winspool.ClosePrinter(handle)
    return True, 0


def print_raw(data, printer_name=None, document_title="Colossus"):
    """Envía el ticket a la impresora de Windows sin diálogo.

    Si Impresora está vacío en la computadora, usa la predeterminada del sistema.
    """
    if not available():
        raise WindowsPrintError("La impresión directa solo funciona en Windows.")
    if isinstance(data, str):
        payload = data.encode("cp850", errors="replace")
    else:
        payload = bytes(data)
    if not payload:
        raise WindowsPrintError("No hay contenido para imprimir.")

    names = list_printers()
    preferred = (printer_name or "").strip()
    candidates = []
    if preferred:
        candidates.append(_match_printer(preferred, names))
    try:
        default = default_printer_name()
    except WindowsPrintError:
        default = None
    if default and default not in candidates:
        candidates.append(default)

    errors = []
    for target in candidates:
        for datatype in ("RAW", "TEXT"):
            ok, code = _write_job(target, payload, document_title, datatype)
            if ok:
                return target
            errors.append(f"{target}/{datatype}={code}")

    listed = ", ".join(names[:12]) + ("…" if len(names) > 12 else "")
    wanted = preferred or default or "(sin nombre)"
    raise WindowsPrintError(
        f'No se pudo imprimir en "{wanted}". '
        f"Colas visibles para Colossus: {listed or 'ninguna'}. "
        "Iniciá Waitress en la misma sesión de Windows donde está POS-58 "
        "(no como servicio SYSTEM) y dejá POS-58 como predeterminada."
        + (f" Detalle: {'; '.join(errors)}." if errors else "")
    )
