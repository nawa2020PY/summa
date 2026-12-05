from base64 import b64encode
import hashlib
import hmac
import json
import os
import re
import secrets
import uuid
from datetime import date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from io import BytesIO
from urllib.parse import parse_qs, urlsplit

from importe_letras import importe_en_letras
import windows_printer
import cloud_security

import click
import psycopg
from dotenv import load_dotenv
from PIL import Image, ImageOps, UnidentifiedImageError
from flask import Flask, abort, flash, g, get_flashed_messages, make_response, redirect, render_template, request, session, url_for
from itsdangerous import BadSignature, URLSafeSerializer
from psycopg import sql as sql_composition
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from werkzeug.security import check_password_hash, generate_password_hash

_ENV_FILE = Path(__file__).with_name("pos-nawa.env")
if _ENV_FILE.is_file():
    load_dotenv(_ENV_FILE, override=False, interpolate=False, encoding="utf-8-sig")
    os.environ.setdefault("POS_ENV_FILE_LOADED", "1")

_security_problems = cloud_security.validate_runtime_config()
if _security_problems:
    raise RuntimeError("Configuración insegura para el entorno actual:\n- " + "\n- ".join(_security_problems))

app = Flask(__name__)
app.config.update(
    SECRET_KEY=os.environ.get("POS_SECRET"),
    SESSION_COOKIE_NAME="pos_nawa_session",
    SESSION_COOKIE_SAMESITE="Lax",
    MAX_CONTENT_LENGTH=1024 * 1024,
)
cloud_security.apply_flask_security(app)

# The table and field identifiers below are fixed by the application.
CAT = {
    "empresas": ("Empresas", "nombre comercial ruc direccion telefono correo activo moneda_venta condicion_venta moneda_local lista_precio logo_url tipo_costeo", {"moneda_venta":"monedas","moneda_local":"monedas","lista_precio":"listas_precios"}),
    "sucursales": ("Sucursales", "empresa codigo nombre direccion ciudad activo lista_precio deposito_venta", {"empresa": "empresas","lista_precio":"listas_precios","deposito_venta":"depositos"}),
    "computadoras": ("Computadoras", "sucursal codigo nombre impresora papel activo utiliza_pos utilizar_pos_bancard url_pos_bancard utilizar_pos_dinelco url_pos_dinelco", {"sucursal": "sucursales"}),
    "depositos": ("Depósitos", "sucursal codigo nombre activo", {"sucursal": "sucursales"}),
    "cajas": ("Cajas", "computadora codigo nombre punto_expedicion activo", {"computadora": "computadoras"}),
    "rangos_seriales": ("Rangos Seriales","caja sucursal tipo_documento fecha_inicio fecha_fin numero_inicial numero_final numero_actual timbrado activo",{"caja":"cajas","sucursal":"sucursales"}),
    "usuarios": ("Usuarios", "nombre usuario rol sucursal deposito_venta activo clave", {"sucursal":"sucursales","deposito_venta":"depositos"}),
    "articulos": ("Artículos", "codigo nombre barras unidad iva controla_stock activo", {}),
    "clientes": ("Clientes", "nombre tipo_documento documento exento direccion telefono correo activo lista_precio", {"lista_precio":"listas_precios"}),
    "proveedores": ("Proveedores", "nombre documento direccion telefono correo activo", {}),
    "medios_pago": ("Medios de Pago", "nombre efectivo activo", {}),
    "medios_sucursal": ("Medios por Sucursal", "sucursal medio habilitado", {"sucursal": "sucursales", "medio": "medios_pago"}),
    "unidades_medida": ("Unidades de Medida", "codigo descripcion decimales activo", {}),
    "monedas": ("Monedas", "codigo descripcion local para_convertir decimales activo", {}),
    "terminos_pago": ("Términos de Pago","codigo nombre activo tipo plazo_dias cantidad_cuotas",{}),
    "tasas_cambio": ("Tasas de Cambio","empresa fecha moneda tasa_compra tasa_venta tasa_caja activo",{"empresa":"empresas","moneda":"monedas"}),
    "tipos_pago": ("Tipos de Pago", "codigo descripcion medio moneda activo mostrar_en_pos", {"medio": "medios_pago", "moneda": "monedas"}),
    "bancos": ("Bancos", "nombre ruc direccion telefono contacto activo", {}),
    "cuentas_bancarias": ("Cuentas Bancarias", "banco moneda nombre numero_cuenta tipo_cuenta activo",
                         {"banco": "bancos", "moneda": "monedas"}),
    "chequeras": ("Chequeras", "cuenta_bancaria nombre tipo_cheque numero_inicial numero_final",
                  {"cuenta_bancaria": "cuentas_bancarias"}),
    "causas_movimientos_financieros": ("Causas de Movimientos Financieros", "nombre activo usar_salidas usar_entradas", {}),
    "conceptos_financieros": ("Conceptos Financieros", "codigo nombre activo usar_salidas usar_entradas", {}),
    "cheques_propios": ("Cheques Propios",
        "chequera numero_cheque banco cuenta_bancaria tipo_cheque fecha_emision fecha_vencimiento moneda monto proveedor nombre_proveedor nombre_receptor comentario estado fecha_acreditacion fecha_pago",
        {"chequera": "chequeras", "banco": "bancos", "cuenta_bancaria": "cuentas_bancarias",
         "moneda": "monedas", "proveedor": "proveedores"}),
    "cheques_clientes": ("Cheques de Clientes",
        "numero_cheque banco cuenta_bancaria tipo_cheque fecha_emision fecha_vencimiento moneda monto cliente nombre_emisor comentario estado fecha_acreditacion fecha_deposito",
        {"banco": "bancos", "moneda": "monedas", "cliente": "clientes"}),
    "listas_precios": ("Listas de Precios", "nombre moneda activo", {"moneda": "monedas"}),
    "precios": ("Precios", "lista articulo precio activo", {"lista": "listas_precios", "articulo": "articulos"}),
    "grupos_clientes": ("Grupos de Clientes", "codigo descripcion activo", {}),
    "grupos_proveedores": ("Grupos de Proveedores", "codigo descripcion activo", {}),
    "grupos_articulos": ("Grupos de Artículos", "codigo descripcion activo", {}),
    "tipos_clasificacion": ("Tipos de Clasificación", "codigo descripcion activo", {}),
    "clasificaciones": ("Clasificaciones", "codigo descripcion padre tipo_clasificacion",
                        {"padre": "clasificaciones", "tipo_clasificacion": "tipos_clasificacion"}),
    "causas_stock": ("Causas de Stock", "codigo descripcion permite_entrada permite_salida permite_traslado activo", {}),
    "descuentos": ("Descuentos", "nombre tipo porcentaje desde hasta activo", {}),
}
CHEQUE_STATES = {
    "cheques_propios": ("En Chequera", "Emitido", "Acreditado", "Rechazado", "Anulado"),
    "cheques_clientes": ("Registrado", "En Cartera", "Depositado", "Acreditado", "Rechazado", "Anulado", "Vendido"),
}
ACCOUNTING_CATALOGS = {
    "centros_costos": "Centros de costo",
    "centros_beneficios": "Centros de beneficio",
}
CAT.update({table: (title, "codigo nombre padre imputable activo", {"padre": table})
            for table, title in ACCOUNTING_CATALOGS.items()})
CAT["canales_venta"] = ("Canales de venta", "codigo nombre ceco_costo_ventas activo",
                         {"ceco_costo_ventas": "centros_costos"})
PLAN_CATALOGS = {
    "cuentas_contables": ("Plan de cuentas",
        "codigo nombre padre clase naturaleza imputable requiere_tercero requiere_centro_costo requiere_centro_beneficio activo",
        {"padre": "cuentas_contables"}),
    "modelos_presentacion_contable": ("Modelos de presentación",
        "codigo nombre tipo estado_financiero version_modelo vigente_desde vigente_hasta referencia_normativa", {}),
    "rubros_presentacion_contable": ("Rubros de presentación", "modelo codigo nombre padre orden",
        {"modelo": "modelos_presentacion_contable", "padre": "rubros_presentacion_contable"}),
    "cuentas_rubros_presentacion": ("Correspondencia de Cuentas", "modelo cuenta rubro",
        {"modelo": "modelos_presentacion_contable", "cuenta": "cuentas_contables", "rubro": "rubros_presentacion_contable"}),
}
CAT.update(PLAN_CATALOGS)
ACCOUNTING_TREES = {*ACCOUNTING_CATALOGS, "cuentas_contables"}
PLAN_CHOICES = {
    "clase": {"activo": "Activo", "pasivo": "Pasivo", "patrimonio": "Patrimonio Neto",
              "ingreso": "Ingresos", "costo": "Costos", "gasto": "Gastos"},
    "naturaleza": {"deudora": "Deudora", "acreedora": "Acreedora"},
    "tipo": {"fiscal": "Fiscal", "gestion": "Gestión"},
    "estado_financiero": {"balance_general": "Balance General", "estado_resultados": "Estado de Resultados"},
}
FINANCE_MASTERS = {"bancos", "cuentas_bancarias", "chequeras", "conceptos_financieros", "causas_movimientos_financieros", *CHEQUE_STATES}
TYPES = {"ventas": "Venta", "compras": "Compra", "notas": "Nota de crédito"}
READ = {"asientos_contables": "Asientos Contables", "cierres_contables": "Cierre de períodos", "movimientos_financieros": "Movimientos Financieros", "depositos_bancarios": "Depósitos Bancarios", "conciliaciones_bancarias": "Conciliaciones Bancarias", "ordenes_venta": "Órdenes de Venta", "costos_articulos": "Costo de Artículos", "ordenes_compra": "Órdenes de Compra", "stock": "Existencias", "movimientos_stock": "Movimientos de Stock", "sesiones": "Historial de Turnos", "conteos": "Conteos de Stock", "vales": "Vales"}
STOCK_TYPES = {
    "entradas_stock": ("Entrada", "Entradas de Stock"),
    "salidas_stock": ("Salida", "Salidas de Stock"),
    "traslados_stock": ("Traslado", "Traslados de Stock"),
}
CASHIER_SECTIONS = {"ventas","sesiones"}
# Internal registry: intentionally excluded from the web catalog allowlist.
TRANSACTION_REGISTRY = {
    "OC": "Orden de compra",
    "FC": "Factura de compra",
    "NCC": "Nota de crédito de compra",
    "FV": "Factura de venta",
    "NCV": "Nota de crédito de venta",
    "ES": "Entrada de stock",
    "SS": "Salida de stock",
    "TS": "Traslado de stock",
    "CS": "Conteo de stock",
    "TC": "Turno de caja",
}

ARTICLE_COST_METHODS = ("PROMEDIO PONDERADO", "FIFO", "LIFO")
STOCK_RECORD_CODES = {"Entrada": "ES", "Salida": "SS", "Traslado": "TS"}
ORIGIN_ROUTES = {
    "OC": ("purchase_order", {}),
    "FC": ("document_view", {}),
    "PP": ("supplier_payment", {}),
    "NCC": ("document_view", {}),
    "FV": ("document_view", {}),
    "CV": ("document_view", {}),
    "RV": ("sales_receipt", {}),
    "NCV": ("document_view", {}),
    "ES": ("stock_document", {"section": "entradas_stock"}),
    "SS": ("stock_document", {"section": "salidas_stock"}),
    "TS": ("stock_document", {"section": "traslados_stock"}),
    "CS": ("count_edit", {}),
    "TC": ("shift", {}),
    "MF": ("financial_movement", {}),
    "DB": ("bank_deposit", {}),
    "CD": ("currency_exchange", {}),
}


@app.template_filter("transaction_name")
def transaction_name(code):
    if code and g.get("multi_company") and g.get("user"):
        record = one("SELECT nombre FROM public.registros_transaccionales WHERE codigo=%s", code)
        if record:
            return record["nombre"]
    return TRANSACTION_REGISTRY.get(code, code)


@app.template_global()
def origin_url(code, number):
    route = ORIGIN_ROUTES.get(code)
    if not route or not number or number < 0:
        return None
    endpoint, options = route
    key = "sid" if endpoint == "shift" else "item"
    return url_for(endpoint, **options, **{key: number})


STOCK_TRANSACTION_TYPES = {
    "Entrada": ("Entrada por Ajustes", "Entrada por Compras", "Devolución de Clientes"),
    "Salida": ("Salida por Ajustes", "Salida por Ventas", "Devolución a Proveedores"),
}
# Historical receipts linked to an order already have a known transaction type.
STOCK_TRANSACTION_TYPE_SQL = """coalesce(d.tipo_transaccion,
    CASE WHEN d.tipo = 'Salida' THEN 'Salida por Ajustes'
         WHEN d.orden_compra IS NOT NULL THEN 'Entrada por Compras'
         ELSE 'Entrada por Ajustes' END)"""
PURCHASE_BALANCE_SQL = """CASE
    WHEN d.anulado THEN 0
    WHEN d.tipo_compra = 'Factura' AND d.saldo_compra > 0 THEN greatest(0, d.saldo_compra - coalesce((
        SELECT sum(nc.total) FROM documentos nc
        WHERE nc.origen=d.id AND nc.tipo='Compra' AND nc.tipo_compra='Nota de crédito'
          AND nc.aprobado AND NOT nc.anulado
          AND (nc.proveedor,nc.sucursal,nc.moneda)=(d.proveedor,d.sucursal,d.moneda)
    ), 0))
    ELSE d.saldo_compra END"""


def purchase_balance_expression():
    balance = purchase_balance_before_supplier_payments()
    if not supplier_payments_installed():
        return balance
    paid = supplier_paid_expression()
    return f"CASE WHEN d.tipo_compra='Factura' THEN greatest(0,({balance})-({paid})) ELSE ({balance}) END"


def purchase_balance_before_supplier_payments():
    if not g.get("supplier_credits"):
        return PURCHASE_BALANCE_SQL
    return """CASE WHEN d.anulado THEN 0
        WHEN d.tipo_compra='Nota de crédito' THEN greatest(0, d.total-d.aplicado_saldo_nc
            - coalesce((SELECT sum(p.importe) FROM documento_pagos p WHERE p.documento=d.id),0)
            - coalesce((SELECT sum(f.importe_credito_proveedor) FROM documentos f
                WHERE f.credito_proveedor_aplicado=d.id AND f.aprobado AND NOT f.anulado),0))
        ELSE greatest(0, d.saldo_compra-d.importe_credito_proveedor-coalesce((
            SELECT sum(CASE WHEN n.cuenta_saldo_proveedor_aplicada IS NOT NULL
                              OR EXISTS(SELECT 1 FROM asientos_contables a WHERE a.transaccion_origen='NCC'
                                  AND a.numero_origen=n.id AND a.estado IN ('aprobado','registrado'))
                THEN n.aplicado_saldo_nc ELSE n.total END)
            FROM documentos n WHERE n.origen=d.id AND n.tipo='Compra' AND n.tipo_compra='Nota de crédito'
              AND n.aprobado AND NOT n.anulado
              AND (n.proveedor,n.sucursal,n.moneda)=(d.proveedor,d.sucursal,d.moneda)),0)) END"""


SALES_REPORT_BALANCE_SQL = """CASE
    WHEN d.anulado THEN 0
    WHEN d.tipo='Venta' THEN greatest(0, d.total - coalesce((
        SELECT sum(p.importe) FROM documento_pagos p WHERE p.documento=d.id AND p.movimiento='Cobro'
    ),0) - coalesce((
        SELECT sum(n.aplicado_saldo_nc) FROM documentos n
        WHERE n.origen=d.id AND n.tipo='Nota de crédito' AND n.aprobado AND NOT n.anulado
    ),0))
    ELSE greatest(0, d.total - d.aplicado_saldo_nc - coalesce((
        SELECT sum(p.importe) FROM documento_pagos p
        WHERE p.documento=d.id AND p.movimiento='Reintegro' AND d.aprobado
    ),0)) END"""


def sales_listing_balance():
    if receipt_multi_installed():
        receipts = """coalesce((SELECT sum((a->>'aplicado')::numeric)
            FROM recibos_venta r CROSS JOIN LATERAL jsonb_array_elements(r.aplicaciones) a
            WHERE r.estado='aprobado' AND (a->>'factura')::bigint=d.id),0)"""
    elif sales_receipts_installed():
        receipts = """coalesce((SELECT sum(r.importe) FROM recibos_venta r
                                WHERE r.estado='aprobado' AND r.factura=d.id),0)"""
    else:
        return SALES_REPORT_BALANCE_SQL
    return SALES_REPORT_BALANCE_SQL.replace("d.total - coalesce", f"d.total - {receipts} - coalesce", 1)


STOCK_CAUSE_FLAGS = {"Entrada": "permite_entrada", "Salida": "permite_salida", "Traslado": "permite_traslado"}
BOOL = set(STOCK_CAUSE_FLAGS.values()) | {"requiere_tercero", "requiere_centro_costo", "requiere_centro_beneficio", "imputable", "activo", "controla_stock", "efectivo", "habilitado", "local", "usar_salidas", "usar_entradas", "mostrar_en_pos", "utiliza_pos", "utilizar_pos_bancard", "utilizar_pos_dinelco"}
CHOICES = {"rol": ["Administrador", "Cajero"], "iva": ["0", "5", "10"], "papel": ["58", "80"], "tipo_documento": ["CI", "RUC", "Diplomático"]}
CHOICES["tipo_costeo"] = ARTICLE_COST_METHODS
CHOICES["modelo_documento"] = ["ticket58", "ticket80", "a4"]
CHOICES["modo_impresion"] = ["vista_previa", "directo"]
CHOICES["mostrar_comprobante"] = ["si", "no"]
CHOICES["pagina_codigo_ticket"] = ["cp850", "cp437", "cp858", "windows_1252", "sin_acentos"]
CHOICES["venta_config_balanza"] = ["empresa", "sucursal"]
CHOICES["venta_tipo_codigo_balanza"] = ["peso", "importe"]
CHOICES["tipo_codigo_balanza"] = ["peso", "importe"]
SCALE_CONFIG_LABELS = {"empresa": "Por Empresa", "sucursal": "Por Sucursal"}
SCALE_BARCODE_TYPE_LABELS = {"peso": "Por Peso", "importe": "Por Importe"}
# Por Peso: 20/21 y otros 2x de peso (p. ej. 25). 22/23 quedan para Por Importe.
SCALE_WEIGHT_PREFIXES = {"20", "21", "24", "25", "26", "27", "28", "29"}
SCALE_AMOUNT_PREFIXES = {"22", "23"}

CHOICES.update(tipo=["Crédito","Cuotas"], condicion_venta=["Contado","Crédito","Cuotas"],
               para_convertir=["Multiplicar","Dividir"])
MODEL_DOCUMENTO_LABELS = {
    "ticket58": "Ticket térmico · 58 mm",
    "ticket80": "Ticket térmico · 80 mm",
    "a4": "Hoja A4",
}
MODO_IMPRESION_LABELS = {
    "vista_previa": "Previsualizar y luego imprimir",
    "directo": "Imprimir al abrir (sin diálogo, impresora predeterminada)",
}
MOSTRAR_COMPROBANTE_LABELS = {
    "si": "Mostrar pantalla del comprobante",
    "no": "No mostrar pantalla del comprobante",
}
PAGINA_CODIGO_TICKET = {
    "cp850": {"label": "CP850 ( Latín / muchas térmicas )", "codec": "cp850", "esc_t": 2},
    "cp437": {"label": "CP437 (EE.UU. / predeterminada ESC/POS)", "codec": "cp437", "esc_t": 0},
    "cp858": {"label": "CP858 (Latín con euro)", "codec": "cp858", "esc_t": 19},
    "windows_1252": {"label": "Windows-1252", "codec": "cp1252", "esc_t": 16},
    "sin_acentos": {"label": "Sin acentos (ASCII, compatible con todas)", "codec": "ascii", "esc_t": None, "fold": True},
}
PAPER_WIDTH_BY_MODEL = {"ticket58": 58, "ticket80": 80, "a4": 80}
TICKET_ACCENT_FOLD = str.maketrans({
    "Á": "A", "É": "E", "Í": "I", "Ó": "O", "Ú": "U", "Ü": "U", "Ñ": "N",
    "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ü": "u", "ñ": "n",
    "¿": "?", "¡": "!", "—": "-", "–": "-", "“": '"', "”": '"', "‘": "'", "’": "'",
    "º": "o", "ª": "a", "€": "EUR",
})

ARTICLE_CLASSIFICATIONS = ("clasificacion_area", "clasificacion_rubro", "clasificacion_subrubro")
ARTICLE_TYPE_OPTIONS = ("tipo_area", "tipo_rubro", "tipo_subrubro")
ARTICLE_GROUP_CATALOGS = {"grupos_clientes", "grupos_proveedores"}


def catalog_spec(table):
    title, names, refs = CAT[table]
    if table == "cuentas_bancarias" and one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='cuentas_bancarias' AND column_name='cuenta_contable') AS existe""")["existe"]:
        names += " cuenta_contable"
        refs = {**refs, "cuenta_contable": "cuentas_contables"}
    if table == "computadoras" and computer_print_model_installed():
        names = " ".join("modelo_documento" if name == "papel" else name for name in names.split())
        parts = names.split()
        if "modo_impresion" not in parts:
            if "modelo_documento" in parts:
                parts.insert(parts.index("modelo_documento") + 1, "modo_impresion")
            else:
                parts.append("modo_impresion")
        if computer_show_receipt_installed() and "mostrar_comprobante" not in parts:
            insert_at = parts.index("modo_impresion") + 1 if "modo_impresion" in parts else len(parts)
            parts.insert(insert_at, "mostrar_comprobante")
        if computer_ticket_codepage_installed() and "pagina_codigo_ticket" not in parts:
            insert_at = parts.index("mostrar_comprobante") + 1 if "mostrar_comprobante" in parts else len(parts)
            parts.insert(insert_at, "pagina_codigo_ticket")
        names = " ".join(parts)
    if table == "computadoras" and not computer_pos_terminal_installed():
        names = " ".join(name for name in names.split() if name not in {
            "utiliza_pos", "utilizar_pos_bancard", "url_pos_bancard",
            "utilizar_pos_dinelco", "url_pos_dinelco"})
    if table in ("computadoras", "sucursales") and sales_channels_installed():
        names += " canal_venta"
        refs = {**refs, "canal_venta": "canales_venta"}
        if table == "sucursales":
            names += " ceco_costo_ventas"
            refs["ceco_costo_ventas"] = "centros_costos"
    if table == "sucursales" and scale_barcode_type_installed():
        names += " tipo_codigo_balanza"
    if g.get("purchase_accounting"):
        fields = accounting_catalog_fields(table)
        if fields:
            names += " " + " ".join(fields)
            refs = {**refs,**dict.fromkeys(fields,"cuentas_contables")}
    if table == "centros_costos" and g.get("default_profit_center"):
        names += " beneficio_predeterminado"
        refs = {**refs, "beneficio_predeterminado": "centros_beneficios"}
    if table == "empresas" and g.get("company_parameters"):
        moved = {"moneda_venta", "condicion_venta", "lista_precio", "tipo_costeo"}
        names = " ".join(name for name in names.split() if name not in moved)
        names += " moneda_secundaria venta_tipo_contribuyente venta_actividad_economica"
        refs = {key: value for key, value in refs.items() if key not in moved}
        refs["moneda_secundaria"] = "monedas"
    if g.get("article_options") and table in {"articulos", "clientes", "proveedores"}:
        names += " grupo"
        refs = {**refs, "grupo": "grupos_" + table}
        if table == "articulos":
            names += " " + " ".join(ARTICLE_CLASSIFICATIONS)
            refs.update(dict.fromkeys(ARTICLE_CLASSIFICATIONS, "clasificaciones"))
    return title, names, refs


OPTIONAL_REFS = {"cuenta_cobrar_ventas","cuenta_anticipo_clientes","cuenta_contrapartida_entrada","cuenta_pagar","cuenta_anticipo_proveedor","cuenta_costo","cuenta_stock","cuenta_ventas",
                 "cuenta_control_compras","cuenta_notas_credito","cuenta_forma_pago","beneficio_predeterminado","moneda_secundaria","padre","lista_precio","deposito_venta","grupo","proveedor","cliente",*ARTICLE_CLASSIFICATIONS}
COMPANY_PARAMS = ("moneda_venta","condicion_venta","moneda_local","lista_precio","tipo_costeo")
MOVED_COMPANY_PARAMS = ("moneda_local", "moneda_secundaria",
                        "venta_tipo_contribuyente", "venta_actividad_economica")
DEFAULTS = {"activo": True, "controla_stock": True, "habilitado": True, "papel": 80,
            "modelo_documento": "ticket80", "modo_impresion": "vista_previa",
            "mostrar_comprobante": "si", "pagina_codigo_ticket": "cp850",
            "mostrar_en_pos": True, "utiliza_pos": False, "utilizar_pos_bancard": False,
            "utilizar_pos_dinelco": False, "tipo_codigo_balanza": "peso",
            "iva": 10, "unidad": "UN"}


def connection(web=False):
    database_url = (os.environ.get("DATABASE_URL_APP") if web else None) or os.environ.get("DATABASE_URL")
    if not database_url or not database_url.strip():
        raise click.ClickException("Configurá DATABASE_URL en el archivo pos-nawa.env de Colossus Enterprise.")
    database_url = cloud_security.harden_database_url(database_url)
    return psycopg.connect(database_url, row_factory=dict_row,
                           options="-c timezone=America/Asuncion")


def sql(query, *values):
    return g.db.execute(query, values)


def one(query, *values):
    return sql(query, *values).fetchone()


def rows(query, *values):
    return sql(query, *values).fetchall()


def required(record, message):
    if not record:
        raise ValueError(message)
    return record


def require_approved_to_annul(action, approved):
    if action == "anular" and not approved:
        raise ValueError("Solo se puede anular un registro aprobado. Aprobalo primero.")


def field(name):
    return request.form.get(name, "").strip() or None


def money(value, places=0, signed=False):
    quantum = Decimal(1).scaleb(-places)
    try:
        amount = Decimal(value)
        if not amount.is_finite() or (not signed and amount < 0) or amount != amount.quantize(quantum):
            raise ValueError
        return amount
    except (TypeError, InvalidOperation, ValueError):
        raise ValueError("Revisá los importes o las cantidades ingresadas.") from None


def rounded(value, places=0):
    return value.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)


def account_option_rows(where="true", *values):
    return rows(f"""SELECT a.id,a.codigo || ' · ' || a.nombre || ' · ' || c.nombre AS nombre
                    FROM cuentas_contables a JOIN clases_cuentas_contables c ON c.codigo=a.clase
                    WHERE {where} ORDER BY a.codigo,a.id""", *values)


def option_rows(table, current=None, restrict_currency=False):
    if table in ("canales_venta", "centros_costos"):
        return rows(f"SELECT id,codigo || ' · ' || nombre AS nombre FROM {table} ORDER BY codigo,id")
    if table == "cuentas_contables":
        return account_option_rows()
    if table == "monedas" and restrict_currency:
        return rows("""SELECT id,codigo || ' · ' || descripcion AS nombre FROM monedas
                       WHERE id=ANY(%s::bigint[]) OR id=%s ORDER BY codigo""",
                    enabled_currency_ids(), current)
    if table == "sesiones":
        return rows("""SELECT s.id, c.nombre || ' · turno ' || s.id AS nombre
                       FROM sesiones s JOIN cajas c ON c.id=s.caja
                       WHERE s.cierre IS NULL AND s.caja=%s AND (%s OR s.usuario=%s) ORDER BY s.id""",
                    g.box["id"] if g.box else None, is_admin(), g.user["id"])
    if table in ("clientes","proveedores"):
        return rows(f"SELECT id,nombre,documento AS busqueda FROM {table} ORDER BY nombre,id")
    if table == "listas_precios":
        return rows("""SELECT l.id,l.nombre,m.decimales FROM listas_precios l JOIN monedas m ON m.id=l.moneda
                       ORDER BY l.nombre,l.id""")
    if table in ("clasificaciones", "tipos_clasificacion", "grupos_articulos", "grupos_clientes", "grupos_proveedores"):
        return rows(f"SELECT id,codigo::text || ' · ' || descripcion nombre FROM {table} ORDER BY codigo,id")
    label = "codigo || ' · ' || descripcion" if table == "monedas" else "nombre"
    return rows(f"SELECT id,{label} AS nombre FROM {table} ORDER BY nombre,id")


def is_admin():
    return g.user["rol"] == "Administrador"


def administrator():
    if not is_admin() and not g.get("profile_authorized"):
        abort(403)


@app.get("/favicon.ico")
def favicon():
    return app.send_static_file("colossus-enterprise.ico")


GENERAL_ENDPOINTS = {"general_login", "general_panel", "general_create", "general_edit", "general_logout", "general_home_image", "general_menu"}


@app.before_request
def authenticate():
    # Let Flask handle unmatched URLs without altering the login session.
    # Browsers can request /favicon.ico independently of the login form.
    if request.endpoint in (None, "static", "favicon"):
        return
    if request.endpoint in GENERAL_ENDPOINTS:
        return authenticate_general()
    g.db = connection(web=True)
    tenant_schema = one(
        "SELECT to_regprocedure('public.nawa_empresas_login()') IS NOT NULL AS actual, "
        "to_regclass('public.usuarios_empresas') IS NOT NULL AS anterior"
    )
    g.multi_company = tenant_schema["actual"]
    if tenant_schema["anterior"] and not g.multi_company:
        abort(503, description="Ejecutá migrar-usuarios-empresa antes de iniciar el POS.")
    if g.multi_company:
        if not os.environ.get("DATABASE_URL_APP"):
            abort(503, description="Configurá DATABASE_URL_APP para la operación multiempresa.")
        sql("SET ROLE nawa_operativo")
        sql("SET search_path TO public, pg_catalog")
        g.db.commit()
    g.sales_channels = sales_channels_installed()
    g.article_options = g.multi_company and one(
        "SELECT to_regclass('public.opciones') IS NOT NULL AS instalada"
    )["instalada"]
    g.company_parameters = g.article_options and one(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' "
        "AND table_name='opciones' AND column_name='tipo_costeo') AS instalada"
    )["instalada"]
    g.invoice_exchange_rates = g.company_parameters and one(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.documentos') "
        "AND attname='tasa_secundaria' AND NOT attisdropped) AS instalada"
    )["instalada"]
    g.company_currency_options = g.article_options and one(
        "SELECT to_regclass('public.monedas_no_habilitadas') IS NOT NULL AS instalada"
    )["instalada"]
    if request.method == "POST":
        token = session.get("csrf", "")
        if not token or not hmac.compare_digest(token.encode(), request.form.get("csrf", "").encode()):
            if request.endpoint == "login":
                reason = "formulario" if token else "sesion"
                return redirect(url_for("login", motivo=reason), code=303)
            abort(400)
    g.user = g.box = None
    if request.endpoint == "login":
        return

    user_id = session.get("user") if session.get("login_version") == 2 else None
    if g.multi_company:
        company_id = session.get("empresa")
        if user_id and company_id:
            sql("SELECT set_config('nawa.empresa',%s,false),set_config('nawa.usuario',%s,false)",
                str(company_id), str(user_id))
            g.db.commit()
            g.user = one(
                "SELECT u.id,u.nombre,u.usuario,u.rol,u.sucursal,u.deposito_venta,"
                "u.empresa_id AS empresa,e.nombre AS empresa_nombre FROM usuarios u "
                "JOIN empresas e ON e.id=u.empresa_id WHERE u.id=%s AND u.empresa_id=%s "
                "AND u.activo AND e.activo", user_id, company_id
            )
    elif user_id:
        g.user = one("SELECT id,nombre,usuario,rol,sucursal,deposito_venta FROM usuarios WHERE id=%s AND activo",
                     user_id)
    if not g.user:
        session.clear()
        return redirect(url_for("login"))
    g.accounting_catalogs_installed = g.multi_company and is_admin() and one(
        "SELECT to_regclass('public.centros_costos') IS NOT NULL AS instalada"
    )["instalada"]
    g.default_profit_center = g.accounting_catalogs_installed and one(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' "
        "AND table_name='centros_costos' AND column_name='beneficio_predeterminado') AS instalada"
    )["instalada"]
    g.plan_catalogs_installed = g.accounting_catalogs_installed and one(
        "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' "
        "AND table_name='cuentas_rubros_presentacion' AND column_name='id') AS instalada"
    )["instalada"]
    g.accounting_closures = g.multi_company and is_admin() and one(
        "SELECT to_regclass('public.cierres_contables') IS NOT NULL AS instalada"
    )["instalada"]
    g.manual_journals = g.accounting_closures and one(
        "SELECT to_regclass('public.asientos_contables') IS NOT NULL AS instalada"
    )["instalada"]
    g.purchase_accounting = g.multi_company and one(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.opciones') "
        "AND attname='cuenta_iva_compra_10' AND NOT attisdropped) AS instalada"
    )["instalada"]
    g.stock_accounting = g.purchase_accounting and one(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.causas_stock') "
        "AND attname='cuenta_costo' AND NOT attisdropped) AS instalada"
    )["instalada"]
    g.stock_entry_accounting = g.stock_accounting and one(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.causas_stock') "
        "AND attname='cuenta_contrapartida_entrada' AND NOT attisdropped) AS instalada"
    )["instalada"]
    g.stock_sales_accounting = g.stock_accounting and one(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.documentos_stock_detalle') "
        "AND attname='cuenta_costo_aplicada' AND NOT attisdropped) AS instalada"
    )["instalada"]
    g.supplier_credits = g.purchase_accounting and one(
        "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='documentos'::regclass "
        "AND attname='cuenta_saldo_proveedor_aplicada' AND NOT attisdropped) AS instalada"
    )["instalada"]
    g.supplier_return_requests = g.supplier_credits and one(
        "SELECT to_regclass('public.solicitudes_nc_proveedor') IS NOT NULL AS instalada"
    )["instalada"]
    g.finance_masters = one(
        "SELECT to_regclass('public.cheques_propios') IS NOT NULL AS instalada"
    )["instalada"]
    g.finance_movements = g.finance_masters and one(
        "SELECT to_regclass('public.movimientos_financieros') IS NOT NULL AS instalada"
    )["instalada"]
    g.bank_deposits = g.finance_masters and one(
        "SELECT to_regclass('public.depositos_bancarios') IS NOT NULL AS instalada"
    )["instalada"]
    g.bank_reconciliations = g.finance_masters and one(
        "SELECT to_regclass('public.conciliaciones_bancarias') IS NOT NULL AS instalada"
    )["instalada"]
    g.cheque_print_templates = g.finance_masters and one(
        "SELECT to_regclass('public.plantillas_impresion_cheques') IS NOT NULL AS instalada"
    )["instalada"]
    reservation = browser_reservation()
    if reservation:
        g.box = available_box(None,g.user["sucursal"],browser=reservation)


@app.teardown_request
def close_database(error):
    if "db" in g:
        g.db.close()


class PaymentValidationError(ValueError):
    pass


@app.errorhandler(ValueError)
@app.errorhandler(psycopg.IntegrityError)
@app.errorhandler(psycopg.DataError)
@app.errorhandler(psycopg.errors.RaiseException)
def invalid(error):
    g.db.rollback()
    message = str(error) if isinstance(error, ValueError) else "Revisá los datos. Hay un valor inválido, repetido o un registro vinculado."
    if isinstance(error, psycopg.errors.RaiseException):
        message = error.diag.message_primary
    if isinstance(error, (psycopg.IntegrityError, psycopg.DataError)):
        diag = error.diag
        app.logger.warning("Validación de base de datos: SQLSTATE=%s, tabla=%s, columna=%s, restricción=%s, mensaje=%s",
                           error.sqlstate, diag.table_name, diag.column_name,
                           diag.constraint_name, diag.message_primary)
        if diag.constraint_name == "cuentas_bancarias_cuenta_contable_uidx":
            message = "Esta cuenta contable ya está asignada a otra cuenta bancaria."
        if request.endpoint == "stock_document":
            message = stock_database_error(error, g.get("stock_write_context"))
    if g.get("inline_journal_save") or g.get("inline_save"):
        return {"error": message}, 400
    if g.get("inline_sale_save"):
        return {"error": message, "panel": "payments" if isinstance(error, PaymentValidationError) else None}, 400
    return render_template("error.html", message=message), 400


def stock_database_error(error, context=None):
    diag = error.diag
    if diag.constraint_name == "documentos_stock_tipo_transaccion_check":
        reason = ("PostgreSQL rechazó el tipo de transacción. Para Salida por Ventas, "
                  "ejecutá la migración actualizar-salida-ventas en la base que usa Waitress.")
    elif diag.constraint_name == "documentos_stock_origen_venta_check":
        reason = "PostgreSQL rechazó el vínculo con el documento de venta de origen."
    else:
        reason = {
            "23502": "Falta un dato obligatorio.",
            "23503": "El vínculo con otro registro no es válido o impide la operación.",
            "23505": "PostgreSQL detectó un valor duplicado.",
            "23514": "Un dato incumple una regla de la base de datos.",
            "22003": "Una cantidad o un importe está fuera del rango permitido.",
        }.get(error.sqlstate, "PostgreSQL rechazó un dato del documento.")
    identifiers = (error.sqlstate, diag.table_name, diag.constraint_name, diag.column_name)
    reference = " · ".join(value for value in identifiers if value)
    location = f" en {context}" if context else ""
    return f"No se pudo completar la operación de stock{location}. {reason} Detalle técnico ({reference})."


@app.context_processor
def layout():
    return dict(accounting_catalogs=ACCOUNTING_CATALOGS, accounting_trees=ACCOUNTING_TREES, plan_catalogs=PLAN_CATALOGS, cat=CAT, types=TYPES, read=READ, stock_types=STOCK_TYPES, can_list=can_list, supplier_payments_installed=supplier_payments_installed, menu_mode=menu_mode, menu_style=menu_style)


def can_list(section):
    if section == "asientos_contables" and not g.get("manual_journals"):
        return False
    if section == "cierres_contables" and not g.get("accounting_closures"):
        return False
    if section in PLAN_CATALOGS and not g.get("plan_catalogs_installed"):
        return False
    if section in ACCOUNTING_CATALOGS and not g.get("accounting_catalogs_installed"):
        return False
    if section in ("causas_movimientos_financieros", "movimientos_financieros") and not g.get("finance_movements"):
        return False
    if section == "depositos_bancarios" and not g.get("bank_deposits"):
        return False
    if section == "conciliaciones_bancarias" and not g.get("bank_reconciliations"):
        return False
    # Menú: basta la tabla base. Lo transaccional (aprobado/anulado) se exige al abrir.
    if section == "vales" and not vales_base_schema_installed():
        return False
    if section in FINANCE_MASTERS and (not g.get("finance_masters") or not is_admin()):
        return False
    if section in ARTICLE_GROUP_CATALOGS and not g.get("article_options"):
        return False
    if g.get("multi_company") and section == "monedas":
        return False
    if not is_admin() and security_installed():
        return security_record_allowed(section) or (
            g.get("profile_authorized") and request.endpoint in (
                "journal_report","ledger_report","bank_ledger_report","purchase_invoice_report","sale_invoice_report",
                "marangatu_report","vat_book","dnit_statement","fiscal_auxiliary_inventory","accounts_balance_report"))
    return is_admin() or section in CASHIER_SECTIONS


@app.template_filter("gs")
def guaranies(value):
    return f"{value:,.0f}".replace(",", ".") if value is not None else "—"


def require_legacy_schema(db):
    if db.execute("SELECT (to_regclass('public.usuarios_empresas') IS NOT NULL OR to_regprocedure('public.nawa_empresas_login()') IS NOT NULL) AS instalada").fetchone()["instalada"]:
        raise click.ClickException("Usá una migración compatible con multiempresa.")


@app.cli.command("actualizar-ventas")
def update_sales():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_deposito_venta_sucursal.sql").read_text(encoding="utf-8"))
        apply_sale_numbering(db)
    click.echo("Actualización de ventas instalada.")


@app.cli.command("actualizar-codigos-barras-facturas")
def update_invoice_barcodes():
    with connection() as db:
        apply_invoice_barcodes(db)
    click.echo("Códigos de barras habilitados en el detalle de facturas.")


def apply_invoice_barcodes(db):
    db.execute(Path(__file__).with_name("migracion_barras_facturas.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-stock-ventas")
def update_sale_stock():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_stock_ventas.sql").read_text(encoding="utf-8"))
    click.echo("Opción de stock de facturas de venta instalada.")


@app.cli.command("actualizar-stock-compras")
def update_purchase_stock():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_stock_compras.sql").read_text(encoding="utf-8"))
    click.echo("Opción de stock de facturas de compra instalada.")


def purchase_stock_default():
    if not g.article_options:
        return True
    option = one("SELECT compra_actualiza_stock FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return option["compra_actualiza_stock"] if option else True


def sale_stock_default():
    if not g.article_options:
        return True
    option = one("SELECT venta_actualiza_stock FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return option["venta_actualiza_stock"] if option else True


def apply_sale_numbering(db):
    db.execute(Path(__file__).with_name("migracion_numeracion_ventas.sql").read_text(encoding="utf-8"))


def apply_finance_master_schema(db):
    db.execute(Path(__file__).with_name("migracion_maestros_finanzas.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-maestros-finanzas")
def update_finance_master_schema():
    with connection() as db:
        apply_finance_master_schema(db)
    click.echo("Datos maestros de Finanzas habilitados.")


def apply_finance_movement_schema(db):
    db.execute(Path(__file__).with_name("migracion_movimientos_financieros.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-movimientos-financieros")
def update_finance_movement_schema():
    with connection() as db:
        apply_finance_master_schema(db)
        apply_finance_movement_schema(db)
    click.echo("Causas y movimientos financieros habilitados.")


def apply_finance_cheque_schema(db):
    db.execute(Path(__file__).with_name("migracion_cheques_movimientos.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-cheques-movimientos")
def update_finance_movement_cheques():
    with connection() as db:
        apply_finance_master_schema(db)
        apply_finance_movement_schema(db)
        apply_finance_cheque_schema(db)
    click.echo("Selección de cheques en movimientos financieros instalada.")


def apply_bank_deposit_schema(db):
    db.execute(Path(__file__).with_name("migracion_depositos_bancarios.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-conciliaciones-bancarias")
def update_bank_reconciliation_schema():
    with connection() as db:
        ready = db.execute("""SELECT to_regclass('public.asiento_partidas') IS NOT NULL
            AND to_regclass('public.cuentas_bancarias') IS NOT NULL
            AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                AND table_name='cuentas_bancarias' AND column_name='cuenta_contable') AS lista""").fetchone()
        if not ready["lista"]:
            raise click.ClickException("Ejecutá actualizar-asientos-manuales y actualizar-contabilidad-finanzas primero.")
        db.execute("SELECT pg_advisory_xact_lock(29132301)")
        db.execute(Path(__file__).with_name("migracion_conciliaciones_bancarias.sql").read_text(encoding="utf-8"))
    click.echo("Conciliaciones bancarias habilitadas. Ejecutá actualizar-historia para registrar su historia.")


@app.cli.command("actualizar-depositos-bancarios")
def update_bank_deposit_schema():
    with connection() as db:
        apply_finance_master_schema(db)
        apply_bank_deposit_schema(db)
    click.echo("Depósitos bancarios habilitados. Ejecutá actualizar-historia para registrar su historia.")


@app.cli.command("actualizar-plantillas-impresion-cheques")
def update_cheque_print_template_schema():
    with connection() as db:
        ready = db.execute("SELECT to_regclass('public.chequeras') IS NOT NULL AS lista").fetchone()
        if not ready["lista"]:
            raise click.ClickException("Ejecutá actualizar-maestros-finanzas primero.")
        db.execute("SELECT pg_advisory_xact_lock(29132302)")
        db.execute(Path(__file__).with_name("migracion_plantillas_impresion_cheques.sql").read_text(encoding="utf-8"))
    click.echo("Plantillas de impresión de cheques habilitadas. Ejecutá actualizar-historia para registrar su historia.")


def apply_schema(db):
    db.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))
    apply_purchase_schema(db)
    apply_finance_master_schema(db)
    apply_finance_movement_schema(db)
    apply_finance_cheque_schema(db)
    apply_company_logo_schema(db)
    apply_precision_schema(db)
    apply_purchase_orders_schema(db)
    apply_stock_causes_schema(db)
    apply_stock_transaction_types_schema(db)
    apply_transaction_registry_schema(db)
    apply_bank_deposit_schema(db)
    apply_article_cost_schema(db)
    apply_classification_schema(db)
    db.execute(Path(__file__).with_name("migracion_deposito_venta_sucursal.sql").read_text(encoding="utf-8"))
    apply_sale_numbering(db)
    db.execute(Path(__file__).with_name("migracion_impresion_ventas.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_ordenes_venta.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_entrada_factura_compra.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_salida_ventas.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_costos_salidas.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_costo_factura_venta.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_filtros_conteo.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_estado_conteos.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_ajustes_conteo.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_numeracion_stock.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_descuentos.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_saldo_nota_credito.sql").read_text(encoding="utf-8"))
    apply_invoice_barcodes(db)
    ensure_vales_schema(db)


@app.cli.command("actualizar-vales-compras")
def update_purchase_vouchers():
    with connection() as db:
        ensure_vales_schema(db)
    click.echo("Vales de compras instalados.")


@app.get("/pos/vales/buscar")
def pos_vale_lookup():
    if not can_list("pos"):
        abort(403)
    if not vales_schema_installed():
        return {"ok": False, "error": "Vales de compras no instalados."}, 409
    currency = request.args.get("moneda", type=int)
    if not currency:
        return {"ok": False, "error": "Falta la moneda de la factura."}, 400
    try:
        vale = lookup_vale_for_redemption(request.args.get("numero"), currency_id=currency)
    except ValueError as error:
        return {"ok": False, "error": str(error)}, 409
    return {
        "ok": True,
        "vale": {
            "id": vale["id"],
            "numero": vale["numero"],
            "monto": format(vale["monto"], "f"),
            "beneficiario": vale["beneficiario"],
            "moneda_codigo": vale["moneda_codigo"],
            "validez_desde": vale["validez_desde"].isoformat(),
            "validez_hasta": vale["validez_hasta"].isoformat(),
        },
    }


@app.get("/pos/articulo-es-vale")
def pos_article_is_vale():
    """Determina si el artículo pertenece al grupo de vales de Opciones → Ventas."""
    if not can_list("pos"):
        abort(403)
    article_id = request.args.get("articulo", type=int)
    if not article_id:
        return {"ok": False, "error": "Falta el artículo."}, 400
    options = sale_options_for_vales()
    grupo_vales = options["grupo_vales"]
    article = one(
        "SELECT id, grupo FROM articulos WHERE empresa_id=%s AND id=%s AND activo",
        g.user["empresa"],
        article_id,
    )
    if not article:
        return {"ok": False, "error": "Artículo no encontrado."}, 404
    is_vale = article_matches_vale_group(article.get("grupo"), grupo_vales)
    return {
        "ok": True,
        "vale_compras": bool(is_vale),
        "grupo_articulo": article.get("grupo"),
        "grupo_vales": grupo_vales,
    }


@app.cli.command("ensayar-multiempresa")
def rehearse_multi_company():
    """Comprueba la migración multiempresa y revierte todos sus cambios."""
    script = Path(__file__).with_name("ensayo_multiempresa.sql")
    try:
        with connection() as db:
            db.execute(script.read_text(encoding="utf-8"))
            result = db.execute(
                "SELECT (SELECT count(*) FROM alcance_multiempresa) AS tablas, "
                "(SELECT count(*) FROM public.usuarios_empresas) AS accesos"
            ).fetchone()
            db.rollback()
    except psycopg.Error as error:
        detail = error.diag.message_detail
        message = error.diag.message_primary or "Error de conexión o ejecución."
        if detail:
            message += f" {detail}"
        raise click.ClickException(f"Ensayo revertido. {message}") from error
    click.echo(
        f"Ensayo correcto: {result['tablas']} tablas verificadas, "
        f"{result['accesos']} accesos simulados. Todos los cambios se revirtieron."
    )


@app.cli.command("activar-multiempresa")
@click.option("--rol-web", required=True, help="Rol LOGIN dedicado al servidor web, creado previamente en PostgreSQL.")
def activate_multi_company(rol_web):
    """Instala el aislamiento y los accesos iniciales en una base de prueba."""
    with connection() as db:
        if not db.execute("SELECT 1 FROM pg_roles WHERE rolname='nawa_operativo'").fetchone():
            raise click.ClickException("Falta crear el rol nawa_operativo con la cuenta administradora de PostgreSQL.")
        role = db.execute(
            "SELECT 1 FROM pg_roles WHERE rolname=%s AND rolcanlogin AND NOT rolsuper "
            "AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolinherit "
            "AND NOT rolreplication AND rolname <> current_user",
            (rol_web,),
        ).fetchone()
        if not role:
            raise click.ClickException("El rol web debe ser LOGIN NOINHERIT y distinto del propietario.")
        grants = db.execute(
            "SELECT pg_has_role(current_user,'nawa_operativo','SET') AS migracion, "
            "pg_has_role(%s::name,'nawa_operativo','SET') AS web",
            (rol_web,),
        ).fetchone()
        if not grants["migracion"] or not grants["web"]:
            raise click.ClickException("El administrador de PostgreSQL debe otorgar nawa_operativo al rol web y al de migración con SET TRUE.")
        for filename in ("ensayo_multiempresa.sql", "activar_multiempresa.sql", "usuarios_por_empresa.sql"):
            db.execute(Path(__file__).with_name(filename).read_text(encoding="utf-8"))
        apply_article_options_schema(db)
        apply_company_currency_schema(db)
        apply_company_parameters_schema(db)
        apply_accounting_catalog_schema(db)
        db.execute(Path(__file__).with_name("migracion_beneficio_predeterminado.sql").read_text(encoding="utf-8"))
        apply_finance_master_schema(db)
        apply_finance_movement_schema(db)
        apply_bank_deposit_schema(db)
    click.echo("Multiempresa activada.")


@app.cli.command("migrar-usuarios-empresa")
def migrate_company_users():
    """Convierte los accesos previos en cuentas independientes por empresa."""
    try:
        with connection() as db:
            db.execute("SELECT pg_advisory_xact_lock(29132140)")
            if db.execute("SELECT to_regprocedure('public.nawa_empresas_login()') IS NOT NULL AS actual").fetchone()["actual"]:
                click.echo("Los usuarios ya están vinculados directamente a su empresa.")
                return
            if not db.execute("SELECT to_regclass('public.usuarios_empresas') IS NOT NULL AS anterior").fetchone()["anterior"]:
                raise click.ClickException("Primero instalá el esquema multiempresa.")
            db.execute(Path(__file__).with_name("usuarios_por_empresa.sql").read_text(encoding="utf-8"))
    except psycopg.Error as error:
        message = error.diag.message_primary or "Error al ejecutar la migración."
        raise click.ClickException(f"Migración revertida. {message}") from error
    click.echo("Usuarios migrados a empresa_id.")


@app.cli.command("verificar-multiempresa")
def verify_multi_company():
    """Ensaya operaciones cruzadas entre dos empresas y revierte los registros."""
    with connection() as db:
        script = Path(__file__).with_name("verificar_multiempresa.sql")
        db.execute(script.read_text(encoding="utf-8"))
        db.rollback()
    click.echo("Aislamiento verificado entre dos empresas. Registros de prueba revertidos.")


def install_general_admin(db, rol_web):
    role = db.execute(
        "SELECT 1 FROM pg_roles r WHERE r.rolname=%s AND r.rolcanlogin "
        "AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) "
        "AND r.rolname <> current_user AND NOT EXISTS "
        "(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)",
        (rol_web,),
    ).fetchone()
    if not role:
        raise click.ClickException("Creá un rol LOGIN exclusivo para el panel, sin membresías ni privilegios administrativos.")
    db.execute(Path(__file__).with_name("administracion_general.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("administracion_general_altas.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("administracion_general_edicion.sql").read_text(encoding="utf-8"))
    identifier = sql_composition.Identifier(rol_web)
    for grant in (
        "GRANT USAGE ON SCHEMA public TO {}",
        "GRANT SELECT ON public.monedas, public.unidades_medida, public.registros_transaccionales TO {}",
        "GRANT EXECUTE ON FUNCTION public.nawa_general_credencial(text), public.nawa_general_empresas() TO {}",
        "GRANT EXECUTE ON FUNCTION public.nawa_general_alta_empresa(text,text,text,text,text,text,text), "
        "public.nawa_general_alta_moneda(text,text,smallint,text,text), "
        "public.nawa_general_alta_unidad(text,text,smallint,text), "
        "public.nawa_general_alta_transaccion(text,text) TO {}",
        "GRANT EXECUTE ON FUNCTION public.nawa_general_editar_moneda(text,text,smallint,text,boolean,text), "
        "public.nawa_general_editar_unidad(text,text,smallint,boolean,text), "
        "public.nawa_general_editar_transaccion(text,text) TO {}",
    ):
        db.execute(sql_composition.SQL(grant).format(identifier))


@app.cli.command("actualizar-administracion-general")
@click.option("--rol-web", required=True)
def update_general_admin(rol_web):
    """Instala las funciones del panel sin cambiar sus cuentas."""
    with connection() as db:
        install_general_admin(db, rol_web)
    click.echo("Administración general actualizada.")


@app.cli.command("configurar-administracion-general")
@click.option("--rol-web", required=True, help="Rol PostgreSQL exclusivo de Administración general.")
@click.option("--usuario", required=True)
@click.password_option()
def configure_general_admin(rol_web, usuario, password):
    """Instala el panel y crea o actualiza su cuenta general."""
    username = usuario.strip().lower()
    if not username or len(password) < 12:
        raise click.ClickException("Ingresá un usuario y una contraseña de al menos 12 caracteres.")
    with connection() as db:
        install_general_admin(db, rol_web)
        db.execute(
            "INSERT INTO public.administradores_generales (usuario,clave_hash) VALUES (%s,%s) "
            "ON CONFLICT (usuario) DO UPDATE SET clave_hash=excluded.clave_hash,activo=true",
            (username, generate_password_hash(password)),
        )
    click.echo("Administración general configurada.")


@app.cli.command("crear-empresa")
@click.option("--nombre", required=True)
@click.option("--ruc", required=True)
@click.option("--direccion", required=True)
@click.option("--administrador", required=True, help="Nombre de usuario para la nueva cuenta.")
@click.option("--nombre-administrador", required=True, help="Nombre visible del administrador.")
@click.password_option()
def create_company(nombre, ruc, direccion, administrador, nombre_administrador, password):
    """Crea una empresa y su primer administrador en una transacción."""
    username = administrador.strip().lower()
    if not username or not nombre_administrador.strip() or len(password) < 12:
        raise click.ClickException("Ingresá los datos del administrador y una contraseña de al menos 12 caracteres.")
    with connection() as db:
        company = db.execute(
            "INSERT INTO empresas(nombre,ruc,direccion,moneda_local,moneda_venta) "
            "SELECT %s,%s,%s,id,id FROM monedas WHERE codigo='PYG' RETURNING id",
            (nombre, normalize_ruc(ruc)[0], direccion),
        ).fetchone()
        if not company:
            raise click.ClickException("Falta la moneda base PYG.")
        db.execute(
            "INSERT INTO usuarios(empresa_id,nombre,usuario,clave_hash,rol,creado_en,creado_por) "
            "VALUES (%s,%s,%s,%s,'Administrador',now(),'Configuración inicial')",
            (company["id"], nombre_administrador.strip(), username, generate_password_hash(password)),
        )
    click.echo(f"Empresa creada con ID {company['id']} y administrador {username}.")


def apply_classification_schema(db):
    db.execute(Path(__file__).with_name("migracion_clasificaciones.sql").read_text(encoding="utf-8"))
    apply_classification_parent_schema(db)


def apply_classification_parent_schema(db):
    db.execute(Path(__file__).with_name("migracion_padre_clasificaciones.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-padre-clasificaciones")
def update_classification_parent_schema():
    with connection() as db:
        apply_classification_parent_schema(db)
    click.echo("Jerarquía de clasificaciones actualizada.")


def apply_article_options_schema(db):
    apply_classification_parent_schema(db)
    db.execute(Path(__file__).with_name("migracion_opciones_articulos.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_descuentos.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_costos_salidas.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_ajustes_conteo.sql").read_text(encoding="utf-8"))


def apply_accounting_catalog_schema(db):
    db.execute(Path(__file__).with_name("migracion_centros_contables.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-centros-contables")
def update_accounting_catalogs():
    with connection() as db:
        if not db.execute("SELECT to_regprocedure('public.nawa_empresas_login()') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Esta actualización requiere el esquema multiempresa activo.")
        apply_accounting_catalog_schema(db)
    click.echo("Catálogos contables instalados.")


@app.cli.command("actualizar-plan-cuentas")
def update_chart_of_accounts():
    """Instala el plan de cuentas y los modelos de presentación."""
    migration = Path(__file__).with_name("migracion_plan_cuentas.sql")
    with connection() as db:
        installed = db.execute(
            "SELECT to_regprocedure('public.validar_jerarquia_contable()') IS NOT NULL "
            "AND to_regclass('public.centros_costos') IS NOT NULL AS instalada"
        ).fetchone()
        if not installed["instalada"]:
            raise click.ClickException("Ejecutá actualizar-centros-contables primero.")
        db.execute("SELECT pg_advisory_xact_lock(29132185)")
        db.execute(migration.read_text(encoding="utf-8"))
    click.echo("Plan de cuentas y modelos de presentación instalados.")


@app.cli.command("cargar-plan-cuentas")
def load_chart_of_accounts():
    """Carga el plan contable inicial de la empresa 1."""
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.cuentas_contables') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Ejecutá actualizar-plan-cuentas primero.")
        db.execute(Path(__file__).with_name("carga_plan_cuentas_empresa_1.sql").read_text(encoding="utf-8"))
    click.echo("Plan de cuentas base de la empresa 1 cargado.")


@app.cli.command("cargar-modelos-dnit")
def load_dnit_models():
    """Carga los modelos fiscales y las correspondencias iniciales de la empresa 1."""
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.cuentas_rubros_presentacion') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Ejecutá actualizar-plan-cuentas primero.")
        db.execute(Path(__file__).with_name("carga_modelos_dnit_empresa_1.sql").read_text(encoding="utf-8"))
    click.echo("Modelos fiscales y correspondencias iniciales de la empresa 1 cargados.")
    click.echo("Revisá revision_correspondencias_dnit_empresa_1.csv para completar la clasificación.")


@app.cli.command("ajustar-plan-nawa")
def adjust_nawa_chart():
    """Aplica las cuentas y correspondencias revisadas para la empresa 1."""
    with connection() as db:
        if not db.execute("""SELECT EXISTS (
            SELECT 1 FROM public.modelos_presentacion_contable WHERE empresa_id=1
            AND tipo='fiscal' AND codigo='DNIT-BG' AND estado_financiero='balance_general' AND version_modelo=1
        ) AS instalada""").fetchone()["instalada"]:
            raise click.ClickException("Ejecutá cargar-modelos-dnit primero.")
        db.execute(Path(__file__).with_name("ajuste_plan_nawa.sql").read_text(encoding="utf-8"))
    click.echo("Plan de cuentas y correspondencias revisadas de NAWA actualizados.")


@app.cli.command("cargar-compras-a-recibir")
def load_purchase_receipt_clearing_account():
    """Crea la cuenta de control de compras a recibir para la empresa 1."""
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.cuentas_contables') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Ejecutá actualizar-plan-cuentas y cargar-plan-cuentas primero.")
        db.execute(Path(__file__).with_name("carga_compras_a_recibir_empresa_1.sql").read_text(encoding="utf-8"))
    click.echo("Cuenta 1.1.03.03 de compras facturadas pendientes de recepción disponible para la empresa 1.")


@app.cli.command("cargar-mercaderias-dnit")
def load_dnit_merchandise():
    """Carga las cuentas y correspondencias DNIT de mercaderías para la empresa 1."""
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.cuentas_rubros_presentacion') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Ejecutá actualizar-plan-cuentas y cargar-modelos-dnit primero.")
        db.execute(Path(__file__).with_name("carga_mercaderias_empresa_1.sql").read_text(encoding="utf-8"))
    click.echo("Cuentas de mercaderías al 10 % y correspondencias DNIT cargadas para la empresa 1.")


@app.cli.command("cargar-anticipos-proveedores")
def load_supplier_advances():
    """Agrega los anticipos de proveedores y su correspondencia fiscal para la empresa 1."""
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.cuentas_rubros_presentacion') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Ejecutá actualizar-plan-cuentas y cargar-modelos-dnit primero.")
        db.execute(Path(__file__).with_name("carga_anticipos_proveedores_empresa_1.sql").read_text(encoding="utf-8"))
    click.echo("Cuentas de anticipos a proveedores y correspondencias DNIT-BG cargadas para la empresa 1.")


@app.cli.command("actualizar-cierre-periodos")
def update_accounting_closures():
    with connection() as db:
        installed = db.execute(
            "SELECT to_regprocedure('public.nawa_empresas_login()') IS NOT NULL AS instalada"
        ).fetchone()
        if not installed["instalada"]:
            raise click.ClickException("Esta actualización requiere el esquema multiempresa activo.")
        db.execute("SELECT pg_advisory_xact_lock(29132191)")
        db.execute(Path(__file__).with_name("migracion_cierre_periodos.sql").read_text(encoding="utf-8"))
    click.echo("Cierre de períodos contables instalado.")


@app.route("/contabilidad/cierres/nuevo", methods=["GET", "POST"], defaults={"item": None})
@app.route("/contabilidad/cierres/<int:item>", methods=["GET", "POST"])
def accounting_closure(item):
    if not g.accounting_closures:
        abort(404)
    post = request.method == "POST"
    cierre = None
    if item is not None:
        cierre = one("SELECT * FROM cierres_contables WHERE id=%s" + (" FOR UPDATE" if post else ""), item)
        if cierre is None:
            abort(404)
    if post:
        actor = g.user["usuario"]
        action = field("accion")
        if cierre and request.form.get("version", type=int) != cierre["version"]:
            raise ValueError("El cierre cambió. Volvé a abrirlo antes de continuar.")
        if action == "guardar" and (not cierre or not cierre["aprobado"]):
            try:
                hasta = date.fromisoformat(field("hasta") or "")
            except ValueError:
                raise ValueError("Ingresá una fecha de cierre válida.") from None
            transaccion = field("transaccion")
            closing_types = accounting_closing_types()
            if transaccion not in closing_types:
                raise ValueError("Seleccioná un tipo de transacción habilitado.")
            if cierre:
                sql("""UPDATE cierres_contables SET hasta=%s,transaccion=%s,comentario=%s,
                       version=version+1,editado_en=now(),editado_por=%s WHERE id=%s""",
                    hasta, transaccion, field("comentario"), actor, item)
            else:
                item = one("""INSERT INTO cierres_contables(hasta,transaccion,comentario,creado_por)
                              VALUES (%s,%s,%s,%s) RETURNING id""",
                           hasta, transaccion, field("comentario"), actor)["id"]
        elif action == "aprobar" and cierre and not cierre["aprobado"]:
            sql("""UPDATE cierres_contables SET aprobado=true,aprobado_en=now(),aprobado_por=%s,
                   version=version+1 WHERE id=%s""", actor,item)
        elif action == "desaprobar" and cierre and cierre["aprobado"]:
            sql("""UPDATE cierres_contables SET aprobado=false,reabierto_en=now(),reabierto_por=%s,
                   version=version+1 WHERE id=%s""", actor,item)
        else:
            raise ValueError("La acción no está disponible para este cierre.")
        g.db.commit()
        flash({"guardar": "Cierre guardado.", "aprobar": "Cierre aprobado.", "desaprobar": "Cierre desaprobado."}[action], "saved")
        return redirect(url_for("accounting_closure", item=item, refrescar_listado="cierres_contables",
                                editar=1 if action=="desaprobar" else None), code=303)
    editing = item is None or (not cierre["aprobado"] and request.args.get("editar") == "1")
    vigente = bool(cierre and cierre["aprobado"] and not one(
        "SELECT 1 FROM cierres_contables WHERE transaccion=%s AND aprobado AND hasta>%s LIMIT 1",
        cierre["transaccion"], cierre["hasta"]))
    audit = {label: cierre.get(key) for key,label in (
        ("creado_en","Fecha de creación"),("creado_por","Usuario de creación"),
        ("editado_en","Fecha de edición"),("editado_por","Usuario de edición"),
        ("aprobado_en","Fecha de aprobación"),("aprobado_por","Usuario de aprobación"),
        ("reabierto_en","Fecha de desaprobación"),("reabierto_por","Usuario de desaprobación"))} if cierre else {}
    if not post and item is None and (copy_id := request.args.get("copiar", type=int)):
        source = one("SELECT transaccion,comentario FROM cierres_contables WHERE id=%s", copy_id)
        if not source:
            abort(404)
        cierre = source
    return render_template("cierre_periodo.html", cierre=cierre or {}, item=item,
                           editing=editing, vigente=vigente, audit=audit, today=date.today(),
                           cierre_tipos=accounting_closing_types())


@app.cli.command("actualizar-asientos-manuales")
def update_manual_journals():
    with connection() as db:
        ready = db.execute("""SELECT to_regclass('public.cuentas_contables') IS NOT NULL
            AND to_regprocedure('public.validar_fecha_contable(bigint,text,date)') IS NOT NULL AS lista""").fetchone()
        if not ready["lista"]:
            raise click.ClickException("Ejecutá actualizar-plan-cuentas y actualizar-cierre-periodos primero.")
        db.execute("SELECT pg_advisory_xact_lock(29132195)")
        db.execute(Path(__file__).with_name("migracion_asientos_manuales.sql").read_text(encoding="utf-8"))
    click.echo("Asientos manuales instalados.")


JOURNAL_COLUMNS = ("cuenta","comentario","centro_costo","centro_beneficio","cliente","proveedor",
                   "codigo_conciliacion","base","debe_principal","haber_principal","debe_secundaria","haber_secundaria")


def journal_amounts(base, debit, credit, rate, principal_places, secondary_places):
    debit = money(debit or "0", principal_places if base == 1 else secondary_places)
    credit = money(credit or "0", principal_places if base == 1 else secondary_places)
    if (debit > 0) == (credit > 0) or max(debit, credit) >= 10**20:
        raise ValueError("Cada partida debe tener un importe válido en Debe o en Haber.")
    if base == 1:
        return debit, credit, rounded(debit / rate, secondary_places), rounded(credit / rate, secondary_places)
    return rounded(debit * rate, principal_places), rounded(credit * rate, principal_places), debit, credit


JOURNAL_AUXILIARIES = {"articulo": ("Artículo", "articulos"),
                       "cliente": ("Cliente", "clientes"),
                       "proveedor": ("Proveedor", "proveedores")}


def journal_storage_columns():
    installed = one("""SELECT EXISTS (SELECT 1 FROM pg_attribute
        WHERE attrelid='public.asiento_partidas'::regclass AND attname='articulo'
        AND NOT attisdropped) AS instalado""")["instalado"]
    return (*JOURNAL_COLUMNS, "articulo") if installed else JOURNAL_COLUMNS


def journal_lines(rate, currencies, base):
    keys = ("cuenta","comentario_partida","centro_costo","centro_beneficio","tipo_auxiliar","auxiliar","codigo_conciliacion","debe","haber")
    values = [request.form.getlist(key) for key in keys]
    if not values[0]:
        raise ValueError("Agregá al menos una partida con cuenta e importe.")
    if len(values[0]) > 500:
        raise ValueError("El asiento admite hasta 500 filas.")
    if len({len(col) for col in values}) != 1:
        raise ValueError("No coinciden las filas de Partida y Otro. Revisá el detalle antes de guardar.")
    result = []
    for number,row in enumerate(zip(*values),1):
        account, comment, cost, benefit, auxiliary_type, auxiliary, reconciliation, debit, credit = (
            value.strip() or None for value in row
        )
        if not any((account,comment,cost,benefit,auxiliary_type,auxiliary,reconciliation)):
            places = currencies["dec_principal"] if base == 1 else currencies["dec_secundaria"]
            if not money(debit or "0",places) and not money(credit or "0",places):
                continue
        try:
            amounts = journal_amounts(int(base),debit,credit,rate,currencies["dec_principal"],currencies["dec_secundaria"])
        except ValueError as error:
            raise ValueError(f"Fila {number}: {error}") from None
        except InvalidOperation:
            raise ValueError(f"Fila {number}: el importe convertido supera el límite permitido.") from None
        if max(amounts) >= 10**20:
            raise ValueError("El importe convertido supera el límite permitido.")
        if reconciliation and BANK_RECONCILIATION_CODE.fullmatch(reconciliation.upper()):
            raise ValueError(f"Fila {number}: los códigos CB-MMAAAA los asigna la conciliación bancaria.")
        if (auxiliary_type or auxiliary) and (auxiliary_type not in JOURNAL_AUXILIARIES or not auxiliary or not auxiliary.isascii() or not auxiliary.isdecimal()):
            raise ValueError(f"Fila {number}: seleccioná el tipo y el auxiliar correspondiente.")
        client = auxiliary if auxiliary_type == "cliente" else None
        supplier = auxiliary if auxiliary_type == "proveedor" else None
        result.append(dict(zip(JOURNAL_COLUMNS, (required(account,f"Fila {number}: seleccioná una cuenta."),comment,
                           cost,benefit,client,supplier,reconciliation,int(base),*amounts)),
                           articulo=auxiliary if auxiliary_type == "articulo" else None))
    return required(result,"Ingresá al menos una partida.")


def validate_journal_lines(lines, branch, approving=False):
    settings = center_settings()
    for position,line in enumerate(lines,1):
        account = required(one("""SELECT codigo,nombre,requiere_tercero,requiere_centro_costo,requiere_centro_beneficio
            FROM cuentas_contables WHERE id=%s AND activo AND imputable""", line["cuenta"]),
            "Seleccioná cuentas activas e imputables.")
        if sum(bool(line.get(key)) for key in JOURNAL_AUXILIARIES) > 1:
            raise ValueError("Cada partida admite un solo auxiliar.")
        for key, (label, table) in JOURNAL_AUXILIARIES.items():
            if line.get(key) and not one(f"SELECT 1 FROM {table} WHERE id=%s AND activo", line[key]):
                raise ValueError(f"Seleccioná un auxiliar activo de tipo {label}.")
        if approving and account["requiere_tercero"] and not (line["cliente"] or line["proveedor"]):
            number = line.get("linea",position)
            raise ValueError(
                f"Fila {number} · {account['codigo']} {account['nombre']}. "
                "Esta cuenta requiere un auxiliar de clientes o proveedores. "
                "En la pestaña Otro, seleccioná el Tipo auxiliar y el Auxiliar de esa fila, "
                "guardá y volvé a aprobar."
            )
        for key, table, scope in (("centro_costo","centros_costos","alcance_costos"),
                                  ("centro_beneficio","centros_beneficios","alcance_beneficios")):
            if line[key] and not one(f"""SELECT 1 FROM {table} c WHERE c.id=%s AND c.activo AND c.imputable
                AND (%s='empresa' OR EXISTS (SELECT 1 FROM {table}_sucursales a
                    WHERE a.centro=c.id AND a.sucursal=%s))""",line[key],settings[scope],branch):
                raise ValueError(f"Revisá el {key.replace('_',' ')} de la cuenta {account['codigo']}.")
            if approving and account["requiere_"+key] and not line[key]:
                raise ValueError(f"La cuenta {account['codigo']} requiere {key.replace('_',' ')}.")
    if approving:
        totals = journal_totals(lines)
        if any(totals[debit] <= 0 or totals[debit] != totals[credit] for debit,credit in
               (("debe_principal","haber_principal"),("debe_secundaria","haber_secundaria"))):
            raise ValueError("El asiento debe cuadrar con importes positivos en ambas monedas.")


def journal_totals(lines):
    return {key:sum(line[key] for line in lines) for key in JOURNAL_COLUMNS[-4:]}


JOURNAL_ROUNDING_ACCOUNTS = {
    "cuenta_redondeo_perdida": ("Pérdidas por redondeo","gasto"),
    "cuenta_redondeo_ganancia": ("Ganancias por redondeo","ingreso"),
}


EXCHANGE_RESULT_ACCOUNTS = {
    "cuenta_cambio_perdida": ("Pérdidas por diferencias de cambio", "gasto"),
    "cuenta_cambio_ganancia": ("Ganancias por diferencias de cambio", "ingreso"),
}


def journal_option_accounts():
    return {**JOURNAL_ROUNDING_ACCOUNTS, **{
        key: value for key, value in EXCHANGE_RESULT_ACCOUNTS.items()
        if key in journal_rounding_settings()
    }}


def rounding_account_choices(kind):
    _, account_class = (JOURNAL_ROUNDING_ACCOUNTS | EXCHANGE_RESULT_ACCOUNTS)[kind]
    return account_option_rows("""a.clase=%s AND a.activo AND a.imputable AND NOT a.requiere_tercero
        AND NOT a.requiere_centro_costo AND NOT a.requiere_centro_beneficio""",account_class)


def journal_rounding_settings():
    options = one("SELECT to_jsonb(o) AS datos FROM opciones o WHERE empresa_id=%s",g.user["empresa"])
    data = options["datos"] if options else {}
    return {key: data[key] for key in JOURNAL_ROUNDING_ACCOUNTS | EXCHANGE_RESULT_ACCOUNTS if key in data}


def journal_rounding_delta(lines, journal, currency):
    totals = journal_totals(lines)
    if all(totals[f"debe_{key}"] == totals[f"haber_{key}"] for key in ("principal","secundaria")):
        return None
    source = 1 if journal["moneda_origen"] == journal["moneda_principal"] else 2
    primary,secondary = ("principal","secundaria") if source==1 else ("secundaria","principal")
    if totals[f"debe_{primary}"] != totals[f"haber_{primary}"]:
        raise ValueError("El Debe y el Haber deben cuadrar en la moneda del asiento.")
    if not lines or any(line["base"] != source or line.get("ajuste_redondeo") for line in lines):
        raise ValueError("Revisá la moneda de carga de las partidas antes de ajustar el redondeo.")
    for line in lines:
        converted = journal_amounts(source,str(line[f"debe_{primary}"]),str(line[f"haber_{primary}"]),
            journal["tasa_secundaria"],currency["dec_principal"],currency["dec_secundaria"])
        if converted != tuple(line[key] for key in JOURNAL_COLUMNS[-4:]):
            raise ValueError("Volvé a guardar las partidas para recalcular su conversión antes de aprobar.")
    return 3-source,secondary,totals[f"debe_{secondary}"]-totals[f"haber_{secondary}"]


def add_journal_rounding(lines, journal, currency):
    adjustment = journal_rounding_delta(lines,journal,currency)
    if not adjustment:
        return
    base,suffix,difference = adjustment
    side,kind = ("haber","cuenta_redondeo_ganancia") if difference > 0 else ("debe","cuenta_redondeo_perdida")
    account = journal_rounding_settings().get(kind)
    label,_ = JOURNAL_ROUNDING_ACCOUNTS[kind]
    if not account or account not in {row["id"] for row in rounding_account_choices(kind)}:
        raise ValueError(f"Configurá una cuenta válida de {label.lower()} en Opciones → Contabilidad.")
    line = dict.fromkeys(JOURNAL_COLUMNS,None)
    line.update(dict.fromkeys(JOURNAL_COLUMNS[-4:],Decimal(0)))
    line.update(cuenta=account,comentario="Ajuste automático por redondeo",base=base,ajuste_redondeo=True)
    line[f"{side}_{suffix}"] = abs(difference)
    fields = ",".join(JOURNAL_COLUMNS)
    placeholders = ",".join(["%s"] * (2+len(JOURNAL_COLUMNS)))
    sql(f"INSERT INTO asiento_partidas(asiento,linea,{fields},ajuste_redondeo) VALUES ({placeholders},true)",
        journal["id"],max(row["linea"] for row in lines)+1,*(line[key] for key in JOURNAL_COLUMNS))
    lines.append(line)


def next_journal_number(company):
    return one("""INSERT INTO secuencias_asientos(empresa_id,ultimo) VALUES (%s,1)
        ON CONFLICT (empresa_id) DO UPDATE SET ultimo=secuencias_asientos.ultimo+1 RETURNING ultimo""",company)["ultimo"]


def journal_currencies(company, journal):
    return one("""SELECT p.id AS moneda_principal,p.codigo AS principal,p.decimales AS dec_principal,
               s.id AS moneda_secundaria,s.codigo AS secundaria,s.decimales AS dec_secundaria
        FROM empresas e JOIN monedas p ON p.id=coalesce(%s,e.moneda_local)
        JOIN monedas s ON s.id=coalesce(%s,e.moneda_secundaria) WHERE e.id=%s""",
        journal["moneda_principal"] if journal else None,journal["moneda_secundaria"] if journal else None,company)


def daily_exchange_required(company):
    setting = one("""SELECT coalesce((to_jsonb(o)->>'exigir_tasa_diaria')::boolean,false) AS diaria
                     FROM opciones o WHERE empresa_id=%s""", company)
    return bool(setting and setting["diaria"])


def journal_exchange_rate(company, currencies, issued):
    exchange = one("""SELECT t.tasa_venta,m.para_convertir FROM tasas_cambio t
        JOIN monedas m ON m.id=t.moneda
        WHERE t.empresa=%s AND t.moneda=%s AND t.moneda_local=%s AND t.activo
          AND (NOT %s OR t.fecha=%s)
        ORDER BY t.fecha DESC,t.id DESC LIMIT 1""",
        company,currencies["moneda_secundaria"],currencies["moneda_principal"],daily_exchange_required(company),issued)
    if exchange:
        rate = exchange["tasa_venta"]
        normalized = rate if exchange["para_convertir"] == "Multiplicar" else rounded(Decimal(1)/rate,8)
        if 0 < normalized < 10**12:
            return normalized
    return None


@app.get("/contabilidad/asientos/cotizacion")
def journal_quote():
    if not can_list("asientos_contables"):
        abort(404)
    item = request.args.get("item",type=int)
    journal = one("SELECT * FROM asientos_contables WHERE id=%s",item) if item else None
    if item and (not journal or journal["transaccion_origen"]!="AM" or journal["estado"]!="pendiente"):
        abort(404)
    try:
        issued = date.fromisoformat(request.args.get("fecha",""))
    except ValueError:
        return {"tasa":None},400
    company = g.user["empresa"]
    currency = journal_currencies(company,journal)
    rate = journal_exchange_rate(company,currency,issued) if currency else None
    return {"tasa":format(rate,"f") if rate else None}


@app.route("/contabilidad/asientos/nuevo", methods=["GET","POST"], defaults={"item":None})
@app.route("/contabilidad/asientos/<int:item>", methods=["GET","POST"])
def manual_journal(item):
    if not can_list("asientos_contables"):
        abort(404)
    post = request.method == "POST"
    g.inline_journal_save = post and request.form.get("accion")=="guardar" and request.headers.get("Accept")=="application/json"
    actor = g.user["usuario"]
    company = g.user["empresa"]
    if post:
        one("SELECT id FROM empresas WHERE id=%s FOR UPDATE",company)
    journal = one("SELECT * FROM asientos_contables WHERE id=%s"+(" FOR UPDATE" if post else ""),item) if item else None
    if item and not journal:
        abort(404)
    manual = journal is None or journal["transaccion_origen"] == "AM"
    if post and not manual:
        abort(403)
    lines = rows("SELECT * FROM asiento_partidas WHERE asiento=%s ORDER BY linea",item) if journal else []
    draft = {"fecha": date.today(), "sucursal": g.user["sucursal"]}
    if not post and item is None and (copy_id := request.args.get("copiar", type=int)):
        source = one("SELECT * FROM asientos_contables WHERE empresa_id=%s AND id=%s", company, copy_id)
        if not source:
            abort(404)
        draft.update({key: source[key] for key in ("sucursal", "comentario", "referencia", "moneda_origen")})
        lines = rows("SELECT * FROM asiento_partidas WHERE empresa_id=%s AND asiento=%s ORDER BY linea", company, copy_id)
    currency = journal_currencies(company,journal)
    required(currency,"Configurá la moneda principal y secundaria en Empresa.")
    if post:
        action = field("accion")
        if journal and request.form.get("version",type=int)!=journal["version"]:
            raise ValueError("El asiento cambió. Volvé a abrirlo.")
        if action=="borrar" and journal and journal["estado"]=="pendiente" and journal["aprobado_en"] is None:
            sql("SELECT public.validar_fecha_contable(%s,'AM',%s)",company,journal["fecha"])
            sql("DELETE FROM asientos_contables WHERE id=%s",item)
            g.db.commit()
            flash("Asiento borrado.","saved")
            return redirect(url_for("listing",section="asientos_contables"),code=303)
        elif action=="contraasiento" and journal and journal["estado"]=="registrado" and not journal["reversa_de"]:
            try:
                issued = date.fromisoformat(field("fecha_reversa") or "")
            except ValueError:
                raise ValueError("Ingresá una fecha válida para el contraasiento.") from None
            if issued < journal["fecha"]:
                raise ValueError("El contraasiento no puede ser anterior al asiento original.")
            if one("SELECT id FROM asientos_contables WHERE reversa_de=%s AND estado<>'anulado'",item):
                raise ValueError("El asiento ya tiene un contraasiento vigente.")
            sql("SELECT public.validar_fecha_contable(%s,'AM',%s)",company,issued)
            reverse_id = one("""INSERT INTO asientos_contables(fecha,sucursal,comentario,referencia,
                    moneda_principal,moneda_secundaria,moneda_origen,tasa_secundaria,tasa_origen,creado_por,reversa_de)
                SELECT %s,sucursal,'Contraasiento del asiento ' || numero,referencia,
                    moneda_principal,moneda_secundaria,moneda_origen,tasa_secundaria,tasa_origen,%s,id
                FROM asientos_contables WHERE id=%s RETURNING id""",issued,actor,item)["id"]
            article_column = ",articulo" if "articulo" in journal_storage_columns() else ""
            sql(f"""INSERT INTO asiento_partidas(asiento,linea,cuenta,comentario,centro_costo,centro_beneficio,
                       cliente,proveedor,codigo_conciliacion,base,debe_principal,haber_principal,debe_secundaria,haber_secundaria,ajuste_redondeo{article_column})
                   SELECT %s,linea,cuenta,comentario,centro_costo,centro_beneficio,
                       cliente,proveedor,CASE WHEN codigo_conciliacion ~ '^CB-[0-9]{{6}}$' THEN NULL ELSE codigo_conciliacion END,
                       base,haber_principal,debe_principal,haber_secundaria,debe_secundaria,ajuste_redondeo{article_column}
                   FROM asiento_partidas WHERE asiento=%s""",reverse_id,item)
            sql("UPDATE asientos_contables SET numero_origen=id,numero=%s WHERE id=%s",next_journal_number(company),reverse_id)
            item = reverse_id
        elif action=="guardar" and (not journal or (journal["estado"]=="pendiente" and not journal["reversa_de"])):
            try:
                issued = date.fromisoformat(field("fecha") or "")
            except ValueError:
                raise ValueError("Ingresá una fecha contable válida.") from None
            branch = request.form.get("sucursal",type=int)
            required(one("SELECT id FROM sucursales WHERE id=%s AND activo",branch),"Seleccioná una sucursal activa.")
            rate = required(journal_exchange_rate(company,currency,issued),
                f"Falta una tasa de venta activa y válida para {currency['secundaria']} del {issued:%d/%m/%Y}.")
            comment = required(field("comentario"),"Ingresá el comentario del asiento.")
            origin_base = field("base_origen")
            if origin_base not in ("1","2"):
                raise ValueError("Seleccioná la moneda de origen.")
            origin = currency["moneda_principal"] if origin_base=="1" else currency["moneda_secundaria"]
            values = (issued,branch,comment,field("referencia"),origin,rate,1 if origin_base=="1" else rate,actor)
            lines = journal_lines(rate,currency,int(origin_base))
            validate_journal_lines(lines,branch)
            if journal:
                sql("""UPDATE asientos_contables SET fecha=%s,sucursal=%s,comentario=%s,referencia=%s,
                    moneda_origen=%s,tasa_secundaria=%s,tasa_origen=%s,editado_por=%s,editado_en=now(),
                    version=version+1 WHERE id=%s""",*values,item)
                sql("DELETE FROM asiento_partidas WHERE asiento=%s",item)
            else:
                item = one("""INSERT INTO asientos_contables(fecha,sucursal,comentario,referencia,moneda_origen,
                    tasa_secundaria,tasa_origen,creado_por,moneda_principal,moneda_secundaria)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",*values,
                    currency["moneda_principal"],currency["moneda_secundaria"])["id"]
                sql("UPDATE asientos_contables SET numero_origen=id WHERE id=%s",item)
            journal_type = field("tipo_asiento")
            if journal_type is not None:
                if journal_type not in JOURNAL_TYPES:
                    raise ValueError("Seleccioná un tipo de asiento válido.")
                if not journal_type_available():
                    raise ValueError("Aplicá la actualización de tipos de asiento.")
                sql("UPDATE asientos_contables SET tipo_asiento=%s WHERE id=%s", journal_type, item)
            columns = journal_storage_columns()
            if "articulo" not in columns and any(line["articulo"] for line in lines):
                raise ValueError("Ejecutá actualizar-auxiliares-asientos para guardar artículos.")
            fields = ",".join(columns)
            placeholders = ",".join(["%s"] * (2+len(columns)))
            with g.db.cursor() as cursor:
                cursor.executemany(f"INSERT INTO asiento_partidas(asiento,linea,{fields}) VALUES ({placeholders})",
                    [(item,n,*(line[key] for key in columns)) for n,line in enumerate(lines,1)])
            for number,line in enumerate(lines,1):
                line["linea"] = number
            add_journal_rounding(lines,{"id":item,"moneda_origen":origin,
                "moneda_principal":currency["moneda_principal"],"tasa_secundaria":rate},currency)
            if not journal or journal["numero"] is None:
                sql("UPDATE asientos_contables SET numero=%s WHERE id=%s",next_journal_number(company),item)
        elif action == "anular" and journal and journal["estado"] != "aprobado":
            require_approved_to_annul(action, False)
        elif journal and (journal["estado"],action) in {
            ("pendiente","aprobar"),("aprobado","desaprobar"),("aprobado","anular")
        }:
            if action != "aprobar":
                ensure_journal_not_reconciled(journal["id"])
            sql("SELECT public.validar_fecha_contable(%s,%s,%s)",company,journal["transaccion_origen"],journal["fecha"])
            state, audit_field = {"aprobar":("aprobado","aprobado"),"desaprobar":("pendiente","desaprobado"),
                                  "anular":("anulado","anulado")}[action]
            number = journal["numero"]
            if action=="aprobar" and not journal["reversa_de"]:
                add_journal_rounding(lines,journal,currency)
            if action == "aprobar":
                validate_journal_lines(lines,journal["sucursal"],approving=True)
            if action=="aprobar" and number is None:
                number = next_journal_number(company)
            sql(f"""UPDATE asientos_contables SET estado=%s,numero=%s,{audit_field}_en=now(),
                 {audit_field}_por=%s,version=version+1 WHERE id=%s""",state,number,actor,item)
        else:
            raise ValueError("La acción no está disponible para este asiento.")
        g.db.commit()
        if action == "aprobar":
            flash("Registro aprobado correctamente.", "success")
        else:
            flash("Asiento actualizado.","saved")
        destination = url_for("manual_journal",item=item,refrescar_listado="asientos_contables")
        if g.inline_journal_save:
            return {"url":destination}
        return redirect(destination,code=303)
    journal_types_installed = journal_type_available()
    editing = manual and (not journal or (journal["estado"]=="pendiente" and not journal["reversa_de"] and request.args.get("editar")=="1"))
    options = {key:rows(f"SELECT id,{label} AS nombre FROM {table} ORDER BY nombre,id")
               for key,table,label in (
                   ("centro_costo","centros_costos","codigo || ' · ' || nombre"),
                   ("centro_beneficio","centros_beneficios","codigo || ' · ' || nombre"),
                   ("cliente","clientes","nombre"),("proveedor","proveedores","nombre"),("sucursal","sucursales","nombre"))}
    auxiliary_types = JOURNAL_AUXILIARIES if "articulo" in journal_storage_columns() else {
        key: value for key, value in JOURNAL_AUXILIARIES.items() if key != "articulo"}
    options["articulo"] = rows("""SELECT id,codigo || ' · ' || nombre AS nombre
                                  FROM articulos WHERE activo OR NOT %s ORDER BY nombre,id""", editing) if "articulo" in auxiliary_types else []
    for line in lines:
        line["tipo_auxiliar"] = next((key for key in auxiliary_types if line.get(key)), None)
        line["auxiliar"] = line.get(line["tipo_auxiliar"])
    options["cuenta"] = account_option_rows("a.activo AND a.imputable") if editing else account_option_rows()
    if editing:
        lines = [line for line in lines if not line.get("ajuste_redondeo")]
        for key,table in (("centro_costo","centros_costos"),("centro_beneficio","centros_beneficios")):
            options[key] = rows(f"SELECT id,codigo || ' · ' || nombre AS nombre FROM {table} WHERE activo AND imputable ORDER BY codigo")
    audit = {f"{label} · {suffix}":(journal or {}).get(f"{key}_{field}") for key,label in (
        ("creado","Creación"),("editado","Edición"),("aprobado","Aprobación"),
        ("desaprobado","Desaprobación"),("anulado","Anulación"))
        for field,suffix in (("en","Fecha y hora"),("por","Usuario"))}
    counterpart = one("""SELECT id,numero FROM asientos_contables
        WHERE (reversa_de=%s AND estado<>'anulado') OR id=%s ORDER BY id DESC LIMIT 1""",
        item,journal["reversa_de"]) if journal else None
    defaults = {str(row["id"]): str(row["beneficio_predeterminado"]) for row in rows(
        "SELECT id,beneficio_predeterminado FROM centros_costos WHERE beneficio_predeterminado IS NOT NULL"
    )} if editing and g.default_profit_center else {}
    source_currency = one("SELECT codigo FROM monedas WHERE id=%s",journal["moneda_origen"])["codigo"] if journal else None
    quote = journal_exchange_rate(company,currency,journal["fecha"] if journal else date.today()) if editing else journal["tasa_secundaria"]
    return render_template("asiento_manual.html", item=item, manual=manual, source_currency=source_currency,
        journal_types=JOURNAL_TYPES, journal_types_installed=journal_types_installed, auxiliary_types=auxiliary_types,
        journal=journal or draft, lines=lines, totals=journal_totals(lines), currencies=currency,
        editing=editing, choices=options, audit=audit, defaults=defaults, counterpart=counterpart, today=date.today(), quote=quote)


PURCHASE_SUPPLIER_ACCOUNTS = {"cuenta_pagar":"Cuenta a pagar","cuenta_anticipo_proveedor":"Cuenta de anticipo a proveedor"}
PURCHASE_ITEM_ACCOUNTS = {"cuenta_costo":"Cuenta de costo","cuenta_stock":"Cuenta de stock","cuenta_ventas":"Cuenta de ventas",
                          "cuenta_control_compras":"Cuenta de control de compras","cuenta_notas_credito":"Cuenta de notas de crédito"}
PURCHASE_ACCOUNT_LABELS = {**PURCHASE_SUPPLIER_ACCOUNTS,**PURCHASE_ITEM_ACCOUNTS,
    "cuenta_forma_pago":"Cuenta contable de la forma de pago",
    "cuenta_iva_compra_10":"IVA crédito fiscal 10 %","cuenta_iva_compra_5":"IVA crédito fiscal 5 %"}
PURCHASE_ACCOUNT_CATALOGS = {
    "proveedores":PURCHASE_SUPPLIER_ACCOUNTS,"grupos_proveedores":PURCHASE_SUPPLIER_ACCOUNTS,
    "articulos":PURCHASE_ITEM_ACCOUNTS,"grupos_articulos":PURCHASE_ITEM_ACCOUNTS,
    "tipos_pago":{"cuenta_forma_pago":PURCHASE_ACCOUNT_LABELS["cuenta_forma_pago"]},
}
PURCHASE_ACCOUNT_DEFAULTS = tuple(key for key in PURCHASE_ACCOUNT_LABELS if key!="cuenta_forma_pago")


CUSTOMER_POSTING_ACCOUNTS = {
    "cuenta_cobrar_ventas": "Cuentas por cobrar de ventas",
    "cuenta_anticipo_clientes": "Anticipos de clientes",
}


def accounting_catalog_fields(table):
    if table in ("clientes", "grupos_clientes") and customer_posting_installed():
        return CUSTOMER_POSTING_ACCOUNTS
    if table=="causas_stock" and g.get("stock_accounting"):
        fields = {"cuenta_costo":"Cuenta contable de costo"}
        if g.get("stock_entry_accounting"):
            fields["cuenta_contrapartida_entrada"] = "Cuenta de contrapartida de entradas"
        return fields
    return PURCHASE_ACCOUNT_CATALOGS.get(table,{})



def purchase_account_choices(current=None):
    return account_option_rows("(a.activo AND a.imputable) OR a.id=%s",current)


def validate_purchase_account(account, label):
    if not account or not one("SELECT id FROM cuentas_contables WHERE id=%s AND activo AND imputable",account):
        raise ValueError(f"Configurá una cuenta activa e imputable para {label}.")
    return account


def purchase_account_labels():
    labels = {key:PURCHASE_ACCOUNT_LABELS[key] for key in PURCHASE_ACCOUNT_DEFAULTS}
    if sales_posting_installed():
        labels.update(SALE_POSTING_ACCOUNTS)
    if customer_posting_installed():
        labels.update(CUSTOMER_POSTING_ACCOUNTS)
    if g.get("supplier_credits"):
        labels["cuenta_saldo_proveedor"] = "Saldos a favor con proveedores"
    if g.get("supplier_return_requests"):
        labels.update(cuenta_control_devoluciones="Cuenta de control de devoluciones de compras",
                      cuenta_diferencia_devoluciones="Diferencias por devoluciones de compras")
    return labels


def purchase_account_defaults():
    return one(f"SELECT {','.join(purchase_account_labels())} FROM opciones WHERE empresa_id=%s",g.user["empresa"]) or {}


def purchase_cost_centers():
    return rows("""SELECT c.id,c.codigo || ' · ' || c.nombre AS nombre,c.activo AND c.imputable AS valido,
                   coalesce((SELECT array_agg(a.sucursal) FROM centros_costos_sucursales a
                             WHERE a.centro=c.id),ARRAY[]::bigint[]) AS sucursales
                   FROM centros_costos c ORDER BY c.codigo""")


def validate_purchase_cost_center(center, branch):
    if center and not one("""SELECT 1 FROM centros_costos c WHERE c.id=%s AND c.activo AND c.imputable
        AND (%s='empresa' OR EXISTS (SELECT 1 FROM centros_costos_sucursales a
            WHERE a.centro=c.id AND a.sucursal=%s))""",center,center_settings()["alcance_costos"],branch):
        raise ValueError("Seleccioná un centro de costo activo e imputable habilitado para la sucursal.")


@app.cli.command("actualizar-contabilidad-compras")
def update_purchase_accounting():
    with connection() as db:
        ready = db.execute("""SELECT to_regclass('public.asientos_contables') IS NOT NULL
            AND to_regclass('public.grupos_proveedores') IS NOT NULL
            AND to_regclass('public.cuentas_contables') IS NOT NULL AS lista""").fetchone()
        if not ready["lista"]:
            raise click.ClickException("Instalá los catálogos de grupos y Asientos Contables primero.")
        db.execute("SELECT pg_advisory_xact_lock(29132210)")
        db.execute(Path(__file__).with_name("migracion_contabilidad_compras.sql").read_text(encoding="utf-8"))
    click.echo("Contabilidad de Compras instalada.")


def purchase_posting_line(account, amount, comment, center=None, supplier=None, article=None, benefit=None):
    line = dict.fromkeys(JOURNAL_COLUMNS)
    line.update(cuenta=account,comentario=comment,centro_costo=center,proveedor=supplier,articulo=article,centro_beneficio=benefit)
    return line,amount


def purchase_journal_rates(doc, currency, issued):
    origin = doc["moneda"]
    if origin == currency["moneda_principal"]:
        rate = Decimal(1)
    else:
        if doc["moneda_local"] != currency["moneda_principal"] or not doc["tasa_aplicada"]:
            raise ValueError("La factura debe tener una cotización válida respecto de la moneda principal.")
        rate = doc["tasa_aplicada"]
        if doc["conversion"] == "Dividir":
            rate = rounded(Decimal(1)/rate,8)
    secondary = doc.get("tasa_secundaria")
    if secondary and (doc["moneda_local"], doc["moneda_secundaria"]) != (currency["moneda_principal"],currency["moneda_secundaria"]):
        raise ValueError("Las monedas contables de Empresa cambiaron. Revisá las tasas de la factura.")
    if not secondary:
        secondary = rate if origin == currency["moneda_secundaria"] else journal_exchange_rate(g.user["empresa"],currency,issued)
    if not secondary or min(rate,secondary)<=0 or max(rate,secondary)>=10**12:
        raise ValueError(f"Falta una cotización válida para la moneda secundaria del {issued:%d/%m/%Y}.")
    return rate,secondary


BANK_RECONCILIATION_CODE = re.compile(r"^CB-[0-9]{6}$")


def ensure_journal_not_reconciled(journal_id):
    if not g.get("bank_reconciliations"):
        return
    linked = one("""SELECT c.codigo FROM conciliacion_partidas p JOIN conciliaciones_bancarias c ON c.id=p.conciliacion
                    WHERE p.empresa_id=%s AND p.asiento=%s AND NOT c.anulado ORDER BY c.codigo LIMIT 1""",
                 g.user["empresa"], journal_id)
    if linked:
        raise ValueError(f"El asiento está incluido en la conciliación bancaria {linked['codigo']}. "
                         "Desaprobá o anulá la conciliación antes de continuar.")


def consolidate_journal_lines(lines):
    grouped = {}
    result = []
    amounts = JOURNAL_COLUMNS[-4:]
    for line in lines:
        if any(line.get(key) for key in JOURNAL_AUXILIARIES):
            result.append(line)
            continue
        key = (line["cuenta"], line.get("centro_costo"), line.get("centro_beneficio"),
               line.get("codigo_conciliacion"), bool(line["debe_principal"] or line["debe_secundaria"]))
        if key in grouped:
            for field in amounts:
                grouped[key][field] += line[field]
        else:
            grouped[key] = dict(line, comentario=None)
            result.append(grouped[key])
    return result


def convert_posting_entries(entries, rate, secondary, principal_places, secondary_places, base):
    lines = []
    for line,amount in entries:
        if not amount:
            continue
        primary = rounded(abs(amount)*rate,principal_places)
        other = abs(amount) if base==2 else rounded(abs(amount)*rate/secondary,secondary_places)
        if not (primary or other):
            raise ValueError("Una partida es demasiado pequeña para las dos monedas contables.")
        line.update(base=base,debe_principal=primary if amount>0 else Decimal(0),
                    haber_principal=primary if amount<0 else Decimal(0),
                    debe_secundaria=other if amount>0 else Decimal(0),
                    haber_secundaria=other if amount<0 else Decimal(0))
        lines.append(line)

    return lines


def apply_automatic_purchase_journal(code, item, action, issued, branch, origin=None, entries=None,
                                     currency=None, rate=None, secondary=None, description=None, local_entries=None, settlement_entries=None):
    company = g.user["empresa"]
    actor = g.user["usuario"]
    sql("SELECT public.validar_fecha_contable(%s,%s,%s)",company,code,issued)
    existing = one("""SELECT id,estado FROM asientos_contables WHERE transaccion_origen=%s
                       AND empresa_id=%s AND numero_origen=%s FOR UPDATE""", code,company,item)
    if action!="aprobar":
        if not existing:
            return
        ensure_journal_not_reconciled(existing["id"])
        if existing["estado"]!="aprobado":
            raise ValueError("El asiento de origen ya fue registrado definitivamente o cambió de estado.")
        state = "pendiente" if action=="desaprobar" else "anulado"
        col = "desaprobado" if action=="desaprobar" else "anulado"
        sql(f"""UPDATE asientos_contables SET estado=%s,{col}_en=now(),{col}_por=%s,version=version+1
                WHERE id=%s""",state,actor,existing["id"])
        return

    if existing and existing["estado"]!="pendiente":
        raise ValueError("Ya existe un asiento vigente para este documento.")
    if not entries or sum(amount for _,amount in entries):
        raise ValueError("El asiento automático debe cuadrar en la moneda del documento.")
    principal_places,secondary_places = currency["dec_principal"],currency["dec_secundaria"]
    base = 2 if origin == currency["moneda_secundaria"] else 1
    lines = convert_posting_entries(entries, rate, secondary, principal_places, secondary_places, base)
    for entry, amount, historical in settlement_entries or ():
        lines.extend(settlement_exchange_lines(entry, amount, historical, rate, secondary, currency, base))
    if local_entries:
        if sum(amount for _, amount in local_entries):
            raise ValueError("Las partidas de costo deben cuadrar en moneda principal.")
        lines.extend(convert_posting_entries(local_entries, Decimal(1), secondary,
                                             principal_places, secondary_places, 1))
    lines = consolidate_journal_lines(lines)

    # The source amounts already balance. Any residual in accounting currencies comes from rounding.
    totals = journal_totals(lines)
    adjustment_by_kind = {}
    settings = journal_rounding_settings()
    for suffix in ("principal","secundaria"):
        delta = totals[f"debe_{suffix}"] - totals[f"haber_{suffix}"]
        if not delta:
            continue
        side,kind = ("haber","cuenta_redondeo_ganancia") if delta>0 else ("debe","cuenta_redondeo_perdida")
        if kind not in adjustment_by_kind:
            account = settings.get(kind)
            if account not in {choice["id"] for choice in rounding_account_choices(kind)}:
                raise ValueError(f"Configurá {JOURNAL_ROUNDING_ACCOUNTS[kind][0]} en Opciones → Contabilidad.")
            adjustment = dict.fromkeys(JOURNAL_COLUMNS)
            adjustment.update(dict.fromkeys(JOURNAL_COLUMNS[-4:],Decimal(0)))
            adjustment.update(cuenta=account,base=base,comentario="Ajuste automático por redondeo")
            adjustment_by_kind[kind] = adjustment
        adjustment_by_kind[kind][f"{side}_{suffix}"] = abs(delta)
    lines.extend(adjustment_by_kind.values())
    lines.sort(key=lambda line: not (line["debe_principal"] or line["debe_secundaria"]))
    validate_journal_lines(lines,branch,approving=True)
    comment = (description or {"FC":"Factura de compra","NCC":"Nota de crédito de proveedor","ES":"Entrada de stock por compra","SS":"Salida por ajuste de stock"}[code]) + f" · {item}"
    values = (issued,branch,comment,currency["moneda_principal"],currency["moneda_secundaria"],origin,secondary,rate,actor)
    if existing:
        journal_id = existing["id"]
        sql("""UPDATE asientos_contables SET fecha=%s,sucursal=%s,comentario=%s,moneda_principal=%s,
                moneda_secundaria=%s,moneda_origen=%s,tasa_secundaria=%s,tasa_origen=%s,aprobado_por=%s,
                aprobado_en=now(),estado='aprobado',version=version+1 WHERE id=%s""",*values,journal_id)
        sql("DELETE FROM asiento_partidas WHERE asiento=%s",journal_id)
    else:
        journal_id = one("""INSERT INTO asientos_contables(fecha,sucursal,comentario,moneda_principal,moneda_secundaria,
                   moneda_origen,tasa_secundaria,tasa_origen,creado_por,transaccion_origen,numero_origen,numero,
                   estado,aprobado_en,aprobado_por)
                   VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'aprobado',now(),%s) RETURNING id""",
                   *values,code,item,next_journal_number(company),actor)["id"]
    columns = journal_storage_columns()
    fields = ",".join(columns)
    placeholders = ",".join(["%s"] * (len(columns)+2))
    with g.db.cursor() as cursor:
        cursor.executemany(f"INSERT INTO asiento_partidas(asiento,linea,{fields}) VALUES ({placeholders})",
            [(journal_id,n,*(line.get(key) for key in columns)) for n,line in enumerate(lines,1)])


def delete_pending_purchase_journal(code, item):
    sql("""DELETE FROM asientos_contables WHERE empresa_id=%s AND transaccion_origen=%s
            AND numero_origen=%s AND estado='pendiente'""",g.user["empresa"],code,item)


def post_purchase_invoice(doc, action):
    company = g.user["empresa"]
    item,issued,branch = doc["id"],doc["emision"],doc["sucursal"]
    if action!="aprobar":
        apply_automatic_purchase_journal("FC",item,action,issued,branch)
        return
    currency = required(journal_currencies(company,None),"Configurá las dos monedas contables en Empresa.")
    rate,secondary = purchase_journal_rates(doc,currency,issued)
    defaults = purchase_account_defaults()
    supplier = required(one("""SELECT p.cuenta_pagar,g.cuenta_pagar grupo FROM proveedores p
        LEFT JOIN grupos_proveedores g ON g.id=p.grupo WHERE p.id=%s""",doc["proveedor"]), "Seleccioná un proveedor.")
    payable = validate_purchase_account(supplier["cuenta_pagar"] or supplier["grupo"] or defaults.get("cuenta_pagar"),
                                         "la cuenta a pagar del proveedor")
    if g.get("supplier_credits"):
        sql("UPDATE documentos SET cuenta_pagar_aplicada=%s WHERE id=%s",payable,item)
    entries = []
    articles = rows("""SELECT l.*,a.cuenta_costo,a.cuenta_stock,a.cuenta_control_compras,
                 g.cuenta_costo costo_grupo,g.cuenta_stock stock_grupo,g.cuenta_control_compras control_grupo
                 FROM documento_articulos l JOIN articulos a ON a.id=l.articulo
                 LEFT JOIN grupos_articulos g ON g.id=a.grupo WHERE l.documento=%s ORDER BY l.id""",item)
    for line in articles:
        name = f"artículo {line['codigo']} · {line['descripcion']}"
        tax = line["importe_iva"]
        net = line["total"] - tax
        stock_account = None
        if net:
            if line["repone"]:
                stock_account = validate_purchase_account(line["cuenta_stock"] or line["stock_grupo"] or defaults.get("cuenta_stock"),f"stock del {name}")
                account = stock_account if doc["actualiza_stock"] else validate_purchase_account(
                    line["cuenta_control_compras"] or line["control_grupo"] or defaults.get("cuenta_control_compras"),f"control de compras del {name}")
            else:
                account = validate_purchase_account(line["cuenta_costo"] or line["costo_grupo"] or defaults.get("cuenta_costo"),f"costo del {name}")
            validate_purchase_cost_center(line["centro_costo_compra"],branch)
            entries.append(purchase_posting_line(account,net,line["descripcion"],line["centro_costo_compra"],
                article=line["articulo"] if doc["actualiza_stock"] and line["repone"] else None))
            sql("""UPDATE documento_articulos SET cuenta_compra_aplicada=%s,cuenta_stock_aplicada=%s,iva_recuperable_compra=true
                   WHERE id=%s""",account,stock_account,line["id"])
        if g.get("supplier_credits") and not tax:
            sql("UPDATE documento_articulos SET cuenta_iva_compra_aplicada=NULL WHERE id=%s",line["id"])
        if tax:
            key = {5:"cuenta_iva_compra_5",10:"cuenta_iva_compra_10"}.get(line["iva"])
            account = validate_purchase_account(defaults.get(key),f"IVA crédito fiscal {line['iva']} %")
            entries.append(purchase_posting_line(account,tax,f"IVA · {line['descripcion']}"))
            if g.get("supplier_credits"):
                sql("UPDATE documento_articulos SET cuenta_iva_compra_aplicada=%s WHERE id=%s",account,line["id"])
    entries.append(purchase_posting_line(payable,-doc["total"],"Factura de proveedor",supplier=doc["proveedor"]))
    payments = rows("""SELECT p.importe,t.descripcion,t.cuenta_forma_pago FROM documento_pagos p
                       LEFT JOIN tipos_pago t ON t.id=p.tipo_pago WHERE p.documento=%s AND p.movimiento='Pago'
                       ORDER BY p.id""",item)
    if sum(payment["importe"] for payment in payments)>doc["total"]:
        raise ValueError("Los pagos superan el total de la factura.")
    for payment in payments:
        account = validate_purchase_account(payment["cuenta_forma_pago"],f"la forma de pago {payment['descripcion'] or 'de la factura'}")
        entries.extend((purchase_posting_line(payable,payment["importe"],"Pago de factura",supplier=doc["proveedor"]),
                        purchase_posting_line(account,-payment["importe"],payment["descripcion"])))
    if g.get("supplier_credits") and doc.get("credito_proveedor_aplicado"):
        credit = required(supplier_credit(doc["credito_proveedor_aplicado"]), "La nota aplicada ya no está disponible.")
        amount = doc["importe_credito_proveedor"]
        if (credit["proveedor"],credit["moneda"]) != (doc["proveedor"],doc["moneda"]) or not 0 < amount <= min(
                credit["disponible"], max(0, doc["total"]-sum(payment["importe"] for payment in payments))):
            raise ValueError("Revisá el saldo disponible de la nota de crédito y el importe aplicado a la factura.")
        account = credit["cuenta_saldo_proveedor_aplicada"]
        entries.extend((purchase_posting_line(payable,amount,"Aplicación de crédito",supplier=doc["proveedor"]),
                        purchase_posting_line(account,-amount,"Crédito de nota de proveedor",supplier=doc["proveedor"])))
    apply_automatic_purchase_journal("FC",item,action,issued,branch,doc["moneda"],entries,currency,rate,secondary)


@app.cli.command("actualizar-nc-proveedor")
def update_supplier_credit_schema():
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.asientos_contables') IS NOT NULL AS instalada").fetchone()["instalada"]:
            raise click.ClickException("Instalá Asientos Contables y ejecutá actualizar-contabilidad-compras primero.")
        db.execute(Path(__file__).with_name("migracion_nc_proveedor.sql").read_text(encoding="utf-8"))
    click.echo("Contabilización de notas de crédito de proveedor instalada.")


def supplier_credit(item):
    return one("""SELECT n.*, greatest(0,n.total-n.aplicado_saldo_nc
        - coalesce((SELECT sum(p.importe) FROM documento_pagos p WHERE p.documento=n.id),0)
        - coalesce((SELECT sum(f.importe_credito_proveedor) FROM documentos f
            WHERE f.credito_proveedor_aplicado=n.id AND f.aprobado AND NOT f.anulado),0)) disponible
        FROM documentos n WHERE n.id=%s AND n.tipo='Compra' AND n.tipo_compra='Nota de crédito'
          AND n.aprobado AND NOT n.anulado AND n.cuenta_saldo_proveedor_aplicada IS NOT NULL""", item)


def commercial_discount_account(article):
    account = one("""SELECT a.controla_stock,a.cuenta_notas_credito,g.cuenta_notas_credito cuenta_grupo
        FROM articulos a LEFT JOIN grupos_articulos g ON g.id=a.grupo WHERE a.id=%s""",article)
    if not account or account["controla_stock"]:
        raise ValueError("Usá un artículo sin control de stock para el descuento comercial.")
    return validate_purchase_account(
        account["cuenta_notas_credito"] or account["cuenta_grupo"] or purchase_account_defaults().get("cuenta_notas_credito"),
        "notas de crédito por descuento comercial")


def post_supplier_credit(doc, invoice, action):
    item, issued, branch = doc["id"],doc["emision"],doc["sucursal"]
    if action != "aprobar":
        if one("SELECT 1 FROM documentos WHERE credito_proveedor_aplicado=%s AND aprobado AND NOT anulado LIMIT 1",item):
            raise ValueError("Revertí primero las facturas que aplicaron el crédito de esta nota.")
        apply_automatic_purchase_journal("NCC",item,action,issued,branch)
        return

    journal = required(one("""SELECT * FROM asientos_contables WHERE transaccion_origen='FC'
        AND numero_origen=%s AND estado IN ('aprobado','registrado')""",invoice["id"]),
        "La factura original debe tener un asiento contable vigente.")
    original_entries = rows("SELECT * FROM asiento_partidas WHERE asiento=%s ORDER BY linea",journal["id"])
    payable = invoice.get("cuenta_pagar_aplicada")
    if not payable:
        accounts = {entry["cuenta"] for entry in original_entries if entry["proveedor"]==doc["proveedor"]
                    and (entry["haber_principal"] or entry["haber_secundaria"])}
        if len(accounts)!=1:
            raise ValueError("No se pudo identificar con certeza la cuenta a pagar en el asiento original.")
        payable = accounts.pop()

    previous = one("""SELECT coalesce(sum(total),0) total FROM documentos
        WHERE origen=%s AND tipo='Compra' AND tipo_compra='Nota de crédito' AND aprobado AND NOT anulado""",invoice["id"])["total"]
    if not 0 < doc["total"] <= invoice["total"]-previous:
        raise ValueError("El total de las notas aprobadas no puede superar el importe de la factura original.")
    if doc["actualiza_stock"] and (not invoice["actualiza_stock"] or doc["deposito"] != invoice["deposito"]):
        raise ValueError("La devolución requiere que la factura original haya actualizado stock en el mismo depósito.")

    prior_lines = rows("""SELECT l.origen,coalesce(sum(l.cantidad) FILTER(WHERE (n.actualiza_stock OR to_jsonb(l)->>'cuenta_puente_devolucion' IS NOT NULL) AND l.repone),0) devuelto,
            sum(l.total) total,sum(l.importe_iva) iva FROM documento_articulos l JOIN documentos n ON n.id=l.documento
        WHERE n.origen=%s AND n.tipo='Compra' AND n.tipo_compra='Nota de crédito' AND n.aprobado AND NOT n.anulado
        GROUP BY l.origen""",invoice["id"])
    if any(line["origen"] is None for line in prior_lines):
        raise ValueError("Hay notas históricas aprobadas sin renglones referenciados. Revisá la factura antes de continuar.")
    used = {line["origen"]:line for line in prior_lines}
    original_lines = {line["id"]:line for line in rows("SELECT * FROM documento_articulos WHERE documento=%s",invoice["id"])}
    entries = []
    requested_return = g.get("supplier_return_requests") and doc.get("solicitud_nc_proveedor")
    if requested_return:
        req = required(one("SELECT proveedor,rechazo FROM solicitudes_nc_proveedor WHERE id=%s FOR UPDATE",requested_return),
                       "La solicitud de devolución no existe.")
        if req["rechazo"] or req["proveedor"] != doc["proveedor"] or doc["actualiza_stock"]:
            raise ValueError("La solicitud debe estar vigente, ser del mismo proveedor y generar la salida por separado.")
        sql("""UPDATE documento_articulos SET cuenta_puente_devolucion=NULL,inventario_devolucion=NULL,
            costo_total_devolucion=NULL,neto_devolucion=NULL,diferencia_devolucion=NULL WHERE documento=%s""",item)
    for line in rows("SELECT * FROM documento_articulos WHERE documento=%s ORDER BY id",item):
        base = original_lines.get(line["origen"])
        commercial = line["descuento_comercial_nc"]
        if not base or line["iva"] != base["iva"] or (
                not commercial and (line["articulo"],line["unidad"]) != (base["articulo"],base["unidad"])):
            raise ValueError("Cada renglón de la nota debe referenciar un renglón compatible de la factura.")
        balance = used.setdefault(base["id"], {"devuelto":0,"total":0,"iva":0})
        balance["total"] += line["total"]
        balance["iva"] += line["importe_iva"]
        if (doc["actualiza_stock"] or requested_return) and line["repone"] and not commercial:
            balance["devuelto"] += line["cantidad"]
            if not base["repone"] or balance["devuelto"] > base["cantidad"]:
                raise ValueError(f"La devolución de {line['descripcion']} supera la cantidad ingresada.")
        if balance["total"] > base["total"] or balance["iva"] > base["importe_iva"]:
            raise ValueError(f"El importe acreditado de {line['descripcion']} supera el renglón original.")

        if commercial:
            account = commercial_discount_account(line["articulo"])
        else:
            account = required(base["cuenta_compra_aplicada"], "Falta la cuenta aplicada en un renglón de la factura original.")
        tax = line["importe_iva"] if base["iva_recuperable_compra"] else Decimal(0)
        if requested_return and line["repone"] and not commercial:
            account = prepare_supplier_return_line(doc,invoice,line,base,tax)
        entries.append(purchase_posting_line(account,-(line["total"]-tax),line["descripcion"],base["centro_costo_compra"]))
        if tax:
            tax_account = base["cuenta_iva_compra_aplicada"]
            if not tax_account:
                candidates = {entry["cuenta"] for entry in original_entries
                              if entry["comentario"] == f"IVA · {base['descripcion']}"}
                if len(candidates)!=1:
                    raise ValueError("No se pudo identificar con certeza la cuenta de IVA del renglón original.")
                tax_account = candidates.pop()
            entries.append(purchase_posting_line(tax_account,-tax,f"IVA · {line['descripcion']}"))

    pending = one(f"SELECT {purchase_balance_expression()} AS saldo FROM documentos d WHERE id=%s",invoice["id"])["saldo"]
    applied = min(doc["total"],pending)
    if applied:
        entries.append(purchase_posting_line(payable,applied,"Reducción de cuenta a pagar",supplier=doc["proveedor"]))
    payments = rows("""SELECT p.importe,t.cuenta_forma_pago,t.descripcion FROM documento_pagos p
        JOIN tipos_pago t ON t.id=p.tipo_pago WHERE p.documento=%s ORDER BY p.id""",item)
    credit = doc["total"]-applied-sum(payment["importe"] for payment in payments)
    if credit < 0:
        raise ValueError("El reintegro supera el importe que queda a favor después de cancelar la deuda.")
    for payment in payments:
        account = validate_purchase_account(payment["cuenta_forma_pago"],f"el reintegro por {payment['descripcion']}")
        entries.append(purchase_posting_line(account,payment["importe"],"Reintegro del proveedor"))
    credit_account = None
    if credit:
        settings = one("SELECT cuenta_saldo_proveedor FROM opciones WHERE empresa_id=%s",g.user["empresa"]) or {}
        credit_account = validate_purchase_account(settings.get("cuenta_saldo_proveedor"),"saldos a favor con proveedores")
        entries.append(purchase_posting_line(credit_account,credit,"Saldo a favor con proveedor",supplier=doc["proveedor"]))
    sql("UPDATE documentos SET aplicado_saldo_nc=%s,cuenta_saldo_proveedor_aplicada=%s WHERE id=%s",
        applied,credit_account,item)
    currency = required(journal_currencies(g.user["empresa"],journal),"Configurá las monedas contables.")
    apply_automatic_purchase_journal("NCC",item,action,issued,branch,doc["moneda"],entries,currency,
                                     journal["tasa_origen"],journal["tasa_secundaria"])


@app.cli.command("actualizar-devoluciones-proveedor")
def update_supplier_returns():
    with connection() as db:
        if not db.execute("""SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='documentos'::regclass
            AND attname='cuenta_saldo_proveedor_aplicada' AND NOT attisdropped) AS lista""").fetchone()["lista"]:
            raise click.ClickException("Ejecutá actualizar-nc-proveedor primero.")
        db.execute(Path(__file__).with_name("migracion_solicitudes_nc.sql").read_text(encoding="utf-8"))
    click.echo("Solicitudes de NC y devoluciones a proveedores instaladas.")


@app.route("/compras/solicitudes-nc", methods=["GET","POST"])
def supplier_credit_requests():
    administrator()
    if not g.get("supplier_return_requests"):
        abort(404)
    if request.method=="POST":
        if field("accion")=="rechazar":
            item = request.form.get("solicitud",type=int)
            record = required(one("SELECT id FROM solicitudes_nc_proveedor WHERE id=%s AND rechazo IS NULL FOR UPDATE",item),
                              "La solicitud ya está rechazada o no existe.")
            if one("""SELECT 1 FROM documentos WHERE solicitud_nc_proveedor=%s AND NOT anulado LIMIT 1""",record["id"]):
                raise ValueError("Revertí los comprobantes vinculados antes de rechazar la solicitud.")
            sql("UPDATE solicitudes_nc_proveedor SET rechazo=%s,rechazado_por=%s,rechazado_en=now() WHERE id=%s",
                required(field("rechazo"),"Ingresá el motivo del rechazo."),g.user["id"],record["id"])
        else:
            supplier = required(one("SELECT id FROM proveedores WHERE id=%s AND activo",request.form.get("proveedor",type=int)),
                                "Seleccioná un proveedor activo.")
            sql("INSERT INTO solicitudes_nc_proveedor(proveedor,motivo,creado_por) VALUES(%s,%s,%s)",
                supplier["id"],required(field("motivo"),"Ingresá el detalle del reclamo."),g.user["id"])
        g.db.commit()
        return redirect(url_for("supplier_credit_requests"),code=303)
    records = rows("""SELECT r.*,p.nombre proveedor_nombre FROM solicitudes_nc_proveedor r
        JOIN proveedores p ON p.id=r.proveedor ORDER BY r.id DESC""")
    notes = rows("""SELECT n.id,n.numero,n.solicitud_nc_proveedor,n.aprobado,
        EXISTS (SELECT 1 FROM documento_articulos l WHERE l.documento=n.id AND l.cuenta_puente_devolucion IS NOT NULL) requiere_salida,
        EXISTS (SELECT 1 FROM documentos_stock s WHERE s.factura_compra=n.id AND s.tipo='Salida'
                AND s.aprobado AND NOT s.anulado) devuelto
        FROM documentos n WHERE n.solicitud_nc_proveedor IS NOT NULL AND NOT n.anulado ORDER BY n.id""")
    linked = {}
    for note in notes:
        credit = supplier_credit(note["id"]) if note["aprobado"] else None
        note["disponible"] = credit["disponible"] if credit else 0
        linked.setdefault(note["solicitud_nc_proveedor"],[]).append(note)
    for record in records:
        record["notas"] = linked.get(record["id"],[])
        approved = [note for note in record["notas"] if note["aprobado"]]
        record["estado"] = ("Rechazada" if record["rechazo"] else "Pendiente de NC" if not approved
            else "NC aprobada · Pendiente de devolución" if any(n["requiere_salida"] and not n["devuelto"] for n in approved)
            else "Pendiente de aplicar crédito" if any(n["disponible"] for n in approved)
            else "NC y movimientos resueltos")
    return render_template("supplier_credit_requests.html",records=records,suppliers=option_rows("proveedores"))


def prepare_supplier_return_line(doc, invoice, line, base, tax):
    quantity = line["cantidad"]
    if not base["cuenta_stock_aplicada"] or not base["cantidad"]:
        raise ValueError("Falta la cuenta de inventario aplicada en el ingreso original.")
    if not invoice["actualiza_stock"]:
        received = one("""SELECT coalesce(sum(l.cantidad),0) cantidad FROM documentos_stock r
            JOIN documentos_stock_detalle l ON l.documento=r.id
            JOIN asientos_contables a ON a.transaccion_origen='ES' AND a.numero_origen=r.id
                AND a.estado IN ('aprobado','registrado')
            WHERE r.factura_compra=%s AND r.tipo='Entrada' AND r.aprobado AND NOT r.anulado
                AND r.deposito=%s AND (l.articulo,l.unidad)=(%s,%s)""",
            invoice["id"],doc["deposito"],base["articulo"],base["unidad"])["cantidad"]
        billed = one("""SELECT sum(cantidad) AS cantidad FROM documento_articulos
            WHERE documento=%s AND repone AND (articulo,unidad)=(%s,%s)""",
            invoice["id"],base["articulo"],base["unidad"])["cantidad"]
        if received < billed:
            raise ValueError("El artículo necesita una recepción contabilizada por toda la cantidad facturada.")
    elif invoice["deposito"] != doc["deposito"]:
        raise ValueError("La devolución debe usar el depósito del ingreso original.")
    defaults = purchase_account_defaults()
    bridge = validate_purchase_account(defaults.get("cuenta_control_devoluciones"),"control de devoluciones de compras")
    places = one("SELECT decimales FROM monedas WHERE id=%s",doc["moneda"])["decimales"]
    original_net = base["total"] - (base["importe_iva"] if base["iva_recuperable_compra"] else 0)
    cost = rounded(original_net*quantity/base["cantidad"],places)
    net = line["total"]-tax
    difference = validate_purchase_account(defaults.get("cuenta_diferencia_devoluciones"),
        "diferencias por devoluciones de compras") if cost!=net else None
    if bridge == base["cuenta_stock_aplicada"] or difference in (bridge,base["cuenta_stock_aplicada"]):
        raise ValueError("Configurá cuentas distintas para inventario, control y diferencias de devolución.")
    sql("""UPDATE documento_articulos SET cuenta_puente_devolucion=%s,inventario_devolucion=%s,
        costo_total_devolucion=%s,neto_devolucion=%s,diferencia_devolucion=%s WHERE id=%s""",
        bridge,base["cuenta_stock_aplicada"],cost,net,difference,line["id"])
    return bridge


def post_supplier_return(doc, note, action):
    issued = doc["fecha"]
    if isinstance(issued,datetime):
        issued = issued.date()
    if action!="aprobar":
        apply_automatic_purchase_journal("SS",doc["id"],action,issued,doc["sucursal"])
        return
    journal = required(one("""SELECT * FROM asientos_contables WHERE transaccion_origen='NCC'
        AND numero_origen=%s AND estado IN ('aprobado','registrado')""",note["id"]), "Falta el asiento vigente de la nota de crédito.")
    currency = required(journal_currencies(g.user["empresa"],journal),"Configurá las monedas contables.")
    entries = []
    for line in rows("SELECT * FROM documento_articulos WHERE documento=%s AND cuenta_puente_devolucion IS NOT NULL ORDER BY id",note["id"]):
        label = line["descripcion"]
        net,cost = line["neto_devolucion"],line["costo_total_devolucion"]
        entries.extend((purchase_posting_line(line["cuenta_puente_devolucion"],net,label,line["centro_costo_compra"]),
                        purchase_posting_line(line["inventario_devolucion"],-cost,label,line["centro_costo_compra"],article=line["articulo"])))
        if cost!=net:
            entries.append(purchase_posting_line(line["diferencia_devolucion"],cost-net,label,line["centro_costo_compra"]))
    apply_automatic_purchase_journal("SS",doc["id"],action,issued,doc["sucursal"],note["moneda"],
        entries,currency,journal["tasa_origen"],journal["tasa_secundaria"],description="Devolución a proveedores")


def accounting_closing_types():
    types = ["AM"]
    if g.get("purchase_accounting"):
        types.extend(("FC","ES"))
    if g.get("supplier_credits"):
        types.append("NCC")
    if g.get("stock_accounting"):
        types.append("SS")
    return types


@app.cli.command("actualizar-contabilidad-stock")
def update_stock_accounting():
    with connection() as db:
        if not db.execute("""SELECT EXISTS (SELECT 1 FROM pg_attribute
            WHERE attrelid=to_regclass('public.opciones') AND attname='cuenta_iva_compra_10' AND NOT attisdropped) AS lista""").fetchone()["lista"]:
            raise click.ClickException("Ejecutá actualizar-contabilidad-compras primero.")
        db.execute(Path(__file__).with_name("migracion_contabilidad_stock.sql").read_text(encoding="utf-8"))
    click.echo("Contabilidad de entradas y salidas por ajuste instalada.")


def post_stock_adjustment(doc, action):
    kind = doc["tipo"]
    enabled = {"Entrada":g.get("stock_entry_accounting"),"Salida":g.get("stock_accounting")}
    if not enabled.get(kind) or any(
            doc.get(key) for key in ("factura_compra",)):
        return
    adjustment_type = f"{kind} por Ajustes"
    transaction_type = doc.get("tipo_transaccion")
    incoming = kind=="Entrada"
    purchase_receipt = incoming and (transaction_type=="Entrada por Compras"
        or (not transaction_type and doc.get("orden_compra")))
    sale = kind=="Salida" and transaction_type=="Salida por Ventas" and g.get("stock_sales_accounting")
    if not sale and (doc.get("factura_venta") or doc.get("orden_venta")):
        return
    if not (purchase_receipt or sale) and (transaction_type or adjustment_type)!=adjustment_type:
        return
    if not purchase_receipt and doc.get("orden_compra"):
        return
    code = STOCK_RECORD_CODES[kind]
    issued = doc["fecha"]
    if isinstance(issued,datetime):
        issued = issued.date()
    item,branch = doc["id"],doc["sucursal"]
    if action!="aprobar":
        apply_automatic_purchase_journal(code,item,action,issued,branch)
        return

    company = g.user["empresa"]
    currency = required(journal_currencies(company,None),"Configurá las dos monedas contables en Empresa.")
    if currency["principal"]!="PYG":
        raise ValueError("La valuación de los ajustes de stock requiere PYG como moneda principal.")
    secondary = journal_exchange_rate(company,currency,issued)
    if not secondary:
        raise ValueError(f"Falta la tasa de cambio contable del {issued:%d/%m/%Y}.")
    defaults = purchase_account_defaults()
    cause = required(one("SELECT * FROM causas_stock WHERE id=%s",doc["causa"]), "Seleccioná una causa de stock.")
    entry_account = validate_purchase_account(cause["cuenta_contrapartida_entrada"],
        "contrapartida de entradas de la causa de stock") if incoming else None
    details = rows("""SELECT l.articulo,a.codigo,a.nombre,a.cuenta_costo,a.cuenta_stock,
            ga.cuenta_costo AS costo_grupo,ga.cuenta_stock AS stock_grupo,l.cantidad,l.costo_sin_iva_pyg
        FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo
        LEFT JOIN grupos_articulos ga ON ga.id=a.grupo
        WHERE l.documento=%s ORDER BY l.articulo""",item)
    center = benefit = None
    if sale and doc.get("factura_venta") and sales_channels_installed():
        invoice = one("SELECT * FROM documentos WHERE id=%s", doc["factura_venta"])
        center, benefit = invoice["ceco_costo_ventas"], invoice.get("cebe_costo_ventas")
    entries = []
    for line in details:
        label = f"{line['codigo']} · {line['nombre']}"
        cost = line["costo_sin_iva_pyg"]
        if cost is None or cost <= 0:
            raise ValueError(f"Falta un costo positivo para {label}.")
        value = rounded(line["cantidad"]*cost,currency["dec_principal"])
        if value <= 0:
            raise ValueError(f"El importe valorizado de {label} es cero.")
        if incoming:
            counterpart = entry_account
        elif sale:
            counterpart = validate_purchase_account(cause["cuenta_costo"] or line["cuenta_costo"]
                or line["costo_grupo"] or defaults.get("cuenta_costo"),f"costo de venta de {label}")
        else:
            counterpart = validate_purchase_account(cause["cuenta_costo"],"pérdida por ajuste en la causa de stock")
        inventory = validate_purchase_account(line["cuenta_stock"] or line["stock_grupo"]
            or defaults.get("cuenta_stock"),f"inventario de {label}")
        if counterpart == inventory:
            raise ValueError(f"Las cuentas de contrapartida e inventario de {label} deben ser distintas.")
        if sale:
            sql("""UPDATE documentos_stock_detalle SET cuenta_costo_aplicada=%s,cuenta_inventario_aplicada=%s
                   WHERE documento=%s AND articulo=%s""",counterpart,inventory,item,line["articulo"])
        debit,credit = (inventory,counterpart) if incoming else (counterpart,inventory)
        entries.extend((purchase_posting_line(debit,value,label,center if sale else None,article=line["articulo"] if incoming else None,benefit=benefit),
                        purchase_posting_line(credit,-value,label,article=None if incoming else line["articulo"])))
    apply_automatic_purchase_journal(code,item,action,issued,branch,currency["moneda_principal"],
        entries,currency,Decimal(1),secondary,
        description="Entrada por compras sin factura" if purchase_receipt else "Costo de salida por venta" if sale else f"{kind} por ajuste de stock")


def post_linked_purchase_receipt(doc, action):
    company = g.user["empresa"]
    issued,branch,item = doc["fecha"],doc["sucursal"],doc["id"]
    if isinstance(issued,datetime):
        issued = issued.date()
    invoice = one("""SELECT * FROM asientos_contables WHERE transaccion_origen='FC'
                     AND empresa_id=%s AND numero_origen=%s AND estado='aprobado'""",company,doc["factura_compra"])
    if not invoice:
        return
    if action!="aprobar":
        apply_automatic_purchase_journal("ES",item,action,issued,branch)
        return
    currency = required(journal_currencies(company,invoice),"Configurá las monedas contables.")
    origin_places = one("SELECT decimales FROM monedas WHERE id=%s",invoice["moneda_origen"])["decimales"]
    pending = {(r["articulo"],r["unidad"]):r["cantidad"] for r in rows(
        "SELECT articulo,unidad,sum(cantidad) AS cantidad FROM documentos_stock_detalle WHERE documento=%s GROUP BY articulo,unidad",item)}
    entries = []
    for line in rows("""SELECT * FROM documento_articulos WHERE documento=%s AND repone ORDER BY id""",doc["factura_compra"]):
        key = (line["articulo"],line["unidad"])
        received = min(pending.get(key,0),line["cantidad"])
        if not received:
            continue
        pending[key] -= received
        # Respect the original posting for invoices approved under the former IVA setting.
        net = line["total"] - (line["importe_iva"] if line["iva_recuperable_compra"] else 0)
        value = rounded(net*received/line["cantidad"],origin_places)
        if value:
            label = line["descripcion"]
            entries.extend((purchase_posting_line(line["cuenta_stock_aplicada"],value,label,line["centro_costo_compra"],article=line["articulo"]),
                            purchase_posting_line(line["cuenta_compra_aplicada"],-value,label,line["centro_costo_compra"])))
    if any(pending.values()):
        raise ValueError("Hay cantidades de la entrada sin respaldo en la factura de compra.")
    if entries:
        apply_automatic_purchase_journal("ES",item,action,issued,branch,invoice["moneda_origen"],
            entries,currency,invoice["tasa_origen"],invoice["tasa_secundaria"])


def apply_company_parameters_schema(db):
    db.execute(Path(__file__).with_name("migracion_parametros_empresa.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-parametros-empresa")
def update_company_parameters():
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.opciones') IS NOT NULL AS activa").fetchone()["activa"]:
            raise click.ClickException("Ejecutá actualizar-opciones-articulos primero.")
        apply_company_parameters_schema(db)
    click.echo("Parámetros de Empresa y Opciones Generales actualizados.")


def apply_company_currency_schema(db):
    db.execute(Path(__file__).with_name("migracion_monedas_empresa.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-monedas-empresa")
def update_company_currencies():
    with connection() as db:
        if not db.execute("SELECT to_regclass('public.opciones') IS NOT NULL AS activa").fetchone()["activa"]:
            raise click.ClickException("Ejecutá actualizar-opciones-articulos primero.")
        apply_company_currency_schema(db)
    click.echo("Monedas por empresa instaladas.")


@app.cli.command("actualizar-opciones-articulos")
def update_article_options():
    """Instala las opciones y los grupos en una base multiempresa."""
    with connection() as db:
        if not db.execute("SELECT to_regprocedure('public.nawa_empresas_login()') IS NOT NULL AS activa").fetchone()["activa"]:
            raise click.ClickException("Esta actualización requiere el esquema multiempresa activo.")
        apply_article_options_schema(db)
    click.echo("Opciones de clasificación y grupos instalados.")


@app.cli.command("actualizar-clasificaciones")
def update_classification_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_classification_schema(db)
    click.echo("Catálogos de clasificación instalados.")


def apply_article_cost_schema(db):
    db.execute(Path(__file__).with_name("migracion_costos_articulos.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-costos")
def update_article_cost_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_article_cost_schema(db)
    click.echo("Costos de artículos instalados.")


def verify_transaction_registry(db):
    exists = db.execute("SELECT to_regclass('registros_transaccionales') AS registro").fetchone()
    if exists["registro"] is None:
        raise click.ClickException("El catálogo no está instalado. Ejecutá actualizar-transacciones.")

    actual = {row["codigo"]: row["nombre"] for row in
              db.execute("SELECT codigo,nombre FROM registros_transaccionales")}
    expected = set(TRANSACTION_REGISTRY)
    found = set(actual)
    differences = [f"Falta {code}: {TRANSACTION_REGISTRY[code]}" for code in sorted(expected - found)]
    differences.extend(f"Código adicional {code}: {actual[code]}" for code in sorted(found - expected))
    if differences:
        raise click.ClickException("Inconsistencias en el catálogo de transacciones:\n" + "\n".join(differences))


@app.cli.command("verificar-transacciones")
def check_transaction_registry():
    with connection() as db:
        verify_transaction_registry(db)
    click.echo("Los códigos del catálogo coinciden con el diccionario del programa.")


def apply_transaction_registry_schema(db):
    db.execute(Path(__file__).with_name("migracion_transacciones.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_origen_manual.sql").read_text(encoding="utf-8"))
    verify_transaction_registry(db)


@app.cli.command("actualizar-transacciones")
def update_transaction_registry_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_transaction_registry_schema(db)
    click.echo("Catálogo y origen de transacciones instalados.")


def apply_stock_transaction_types_schema(db):
    db.execute(Path(__file__).with_name("migracion_tipos_entrada_stock.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-tipos-entrada")
def update_stock_transaction_types_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_stock_transaction_types_schema(db)
    click.echo("Tipos de transacción para entradas y salidas de stock instalados.")


def apply_stock_causes_schema(db):
    db.execute(Path(__file__).with_name("migracion_causas_stock.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-causas-stock")
def update_stock_causes_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_stock_causes_schema(db)
    click.echo("Tipos de uso de causas de stock instalados.")


def apply_purchase_schema(db):
    db.execute(Path(__file__).with_name("migracion_diseno_compras.sql").read_text(encoding="utf-8"))


def apply_purchase_orders_schema(db):
    db.execute(Path(__file__).with_name("migracion_ordenes_compra.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_recepciones_compra.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-ordenes")
def update_purchase_orders_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_purchase_orders_schema(db)
    click.echo("Órdenes de compra instaladas.")


def apply_precision_schema(db):
    db.execute(Path(__file__).with_name("migracion_precision.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-precision")
def update_precision_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_precision_schema(db)
    click.echo("Precisión de monedas y unidades actualizada.")


def apply_company_logo_schema(db):
    db.execute(Path(__file__).with_name("migracion_logo_empresa.sql").read_text(encoding="utf-8"))


@app.cli.command("actualizar-logo")
def update_company_logo_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_company_logo_schema(db)
    click.echo("Esquema de logo actualizado.")


@app.cli.command("actualizar-compras")
def update_purchase_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_purchase_schema(db)
    click.echo("Esquema de compras actualizado.")


def precision_for(table, code, fallback):
    cache = g.setdefault("precisions", {})
    company = (g.user or {}).get("empresa") if g.get("user") else None
    key = (table, code, company)
    if key not in cache:
        if table == "unidades_medida" and company:
            result = one("SELECT decimales FROM unidades_medida WHERE codigo=%s AND empresa_id=%s",
                         code, company)
        else:
            result = one(f"SELECT decimales FROM {table} WHERE codigo=%s", code)
        cache[key] = result["decimales"] if result else fallback
    return cache[key]


@app.template_filter("decimal_places")
def format_decimal(value, places):
    if value is None:
        return "—"
    if isinstance(value, str):
        value = Decimal(value)
    return format(value, f",.{places}f").translate(str.maketrans(",.", ".,"))


@app.template_filter("amount")
def format_amount(value, currency=None):
    if value is None:
        return "—"
    places = precision_for("monedas", currency, 2) if currency else (0 if value == int(value) else 2)
    return format_decimal(value, places)


@app.template_filter("unit_places")
def unit_places(unit):
    return precision_for("unidades_medida", unit, 3)


@app.template_filter("quantity")
def format_quantity(value, unit=None):
    return format_decimal(value, precision_for("unidades_medida", unit, 3))


@app.cli.command("actualizar")
def update_schema():
    with connection() as db:
        require_legacy_schema(db)
        apply_schema(db)
    click.echo("Esquema actualizado.")


@app.cli.command("inicializar")
@click.option("--usuario", required=True)
@click.password_option()
def initialize(usuario, password):
    if len(password) < 12:
        raise click.ClickException("Usá una clave de al menos 12 caracteres.")
    with connection() as db:
        require_legacy_schema(db)
        apply_schema(db)
        db.execute("""INSERT INTO usuarios(nombre,usuario,clave_hash,rol)
                      VALUES (%s,%s,%s,'Administrador') ON CONFLICT (usuario) DO NOTHING""",
                   ("Administración", usuario.lower(), generate_password_hash(password)))
    click.echo("Esquema inicializado. Las cuentas existentes conservan su clave.")


@app.get("/")
@app.route("/login", methods=["GET", "POST"])
def login():
    # A visit to either entry URL always starts a new login.
    if request.method == "GET":
        get_flashed_messages()
    token = session.get("csrf")
    was_authenticated = bool(session.get("user"))
    session.clear()
    session["csrf"] = secrets.token_urlsafe(32) if was_authenticated or not token else token
    company_id = request.form.get("empresa", type=int)
    warning = {
        "formulario": "El formulario de ingreso cambió. Volvé a ingresar tus datos.",
        "sesion": "El POS no pudo recuperar la sesión del navegador. Verificá que las cookies estén permitidas.",
    }.get(request.args.get("motivo")) if request.method == "GET" else None
    if request.method == "POST":
        username = (field("usuario") or "").lower()
        user = None
        if g.multi_company and company_id:
            user = one("SELECT * FROM nawa_credencial(%s,%s)", company_id, username)
        elif not g.multi_company:
            user = one("SELECT id,clave_hash FROM usuarios WHERE usuario=%s AND activo", username)
        if user and check_password_hash(user["clave_hash"], field("clave") or ""):
            session.update(user=user["id"], login_version=2, csrf=secrets.token_urlsafe(32))
            if g.multi_company:
                session["empresa"] = company_id
            return redirect(url_for("home"))
        flash("Seleccioná una empresa." if g.multi_company and not company_id
              else "Empresa, usuario o contraseña incorrectos." if g.multi_company
              else "Usuario o contraseña incorrectos.")
    companies = rows("SELECT id,nombre FROM nawa_empresas_login() ORDER BY nombre,id") if g.multi_company else ()
    return render_template("login.html", companies=companies, selected_company=company_id,
                           login_csrf=session["csrf"], login_warning=warning)


GENERAL_CATALOGS = {
    "empresas": ("Empresas", "SELECT id,nombre,comercial,ruc,direccion,telefono,correo,moneda_local,activo "
                 "FROM public.nawa_general_empresas() ORDER BY nombre,id",
                 ("ID", "Razón social", "Nombre comercial", "RUC", "Dirección", "Teléfono",
                  "Correo", "Moneda Principal", "Activa")),
    "monedas": ("Monedas", "SELECT codigo,descripcion,decimales,local,activo FROM public.monedas ORDER BY codigo",
                ("Código", "Descripción", "Decimales", "Local", "Activa")),
    "unidades": ("Unidades de medida",
                 "SELECT DISTINCT ON (codigo) codigo,descripcion,decimales,activo "
                 "FROM public.unidades_medida ORDER BY codigo, empresa_id",
                 ("Código", "Descripción", "Decimales", "Activa")),
    "transacciones": ("Registros transaccionales",
                      "SELECT codigo,nombre FROM public.registros_transaccionales ORDER BY codigo",
                      ("Código", "Nombre")),
}


def authenticate_general():
    g.user = g.box = None
    dsn = os.environ.get("DATABASE_URL_ADMIN")
    if not dsn:
        abort(503, description="Configurá DATABASE_URL_ADMIN para habilitar la Administración general.")
    g.db = psycopg.connect(dsn, row_factory=dict_row, options="-c timezone=America/Asuncion")
    if request.method == "POST":
        token = session.get("general_csrf", "")
        if not token or not hmac.compare_digest(token.encode(), request.form.get("csrf", "").encode()):
            abort(400, description="Volvé a abrir el formulario de Administración general.")
    if request.endpoint != "general_login":
        account = session.get("general_user")
        if not account or not one("SELECT public.nawa_general_credencial(%s) IS NOT NULL AS activo", account)["activo"]:
            session.pop("general_user", None)
            return redirect(url_for("general_login"))


@app.route("/administracion-general", methods=["GET", "POST"])
def general_login():
    account = "admin_general"
    session.setdefault("general_csrf", secrets.token_urlsafe(32))
    if request.method == "POST":
        password_hash = one("SELECT public.nawa_general_credencial(%s) AS clave", account)["clave"]
        if password_hash and check_password_hash(password_hash, field("clave") or ""):
            session.update(general_user=account, general_csrf=secrets.token_urlsafe(32))
            return redirect(url_for("general_panel"))
        flash("Contraseña de Administración general incorrecta.")
    return render_template("general_login.html", account=account)


@app.get("/administracion-general/panel")
@app.get("/administracion-general/panel/<catalog>")
def general_panel(catalog="empresas"):
    entry = GENERAL_CATALOGS.get(catalog)
    if entry is None:
        abort(404)
    title, query, headings = entry
    return render_template("general_panel.html", catalogs=GENERAL_CATALOGS, current=catalog,
                           title=title, headings=headings, items=rows(query),
                           can_create=general_can_create(),
                           can_edit=catalog in GENERAL_EDIT_QUERIES and general_can_edit())


def general_can_create():
    return one(
        "SELECT to_regprocedure('public.nawa_general_alta_empresa(text,text,text,text,text,text,text)') "
        "IS NOT NULL AS instalada"
    )["instalada"]


@app.route("/administracion-general/panel/<catalog>/nuevo", methods=["GET", "POST"])
def general_create(catalog):
    if catalog not in GENERAL_CATALOGS:
        abort(404)
    if not general_can_create():
        abort(503, description="Ejecutá actualizar-administracion-general para habilitar las altas.")
    if request.method == "POST":
        try:
            save_general_record(catalog)
            g.db.commit()
        except psycopg.errors.UniqueViolation:
            g.db.rollback()
            flash("Ya existe un registro con ese código o RUC.")
        except (ValueError, psycopg.errors.RaiseException) as error:
            g.db.rollback()
            flash(error.diag.message_primary if isinstance(error, psycopg.Error) else str(error))
        else:
            flash("Registro creado correctamente.")
            return redirect(url_for("general_panel", catalog=catalog, refrescar_listado="general:" + catalog), code=303)
    missing_types = {}
    if catalog == "transacciones":
        existing = {row["codigo"] for row in rows("SELECT codigo FROM public.registros_transaccionales")}
        missing_types = {code: name for code, name in TRANSACTION_REGISTRY.items() if code not in existing}
    return render_template("general_create.html", catalog=catalog, title=GENERAL_CATALOGS[catalog][0],
                           missing_types=missing_types)


def save_general_record(catalog):
    actor = session["general_user"]
    if catalog == "empresas":
        name, ruc, address = (field(key) for key in ("nombre", "ruc", "direccion"))
        account = (field("administrador") or "").lower()
        admin = field("nombre_administrador")
        password = request.form.get("clave", "")
        if not all((name, ruc, address, account, admin)) or len(password) < 12:
            raise ValueError("Completá los datos y usá una contraseña de al menos 12 caracteres.")
        sql("SELECT public.nawa_general_alta_empresa(%s,%s,%s,%s,%s,%s,%s)",
            name, normalize_ruc(ruc)[0], address, account, admin, generate_password_hash(password), actor)
        return
    code = (field("codigo") or "").upper()
    if catalog == "transacciones":
        name = TRANSACTION_REGISTRY.get(code)
        if not name:
            raise ValueError("Seleccioná un tipo de transacción implementado en el POS.")
        sql("SELECT public.nawa_general_alta_transaccion(%s,%s)", code, name)
        return
    description = field("descripcion")
    decimals = request.form.get("decimales", type=int)
    if not code or not description or decimals not in range(3 if catalog == "monedas" else 4):
        raise ValueError("Ingresá el código, la descripción y una precisión válida.")
    if catalog == "monedas":
        conversion = field("para_convertir")
        if not re.fullmatch(r"[A-Z]{3}", code) or conversion not in {"Multiplicar", "Dividir"}:
            raise ValueError("Ingresá un código de moneda de tres letras y un método de conversión.")
        sql("SELECT public.nawa_general_alta_moneda(%s,%s,%s::smallint,%s,%s)",
            code, description, decimals, conversion, actor)
    else:
        sql("SELECT public.nawa_general_alta_unidad(%s,%s,%s::smallint,%s)",
            code, description, decimals, actor)


GENERAL_EDIT_QUERIES = {
    "monedas": "SELECT codigo,descripcion,decimales,para_convertir,activo FROM public.monedas WHERE codigo=%s",
    "unidades": "SELECT DISTINCT ON (codigo) codigo,descripcion,decimales,activo "
                "FROM public.unidades_medida WHERE codigo=%s ORDER BY codigo, empresa_id",
    "transacciones": "SELECT codigo,nombre AS descripcion FROM public.registros_transaccionales WHERE codigo=%s",
}


def general_can_edit():
    return one(
        "SELECT to_regprocedure('public.nawa_general_editar_transaccion(text,text)') "
        "IS NOT NULL AS instalada"
    )["instalada"]


@app.route("/administracion-general/panel/<catalog>/editar/<code>", methods=["GET", "POST"])
def general_edit(catalog, code):
    query = GENERAL_EDIT_QUERIES.get(catalog)
    if query is None:
        abort(404)
    if not general_can_edit():
        abort(503, description="Ejecutá actualizar-administracion-general para habilitar la edición.")
    record = one(query, code)
    if record is None:
        abort(404)
    if request.method == "POST":
        try:
            edit_general_record(catalog, code)
            g.db.commit()
        except ValueError as error:
            g.db.rollback()
            flash(str(error))
        else:
            flash("Registro actualizado correctamente.")
            return redirect(url_for("general_panel", catalog=catalog, refrescar_listado="general:" + catalog), code=303)
    return render_template("general_edit.html", catalog=catalog, title=GENERAL_CATALOGS[catalog][0],
                           record=record)


def edit_general_record(catalog, code):
    description = field("descripcion")
    if not description:
        raise ValueError("Ingresá una descripción.")
    if catalog == "transacciones":
        updated = one("SELECT public.nawa_general_editar_transaccion(%s,%s) AS editado", code, description)
    else:
        decimals = 0 if catalog == "monedas" and code == "PYG" else request.form.get("decimales", type=int)
        if decimals not in range(3 if catalog == "monedas" else 4):
            raise ValueError("Ingresá una precisión válida.")
        active = "activo" in request.form or (catalog, code) in {("monedas", "PYG"), ("unidades", "UN")}
        actor = session["general_user"]
        if catalog == "monedas":
            conversion = field("para_convertir")
            if conversion not in {"Multiplicar", "Dividir"}:
                raise ValueError("Seleccioná un método de conversión.")
            updated = one("SELECT public.nawa_general_editar_moneda(%s,%s,%s::smallint,%s,%s,%s) AS editado",
                          code, description, decimals, conversion, active, actor)
        else:
            updated = one("SELECT public.nawa_general_editar_unidad(%s,%s,%s::smallint,%s,%s) AS editado",
                          code, description, decimals, active, actor)
    if not updated["editado"]:
        abort(404)


@app.post("/administracion-general/salir")
def general_logout():
    session.pop("general_user", None)
    session.pop("general_csrf", None)
    return redirect(url_for("general_login"))


@app.get("/seleccionar-empresa")
def select_company():
    return redirect(url_for("login"))


BOX_COOKIE = "nawa_pos_navegador"


def box_signer():
    return URLSafeSerializer(app.secret_key, salt="nawa-pos-reserva-v1")


def browser_token():
    cookie = request.cookies.get(BOX_COOKIE, "")
    if re.fullmatch(r"[A-Za-z0-9_-]{43}",cookie):
        return cookie
    if not cookie or len(cookie)>240 or not app.secret_key:
        return None
    try:
        token = box_signer().loads(cookie)
    except BadSignature:
        return None
    return token if isinstance(token,str) and re.fullmatch(r"[A-Za-z0-9_-]{43}",token) else None


def persist_browser_token(response, token):
    response.set_cookie(BOX_COOKIE,token,max_age=31536000,httponly=True,
                        secure=app.config["SESSION_COOKIE_SECURE"],samesite="Lax")


@app.after_request
def refresh_browser_token(response):
    if request.endpoint != "static" and (getattr(g, "user", None) or request.endpoint in GENERAL_ENDPOINTS | {"login"}):
        response.cache_control.no_store = True
    if request.method == "GET" and getattr(g,"box",None) and response.status_code < 400:
        # A recognized browser retains the same opaque token independently of the session signing key.
        token = browser_token()
        if token:
            persist_browser_token(response,token)
    return response


def browser_reservation():
    token = browser_token()
    return hashlib.sha256(token.encode()).hexdigest() if token else None


def available_box(code, branch, lock=False, browser=None):
    if (not code and not browser) or branch is None:
        return None
    selector = "c.navegador_reserva=%s" if browser else "c.codigo=%s"
    return one("""SELECT c.id,c.codigo,c.nombre,c.navegador_reserva,t.nombre equipo,t.sucursal,s.empresa,
                         s.nombre sucursal_nombre,m.codigo moneda_local,m.decimales decimales_moneda_local
                  FROM cajas c JOIN computadoras t ON t.id=c.computadora
                  JOIN sucursales s ON s.id=t.sucursal JOIN empresas e ON e.id=s.empresa
                  JOIN monedas m ON m.id=e.moneda_local
                  WHERE t.sucursal=%s AND c.activo AND t.activo AND s.activo AND e.activo AND """
               + selector + (" FOR UPDATE OF c" if lock else ""), branch,browser or code)


def reserved_box(code, branch, browser, lock=False):
    box = available_box(code,branch,lock)
    if browser and box and box["navegador_reserva"] == browser:
        return box
    return None


def require_box(lock=False):
    if lock and g.box:
        return required(reserved_box(g.box["codigo"],g.user["sucursal"],browser_reservation(),True),
                        "La reserva de caja dejó de estar disponible.")
    return required(g.box, "Asigná una caja a este navegador antes de operar.")


@app.route("/puesto/caja",methods=["GET","POST"])
def configure_box():
    browser = browser_reservation()
    if request.method == "POST":
        administrator()
        token = required(browser_token(), "Volvé a abrir Asignar caja para identificar el navegador.")
        browser = hashlib.sha256(token.encode()).hexdigest()
        box = required(available_box(field("codigo"),g.user["sucursal"],True),
                       "Seleccioná una caja activa de tu sucursal.")
        takeover = field("accion") == "recuperar"
        other_browser = box["navegador_reserva"] and box["navegador_reserva"] != browser
        turn = one("SELECT id FROM sesiones WHERE caja=%s AND cierre IS NULL",box["id"])
        if takeover:
            if not other_browser or not turn or str(turn["id"]) != field("turno"):
                raise ValueError("La reserva o el turno cambió. Volvé a abrir Asignar caja.")
        elif other_browser:
            message = "Esta caja tiene un turno abierto en otro navegador. Usá Recuperar turno si ese navegador ya no está disponible." if turn else "Esta caja ya está asignada a otro navegador. Liberá primero su reserva."
            raise ValueError(message)
        elif turn and not box["navegador_reserva"]:
            raise ValueError("Cerrá el turno abierto antes de reservar esta caja.")
        previous = one("SELECT codigo FROM cajas WHERE navegador_reserva=%s AND id<>%s",browser,box["id"])
        if previous:
            raise ValueError(f"Este navegador ya tiene la caja {previous['codigo']}. Liberala antes de asignar otra.")
        if takeover or not box["navegador_reserva"]:
            sql("""UPDATE cajas SET navegador_reserva=%s,reservada_en=now(),reservada_por=%s
                   WHERE id=%s""",browser,g.user["usuario"],box["id"])
        g.db.commit()
        if takeover:
            flash(f"Turno {turn['id']} recuperado en este navegador. Podés revisar el arqueo y cerrar la caja.")
        response = make_response(redirect(url_for("my_box" if takeover else "configure_box")))
        persist_browser_token(response,token)
        return response
    boxes = rows("""SELECT c.codigo,c.nombre,c.reservada_en,c.reservada_por,t.nombre equipo,
                           (c.navegador_reserva IS NOT NULL) reservada,
                           coalesce(c.navegador_reserva=%s,false) propia,
                           (SELECT id FROM sesiones WHERE caja=c.id AND cierre IS NULL) turno_abierto,
                           c.activo AND t.activo AND s.activo AND e.activo disponible
                      FROM cajas c JOIN computadoras t ON t.id=c.computadora
                      JOIN sucursales s ON s.id=t.sucursal JOIN empresas e ON e.id=s.empresa
                      WHERE t.sucursal=%s ORDER BY c.codigo""",browser,g.user["sucursal"]) if is_admin() else []
    page = make_response(render_template("puesto.html",boxes=boxes))
    if is_admin() and not browser:
        persist_browser_token(page,secrets.token_urlsafe(32))
    return page


@app.post("/puesto/caja/liberar")
def release_box():
    administrator()
    box = required(one("""SELECT c.id,c.codigo FROM cajas c JOIN computadoras t ON t.id=c.computadora
                          WHERE c.codigo=%s AND t.sucursal=%s FOR UPDATE OF c""",
                       field("codigo"),g.user["sucursal"]), "La caja no pertenece a tu sucursal.")
    if one("SELECT id FROM sesiones WHERE caja=%s AND cierre IS NULL",box["id"]):
        raise ValueError("Cerrá el turno de la caja antes de liberar su reserva.")
    sql("UPDATE cajas SET navegador_reserva=NULL,reservada_en=NULL,reservada_por=NULL WHERE id=%s",box["id"])
    g.db.commit()
    flash(f"Reserva liberada para la caja {box['codigo']}.")
    return redirect(url_for("configure_box"))


@app.route("/cuenta/contrasena", methods=["GET", "POST"])
def change_password():
    if request.method == "GET":
        return render_template("password.html")
    current = field("actual") or ""
    new = field("nueva") or ""
    confirmation = field("confirmacion") or ""
    if len(new) < 12 or new != confirmation or new == current:
        return render_template("password.html", error="Ingresá una contraseña distinta de al menos 12 caracteres y repetila exactamente."), 400
    account = one("SELECT clave_hash FROM usuarios WHERE id=%s AND activo FOR UPDATE", g.user["id"])
    if not account or not check_password_hash(account["clave_hash"], current):
        return render_template("password.html", error="La contraseña actual es incorrecta."), 400
    sql("""UPDATE usuarios SET clave_hash=%s,version=version+1,editado_en=now(),editado_por=%s
           WHERE id=%s""", generate_password_hash(new), g.user["usuario"], g.user["id"])
    g.db.commit()
    session["csrf"] = secrets.token_urlsafe(32)
    flash("Contraseña actualizada.")
    return redirect(url_for("home"))


@app.post("/salir")
def logout():
    session.clear()
    return redirect(url_for("login"))


def current_turn():
    if not g.box:
        return None
    return one("""SELECT s.id,s.usuario,u.nombre cajero FROM sesiones s JOIN usuarios u ON u.id=s.usuario
                  WHERE s.caja=%s AND s.cierre IS NULL""",g.box["id"])


def can_operate_turn(turn):
    return bool(turn and (is_admin() or turn["usuario"] == g.user["id"]))


MENU_MODES = {"desplegable": "Desplegable", "modulos": "Menú Módulos", "ambos": "Ambos"}
MENU_STYLES = {"actual": "Colossus", "sap": "SAP"}


def menu_mode_installed():
    return one("SELECT to_regclass('public.preferencia_menu') IS NOT NULL AS listo")["listo"]


def menu_style_installed():
    return bool(one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='preferencia_menu' AND column_name='estilo'
    ) AS listo""")["listo"])


def menu_preference():
    if "menu_preference" not in g:
        setting = None
        if g.multi_company and menu_mode_installed():
            if menu_style_installed():
                setting = one("SELECT modo, estilo FROM public.preferencia_menu WHERE unico")
            else:
                setting = one("SELECT modo, 'actual'::text AS estilo FROM public.preferencia_menu WHERE unico")
        g.menu_preference = setting or {"modo": "ambos", "estilo": "actual"}
    return g.menu_preference


def menu_mode():
    if "menu_mode" not in g:
        g.menu_mode = menu_preference()["modo"]
    return g.menu_mode


def menu_style():
    if "menu_style" not in g:
        style = menu_preference().get("estilo") or "actual"
        g.menu_style = style if style in MENU_STYLES else "actual"
    return g.menu_style


def ensure_menu_preference_schema(db, admin_role=None):
    """Crea/actualiza preferencia_menu con modo + estilo."""
    db.execute("""CREATE TABLE IF NOT EXISTS public.preferencia_menu (
        unico boolean PRIMARY KEY CHECK (unico),
        modo text NOT NULL CHECK (modo IN ('desplegable','modulos','ambos')),
        estilo text NOT NULL DEFAULT 'actual' CHECK (estilo IN ('actual','sap')))""")
    db.execute("""ALTER TABLE public.preferencia_menu
        ADD COLUMN IF NOT EXISTS estilo text NOT NULL DEFAULT 'actual'""")
    db.execute("""UPDATE public.preferencia_menu SET estilo='actual' WHERE estilo IS NULL OR estilo NOT IN ('actual','sap')""")
    db.execute("""ALTER TABLE public.preferencia_menu DROP CONSTRAINT IF EXISTS preferencia_menu_estilo_check""")
    db.execute("""ALTER TABLE public.preferencia_menu
        ADD CONSTRAINT preferencia_menu_estilo_check CHECK (estilo IN ('actual','sap'))""")
    db.execute("INSERT INTO public.preferencia_menu(unico,modo,estilo) VALUES(true,'ambos','actual') ON CONFLICT DO NOTHING")
    db.execute("GRANT SELECT ON public.preferencia_menu TO nawa_operativo")
    if admin_role:
        db.execute(psycopg.sql.SQL("GRANT SELECT, INSERT, UPDATE ON public.preferencia_menu TO {}")
                   .format(psycopg.sql.Identifier(admin_role)))


@app.route("/administracion-general/menu", methods=["GET", "POST"])
def general_menu():
    installed = menu_mode_installed()
    styles_ready = menu_style_installed()
    if request.method == "POST" and installed:
        mode = request.form.get("modo")
        style = request.form.get("estilo") or "actual"
        if mode not in MENU_MODES:
            abort(400, description="Seleccioná un modo de menú válido.")
        if styles_ready:
            if style not in MENU_STYLES:
                abort(400, description="Seleccioná un estilo de menú válido.")
            sql("""INSERT INTO public.preferencia_menu(unico,modo,estilo) VALUES(true,%s,%s)
                ON CONFLICT(unico) DO UPDATE SET modo=excluded.modo, estilo=excluded.estilo""", mode, style)
        else:
            sql("""INSERT INTO public.preferencia_menu(unico,modo) VALUES(true,%s)
                ON CONFLICT(unico) DO UPDATE SET modo=excluded.modo""", mode)
        g.pop("menu_preference", None)
        g.pop("menu_mode", None)
        g.pop("menu_style", None)
        g.db.commit()
        return redirect(url_for("general_menu", guardado=1), code=303)
    current = one("SELECT modo, estilo FROM public.preferencia_menu WHERE unico") if installed and styles_ready else (
        one("SELECT modo, 'actual'::text AS estilo FROM public.preferencia_menu WHERE unico") if installed else None
    )
    return render_template(
        "general_menu.html",
        installed=installed,
        styles_ready=styles_ready,
        modes=MENU_MODES,
        styles=MENU_STYLES,
        current=current["modo"] if current else "ambos",
        current_style=current["estilo"] if current else "actual",
    )


@app.cli.command("actualizar-menu")
def update_menu():
    dsn = os.environ.get("DATABASE_URL_ADMIN")
    if not dsn:
        raise click.ClickException("Configurá DATABASE_URL_ADMIN.")
    with psycopg.connect(dsn) as admin:
        admin_role = admin.execute("SELECT current_user").fetchone()[0]
    with connection() as db:
        ensure_menu_preference_schema(db, admin_role)
        assert db.execute("""SELECT
            has_table_privilege('nawa_operativo','public.preferencia_menu','SELECT') AND
            has_table_privilege(%s,'public.preferencia_menu','UPDATE') AND
            EXISTS(SELECT 1 FROM information_schema.columns
                   WHERE table_schema='public' AND table_name='preferencia_menu' AND column_name='estilo') AND
            EXISTS(SELECT 1 FROM public.preferencia_menu
                   WHERE unico AND modo IN ('ambos','modulos','desplegable')
                     AND estilo IN ('actual','sap')) AS ok""",
            (admin_role,)).fetchone()["ok"]
    click.echo("Preferencia de menú (modo + estilo) instalada y verificada.")


@app.get("/inicio")
def home():
    if menu_mode() == "modulos" and "abrir_opciones" not in request.args:
        return redirect(url_for("module_menu"))
    return render_template("welcome.html")


@app.get("/modulos")
def module_menu():
    if menu_mode() == "desplegable":
        return redirect(url_for("dashboard"))
    return render_template("base.html", title="Módulos")


@app.get("/dashboard")
def dashboard():
    branch_id = g.user["sucursal"]
    branch = one("SELECT nombre FROM sucursales WHERE id=%s",branch_id) if branch_id else None
    stats = rows("""SELECT m.codigo moneda,count(*) ventas,sum(d.total) total
                    FROM documentos d JOIN monedas m ON d.moneda=m.id
                    WHERE d.tipo='Venta' AND d.fecha >= current_date
                      AND (d.sucursal=%s OR (%s AND %s::bigint IS NULL))
                    GROUP BY m.codigo ORDER BY m.codigo""",branch_id,is_admin(),branch_id)
    return render_template("home.html",stats=stats,branch=branch,turn=current_turn(),can_operate=can_operate_turn)


@app.get("/caja/mi-caja")
def my_box():
    return render_template("my_box.html",turn=current_turn(),can_operate=can_operate_turn)


@app.get("/caja/movimientos")
def box_movements():
    turn = current_turn()
    if can_operate_turn(turn):
        return redirect(url_for("shift",sid=turn["id"],editar=1,_anchor="movimientos-caja"))
    return redirect(url_for("my_box"))


def normalize_ruc(document):
    match = re.fullmatch(r"([0-9]+)(?:\s*-\s*([0-9]?))?", document)
    if not match:
        raise ValueError("Ingresá el RUC con números, con o sin guion y dígito verificador.")
    base, entered_digit = match.groups()
    total = sum(int(digit) * (position % 9 + 2)
                for position, digit in enumerate(reversed(base)))
    remainder = total % 11
    check_digit = str(11 - remainder if remainder > 1 else 0)
    return f"{base}-{check_digit}", bool(entered_digit and entered_digit != check_digit)


CENTER_OPTIONS = {"centros_costos": ("alcance_costos", "nivel_costos"),
                  "centros_beneficios": ("alcance_beneficios", "nivel_beneficios")}


def center_settings():
    current = one("""SELECT alcance_costos,nivel_costos,alcance_beneficios,nivel_beneficios
                     FROM opciones WHERE empresa_id=%s""", g.user["empresa"])
    return current or dict(alcance_costos="empresa", nivel_costos=1, alcance_beneficios="empresa", nivel_beneficios=1)


def center_levels(table):
    return f"""WITH RECURSIVE niveles AS (
        SELECT id,0 AS nivel FROM {table} WHERE padre IS NULL
        UNION ALL
        SELECT hijo.id,padre.nivel+1 FROM {table} hijo JOIN niveles padre ON padre.id=hijo.padre
    )"""


def validate_center_settings(table, scope, level):
    invalid = rows(center_levels(table) + f"""
        SELECT c.codigo FROM {table} c JOIN niveles n ON n.id=c.id
        WHERE n.nivel>%s OR (c.imputable AND n.nivel<>%s)
           OR (%s='sucursal' AND c.activo AND c.imputable AND NOT EXISTS (
                SELECT 1 FROM {table}_sucursales a JOIN sucursales s ON s.id=a.sucursal
                WHERE a.centro=c.id AND s.activo))
        ORDER BY c.codigo LIMIT 10""", level, level, scope)
    if invalid:
        codes = ", ".join(row["codigo"] for row in invalid)
        raise ValueError(f"{ACCOUNTING_CATALOGS[table]}: revisá el nivel imputable o las sucursales activas asignadas. Códigos: {codes}.")


def save_center_branches(table, item):
    selected = request.form.getlist("sucursales_centro")
    if any(not value.isdecimal() or len(value) > 18 for value in selected):
        raise ValueError("Seleccioná sucursales válidas de la empresa.")
    ids = {int(value) for value in selected}
    valid = {row["id"] for row in rows(
        f"""SELECT id FROM sucursales WHERE id=ANY(%s::bigint[]) AND
            (activo OR id IN (SELECT sucursal FROM {table}_sucursales WHERE centro=%s))""", list(ids), item)}
    if ids != valid:
        raise ValueError("Seleccioná sucursales válidas de la empresa.")
    sql(f"DELETE FROM {table}_sucursales WHERE centro=%s AND NOT sucursal=ANY(%s::bigint[])", item, list(ids))
    sql(f"""INSERT INTO {table}_sucursales(centro,sucursal)
            SELECT %s,unnest(%s::bigint[]) ON CONFLICT DO NOTHING""", item, list(ids))
    scope, level = CENTER_OPTIONS[table]
    settings = center_settings()
    validate_center_settings(table, settings[scope], settings[level])


AUDIT_FIELDS = {
    "version": "Versión", "creado_en": "Fecha de creación", "creado_por": "Usuario de creación",
    "editado_en": "Fecha de actualización", "editado_por": "Usuario de actualización",
    "inactivado_en": "Fecha de inactivación", "inactivado_por": "Usuario de inactivación",
}
COPY_CLEAR = {"codigo", "usuario", "clave", "documento", "ruc", "barras"}
BLOCKING_TABLES = {
    "documento_articulos": "detalle de documentos", "documentos": "documentos",
    "precios": "precios asignados", "stock": "existencias de stock",
    "movimientos_stock": "movimientos de stock", "conteo_articulos": "conteos",
    "descuentos": "descuentos", "sesiones": "turnos de caja",
}


def company_logo_upload(upload):
    try:
        with Image.open(upload.stream, formats=("PNG", "JPEG", "WEBP")) as image:
            if max(image.size) > 4096:
                raise ValueError("El logo admite hasta 4096 píxeles por lado.")
            logo = ImageOps.exif_transpose(image).convert("RGBA")
            logo.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            output = BytesIO()
            logo.save(output, format="PNG")
            return output.getvalue()
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as error:
        raise ValueError("Seleccioná una imagen PNG, JPEG o WebP válida.") from error


@app.get("/empresas/<int:item>/logo")
def company_logo(item):
    if not is_admin() and not one("SELECT 1 FROM sucursales WHERE id=%s AND empresa=%s", g.user["sucursal"], item):
        abort(404)
    record = one("SELECT logo_imagen FROM empresas WHERE id=%s AND logo_imagen IS NOT NULL", item)
    if not record:
        abort(404)
    response = make_response(record["logo_imagen"])
    response.headers.update({"Content-Type": "image/png", "Cache-Control": "private, no-store",
                             "X-Content-Type-Options": "nosniff"})
    return response


@app.get("/catalogo/<table>/vista", defaults={"item": None})
@app.get("/catalogo/<table>/vista/<int:item>")
def catalog_view(table, item):
    return edit(table, item, viewing=True)


@app.get("/catalogo/articulos/<int:item>/crear-precios")
def article_create_price(item):
    """Desde Artículos → Acciones: editar precio de la lista de Opciones/Ventas o crear uno nuevo."""
    administrator()
    required(one("SELECT id FROM articulos WHERE id=%s", item), "Artículo inexistente.")
    options = company_sale_options() or {}
    price_list = options.get("lista_precio")
    if price_list:
        existing = one("""SELECT id FROM precios
                          WHERE articulo=%s AND lista=%s
                          ORDER BY activo DESC, id LIMIT 1""", item, price_list)
        if existing:
            return redirect(url_for("edit", table="precios", item=existing["id"]))
        return redirect(url_for("edit", table="precios", articulo=item, lista=price_list))
    return redirect(url_for("edit", table="precios", articulo=item))


def lock_user_administration():
    sql("SELECT id FROM empresas WHERE id=%s FOR UPDATE", g.user["empresa"])
    if not one("SELECT nawa_admin_empresa() AS autorizado")["autorizado"]:
        abort(403)


@app.post("/catalogo/<table>/eliminar")
def catalog_delete(table):
    administrator()
    if table == "chequeras":
        raise ValueError("Usá Anular en la ficha de la chequera.")
    if table not in CAT or (table in ARTICLE_GROUP_CATALOGS and not g.article_options) or ((table in FINANCE_MASTERS or table in ACCOUNTING_CATALOGS or table in PLAN_CATALOGS) and not can_list(table)):
        abort(404)
    if g.multi_company and (not can_list(table) or table == "empresas"):
        abort(403)
    if g.multi_company and table == "usuarios":
        lock_user_administration()
    if table == "cheques_propios":
        flash("Para conservar la numeración, anulá el cheque propio desde su ficha.")
        return redirect(url_for("listing", section=table))
    identifiers = request.form.getlist("registro", type=int)
    if not identifiers or len(identifiers) > 100:
        flash("Seleccioná de 1 a 100 registros para eliminar.")
        return redirect(url_for("listing", section=table))
    if table == "monedas" and one("SELECT id FROM monedas WHERE codigo='PYG' AND id=ANY(%s)", identifiers):
        flash("La moneda base PYG debe conservarse.")
        return redirect(url_for("listing", section=table))
    if table == "unidades_medida" and one(
        "SELECT id FROM unidades_medida WHERE codigo='UN' AND id=ANY(%s)", identifiers
    ):
        flash("La unidad UN debe conservarse.")
        return redirect(url_for("listing", section=table))
    if table == "usuarios" and g.user["id"] in identifiers:
        flash("Tu cuenta actual debe conservar su acceso.")
        return redirect(url_for("listing", section=table))
    if table == "cheques_clientes":
        blocked = rows("""SELECT numero_cheque, estado FROM cheques_clientes
                          WHERE id = ANY(%s) AND estado <> 'Registrado'
                          ORDER BY numero_cheque FOR UPDATE""", identifiers)
        if blocked:
            g.db.rollback()
            listed = ", ".join(f"N.º {row['numero_cheque']} ({row['estado']})" for row in blocked[:8])
            flash("Solo se puede eliminar un cheque de cliente en estado Registrado. No se eliminó: " + listed + ".")
            return redirect(url_for("listing", section=table))
    try:
        removed = sql(f"DELETE FROM {table} WHERE id = ANY(%s)", identifiers).rowcount
        g.db.commit()
        flash(f"Registros eliminados: {removed}.")
    except psycopg.errors.ForeignKeyViolation as error:
        g.db.rollback()
        constraint = error.diag.constraint_name
        dependency = one("""SELECT conrelid::regclass::text tabla FROM pg_constraint
                            WHERE confrelid=to_regclass(%s) AND conname=%s""", table, constraint)
        linked = BLOCKING_TABLES.get(dependency["tabla"], dependency["tabla"].replace("_", " ")) if dependency else "otros registros"
        flash(f"No se eliminó ninguno de los seleccionados. Hay un registro vinculado a {linked}.")
    return redirect(url_for("listing", section=table))


def discount_editor(item, viewing):
    rule = {}
    details = []
    if item is not None:
        rule = one("SELECT * FROM descuentos WHERE id=%s" +
                   (" FOR UPDATE" if request.method == "POST" else ""), item)
        if not rule:
            abort(404)
        details = rows("""SELECT x.articulo,x.porcentaje,a.codigo,a.nombre,a.unidad
                          FROM descuento_articulos x JOIN articulos a ON a.id=x.articulo
                          WHERE x.descuento=%s ORDER BY a.codigo,a.id""", item)
    options = count_filter_options()
    if request.method == "POST":
        if item is not None and request.form.get("version", type=int) != rule["version"]:
            raise ValueError("El descuento cambió. Volvé a abrirlo antes de guardar.")
        kind = field("tipo")
        if kind not in ("Lista", "Filtro"):
            raise ValueError("Seleccioná un tipo de descuento.")
        start = date.fromisoformat(required(field("desde"), "Ingresá la fecha de inicio."))
        end = date.fromisoformat(required(field("hasta"), "Ingresá la fecha de fin."))
        if end < start:
            raise ValueError("La fecha de fin debe ser igual o posterior a la fecha de inicio.")
        percent = money(field("porcentaje"), 2)
        if percent > 100:
            raise ValueError("El descuento debe estar entre 0 y 100 por ciento.")
        classifications = []
        for key in COUNT_FILTERS:
            selected = request.form.get(key, type=int) if kind == "Filtro" else None
            choices = options["groups"] if key == "grupo" else options["choices"].get(key, [])
            if selected is not None and selected not in {entry["id"] for entry in choices}:
                raise ValueError("Seleccioná filtros válidos para el descuento.")
            classifications.append(selected)
        lines = {}
        if kind == "Lista":
            for article, amount in line_sets("articulo", "descuento_linea"):
                if not article:
                    if amount:
                        raise ValueError("Seleccioná el artículo de cada fila.")
                    continue
                article_id = int(article)
                value = money(amount, 2)
                if value > 100 or article_id in lines:
                    raise ValueError("Ingresá un porcentaje entre 0 y 100 y una fila por artículo.")
                lines[article_id] = value
            if not lines:
                raise ValueError("Agregá al menos un artículo a la lista.")
            if len(rows("SELECT id FROM articulos WHERE id=ANY(%s)", list(lines))) != len(lines):
                raise ValueError("Seleccioná artículos válidos.")
        values = (required(field("nombre"), "Ingresá el nombre."), kind, start, end, percent,
                  "activo" in request.form, *classifications)
        if item is None:
            item = one("""INSERT INTO descuentos(nombre,tipo,desde,hasta,porcentaje,activo,grupo,area,rubro,subrubro,creado_en,creado_por)
                          VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,now(),%s) RETURNING id""", *values, g.user["usuario"])["id"]
        else:
            sql("""UPDATE descuentos SET nombre=%s,tipo=%s,desde=%s,hasta=%s,porcentaje=%s,activo=%s,
                   grupo=%s,area=%s,rubro=%s,subrubro=%s,articulo=NULL,version=version+1,
                   editado_en=now(),editado_por=%s WHERE id=%s""", *values, g.user["usuario"], item)
            sql("DELETE FROM descuento_articulos WHERE descuento=%s", item)
        for article_id, value in lines.items():
            sql("INSERT INTO descuento_articulos(descuento,articulo,porcentaje) VALUES(%s,%s,%s)", item, article_id, value)
        g.db.commit()
        flash("Registro guardado.", "saved")
        return redirect(url_for("catalog_view", table="descuentos", item=item, refrescar_listado="descuentos"), code=303)
    return render_template("discount.html", item=item, rule=rule, details=details, viewing=viewing and item is not None,
                           today=date.today(), groups=options["groups"], choices=options["choices"])


@app.get("/finanzas/reportes/cheques-propios")
def own_cheques_report():
    security_guard("reportes","cheques_propios","ver","finanzas")
    if not g.get("finance_masters"):
        abort(404)
    book = request.args.get("chequera", type=int)
    if book is not None:
        required(one("SELECT id FROM chequeras WHERE id=%s", book), "Chequera inexistente.")
    filters = {key: request.args.get(key, "") for key in
               ("desde", "hasta", "banco", "cuenta", "moneda", "estado", "tipo")}
    title = "Listado de Cheques Propios"
    if book is not None:
        title += f" · Chequera {book}"
    if request.args.get("imprimir") != "1":
        choices = {
            "banco": ("Banco", [(r["id"], r["nombre"]) for r in option_rows("bancos")]),
            "cuenta": ("Número de cuenta", [(r["id"], r["numero_cuenta"]) for r in
                       rows("SELECT id,numero_cuenta FROM cuentas_bancarias ORDER BY numero_cuenta")]),
            "moneda": ("Moneda", [(r["id"], r["codigo"]) for r in company_currencies()]),
            "estado": ("Estado", [(status,status) for status in CHEQUE_STATES["cheques_propios"]]),
            "tipo": ("Tipo", [(kind,kind) for kind in ("Al día","Diferido")]),
        }
        return render_template("own_cheques_filters.html", title=title, filters=filters, choices=choices, book=book)

    conditions, params = [], []
    for key, column in (("banco","q.banco"),("cuenta","q.cuenta_bancaria"),("moneda","q.moneda"),
                        ("estado","q.estado"),("tipo","q.tipo_cheque")):
        if filters[key]:
            value = request.args.get(key, type=int) if key in ("banco","cuenta","moneda") else filters[key]
            if value is None:
                abort(400, description="Filtro inválido.")
            conditions.append(f"{column}=%s")
            params.append(value)
    dates = [date.fromisoformat(filters[key]) if filters[key] else None for key in ("desde","hasta")]
    if all(dates) and dates[0] > dates[1]:
        raise ValueError("Desde debe ser anterior o igual a Hasta.")
    for value, operator in zip(dates, (">=","<=")):
        if value is not None:
            conditions.append(f"q.fecha_emision {operator} %s")
            params.append(value)
    if book is not None:
        conditions.append("q.chequera=%s")
        params.append(book)
    where = " AND ".join(conditions) or "true"
    records = rows(f"""SELECT q.id,q.numero_cheque,b.nombre AS banco,c.numero_cuenta,
        m.codigo AS moneda,m.decimales,q.estado,q.tipo_cheque,q.fecha_emision,q.fecha_vencimiento,
        q.fecha_pago,q.fecha_acreditacion,q.monto
        FROM cheques_propios q JOIN bancos b ON b.id=q.banco
        JOIN cuentas_bancarias c ON c.id=q.cuenta_bancaria JOIN monedas m ON m.id=q.moneda
        WHERE {where} ORDER BY b.nombre,c.numero_cuenta,q.numero_cheque,q.id""", *params)
    company = one("SELECT nombre FROM empresas WHERE id=%s", g.user["empresa"])
    return render_template("own_cheques_print.html", title=title, filters=filters, records=records,
                           company=company["nombre"] if company else "")


@app.post("/finanzas/chequeras/<int:item>/estado")
def cheque_book_state(item):
    administrator()
    if not can_list("chequeras"):
        abort(404)
    book = required(one("""SELECT q.*,c.banco,c.moneda,c.activo AS cuenta_activa,b.activo AS banco_activo
        FROM chequeras q JOIN cuentas_bancarias c ON c.id=q.cuenta_bancaria
        JOIN bancos b ON b.id=c.banco WHERE q.id=%s FOR UPDATE OF q""",item), "Chequera inexistente.")
    action = field("accion")
    state = book["estado_generacion"]
    require_approved_to_annul(action, state == "aprobado")
    if action == "aprobar" and state == "pendiente":
        if not (book["cuenta_activa"] and book["banco_activo"] and book["tipo_cheque"]):
            raise ValueError("La chequera requiere una cuenta y un banco activos y un tipo de cheque.")
        sql("""INSERT INTO cheques_propios
            (empresa_id,chequera,numero_cheque,cuenta_bancaria,banco,moneda,tipo_cheque,estado,creado_por)
            SELECT %s,%s,n,%s,%s,%s,%s,'En Chequera',%s
            FROM generate_series(%s::bigint,%s::bigint) AS serie(n)
            WHERE NOT EXISTS (SELECT 1 FROM cheques_propios c WHERE c.chequera=%s AND c.numero_cheque=n)""",
            book["empresa_id"],item,book["cuenta_bancaria"],book["banco"],book["moneda"],book["tipo_cheque"],
            g.user["usuario"],book["numero_inicial"],book["numero_final"],item)
        target, last = "aprobado", book["numero_final"]
    elif action in ("desaprobar", "anular") and state == "aprobado":
        cheques = rows("""SELECT id,numero_cheque,estado FROM cheques_propios
            WHERE chequera=%s ORDER BY id FOR UPDATE""",item)
        for cheque in cheques:
            if cheque["estado"] != "En Chequera":
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} está en estado {cheque['estado']}.")
        if one("SELECT to_regclass('public.pagos_proveedores_cheques') IS NOT NULL AS listo")["listo"] and one(
            """SELECT 1 FROM pagos_proveedores_cheques p JOIN cheques_propios c ON c.id=p.cheque
               WHERE c.chequera=%s LIMIT 1""",item
        ):
            raise ValueError("Quitá los cheques vinculados a pagos antes de revertir la chequera.")
        if finance_cheques_installed() and one(
            """SELECT 1 FROM movimiento_financiero_pagos p JOIN cheques_propios c ON c.id=p.cheque_propio
               WHERE c.chequera=%s LIMIT 1""",item
        ):
            raise ValueError("Quitá los cheques vinculados a movimientos financieros antes de revertir la chequera.")
        sql("DELETE FROM cheques_propios WHERE chequera=%s",item)
        target, last = ("anulado" if action == "anular" else "pendiente"), None
    else:
        raise ValueError("El estado de la chequera no permite esta acción.")
    sql("UPDATE chequeras SET estado_generacion=%s,ultimo_cheque=%s WHERE id=%s",target,last,item)
    g.db.commit()
    return redirect(url_for("catalog_view",table="chequeras",item=item),code=303)


CHEQUE_PRINT_FIELDS = (
    ("monto", "Importe"),
    ("fecha_emision_dia", "Día de emisión"),
    ("fecha_emision_mes", "Mes de emisión"),
    ("fecha_emision_anio", "Año de emisión"),
    ("fecha_emision", "Fecha de emisión"),
    ("fecha_vencimiento_dia", "Día de pago"),
    ("fecha_vencimiento_mes", "Mes de pago"),
    ("fecha_vencimiento_anio", "Año de pago"),
    ("fecha_vencimiento", "Fecha de pago"),
    ("beneficiario", "Beneficiario"),
    ("monto_letras", "Importe en letras"),
    ("numero_cheque", "Número de cheque"),
    ("talon_numero", "Talón · Número"),
    ("talon_fecha", "Talón · Fecha"),
    ("talon_fecha_pago", "Talón · Fecha de pago"),
    ("talon_beneficiario", "Talón · Beneficiario"),
    ("talon_monto", "Talón · Importe"),
    ("talon_concepto", "Talón · Concepto"),
)
# Resolución BCP 3/2017: cuerpo 175 × 76 mm. El talón lo define cada banco.
CHEQUE_PRINT_STANDARD_SIZE = (Decimal("175"), Decimal("76"))
CHEQUE_PRINT_DEFAULT_STUB = Decimal("45")
# Coordenadas del cuerpo relativas al borde izquierdo del cheque (sin talón).
CHEQUE_PRINT_BODY_AL_DIA = (
    {"clave": "monto", "x": 128, "y": 8, "ancho": 40, "fuente": 12, "alineacion": "right"},
    {"clave": "fecha_emision_dia", "x": 100, "y": 28, "ancho": 10, "fuente": 11, "alineacion": "center"},
    {"clave": "fecha_emision_mes", "x": 114, "y": 28, "ancho": 10, "fuente": 11, "alineacion": "center"},
    {"clave": "fecha_emision_anio", "x": 128, "y": 28, "ancho": 16, "fuente": 11, "alineacion": "center"},
    {"clave": "beneficiario", "x": 45, "y": 38, "ancho": 120, "fuente": 11, "alineacion": "left"},
    {"clave": "monto_letras", "x": 45, "y": 48, "ancho": 120, "fuente": 10, "alineacion": "left"},
)
# Diferido (Sudameris/Continental): importe arriba a la derecha; FECHA DE EMISIÓN
# y FECHA DE PAGO en casillas DD-MM-AAAA; luego beneficiario e importe en letras.
CHEQUE_PRINT_BODY_DIFERIDO = (
    {"clave": "monto", "x": 132, "y": 7, "ancho": 38, "fuente": 12, "alineacion": "right"},
    {"clave": "fecha_emision_dia", "x": 78, "y": 28, "ancho": 8, "fuente": 10, "alineacion": "center"},
    {"clave": "fecha_emision_mes", "x": 88, "y": 28, "ancho": 8, "fuente": 10, "alineacion": "center"},
    {"clave": "fecha_emision_anio", "x": 98, "y": 28, "ancho": 14, "fuente": 10, "alineacion": "center"},
    {"clave": "fecha_vencimiento_dia", "x": 126, "y": 28, "ancho": 8, "fuente": 10, "alineacion": "center"},
    {"clave": "fecha_vencimiento_mes", "x": 136, "y": 28, "ancho": 8, "fuente": 10, "alineacion": "center"},
    {"clave": "fecha_vencimiento_anio", "x": 146, "y": 28, "ancho": 14, "fuente": 10, "alineacion": "center"},
    {"clave": "beneficiario", "x": 48, "y": 40, "ancho": 118, "fuente": 11, "alineacion": "left"},
    {"clave": "monto_letras", "x": 48, "y": 50, "ancho": 118, "fuente": 10, "alineacion": "left"},
)
CHEQUE_PRINT_STUB_AL_DIA = (
    {"clave": "talon_numero", "x": 3, "y": 5, "ancho": 38, "fuente": 9, "alineacion": "left"},
    {"clave": "talon_fecha", "x": 3, "y": 16, "ancho": 38, "fuente": 9, "alineacion": "left"},
    {"clave": "talon_beneficiario", "x": 3, "y": 28, "ancho": 38, "fuente": 8, "alineacion": "left"},
    {"clave": "talon_monto", "x": 3, "y": 48, "ancho": 38, "fuente": 9, "alineacion": "left"},
    {"clave": "talon_concepto", "x": 3, "y": 58, "ancho": 38, "fuente": 8, "alineacion": "left"},
)
CHEQUE_PRINT_STUB_DIFERIDO = (
    {"clave": "talon_numero", "x": 3, "y": 4, "ancho": 38, "fuente": 9, "alineacion": "left"},
    {"clave": "talon_fecha", "x": 3, "y": 14, "ancho": 38, "fuente": 8, "alineacion": "left"},
    {"clave": "talon_fecha_pago", "x": 3, "y": 24, "ancho": 38, "fuente": 8, "alineacion": "left"},
    {"clave": "talon_beneficiario", "x": 3, "y": 34, "ancho": 38, "fuente": 8, "alineacion": "left"},
    {"clave": "talon_monto", "x": 3, "y": 50, "ancho": 38, "fuente": 9, "alineacion": "left"},
    {"clave": "talon_concepto", "x": 3, "y": 60, "ancho": 38, "fuente": 8, "alineacion": "left"},
)
CHEQUE_PRINT_MODELS = {
    "Al día": (CHEQUE_PRINT_STUB_AL_DIA, CHEQUE_PRINT_BODY_AL_DIA),
    "Diferido": (CHEQUE_PRINT_STUB_DIFERIDO, CHEQUE_PRINT_BODY_DIFERIDO),
}


def cheque_print_templates_installed():
    return bool(g.get("cheque_print_templates"))


def cheque_print_model_fields(kind, stub_mm=None):
    stub_mm = Decimal(str(stub_mm if stub_mm is not None else CHEQUE_PRINT_DEFAULT_STUB))
    stub_fields, body_fields = CHEQUE_PRINT_MODELS.get(kind, CHEQUE_PRINT_MODELS["Al día"])
    fields = [dict(field) for field in stub_fields]
    for field in body_fields:
        item = dict(field)
        item["x"] = float(Decimal(str(item["x"])) + stub_mm)
        fields.append(item)
    return fields


def default_cheque_print_template(kind="Al día"):
    width, height = CHEQUE_PRINT_STANDARD_SIZE
    stub = CHEQUE_PRINT_DEFAULT_STUB
    return {
        "ancho_mm": width,
        "alto_mm": height,
        "talon_mm": stub,
        "campos": cheque_print_model_fields(kind, stub),
        "version": 1,
    }


def sanitize_cheque_print_fields(raw):
    known = {key for key, _label in CHEQUE_PRINT_FIELDS}
    if not isinstance(raw, list):
        raise ValueError("La plantilla de campos no es válida.")
    cleaned, seen = [], set()
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Cada campo de la plantilla debe ser un objeto.")
        key = str(item.get("clave") or "")
        if key not in known:
            raise ValueError(f"Campo de impresión no admitido: {key}.")
        if key in seen:
            raise ValueError(f"El campo {key} está duplicado en la plantilla.")
        seen.add(key)
        try:
            x = Decimal(str(item.get("x", 0)))
            y = Decimal(str(item.get("y", 0)))
            width = Decimal(str(item.get("ancho", 40)))
            size = int(item.get("fuente", 10))
        except (InvalidOperation, TypeError, ValueError) as error:
            raise ValueError("Las posiciones y tamaños de la plantilla deben ser numéricos.") from error
        align = str(item.get("alineacion") or "left")
        if align not in ("left", "center", "right"):
            raise ValueError("La alineación debe ser left, center o right.")
        if width <= 0 or width > 400 or size < 6 or size > 36:
            raise ValueError("Revisá el ancho y el tamaño de fuente de los campos.")
        if x < -20 or y < -20 or x > 400 or y > 300:
            raise ValueError("Las coordenadas de los campos están fuera de rango.")
        cleaned.append({"clave": key, "x": float(x), "y": float(y), "ancho": float(width),
                        "fuente": size, "alineacion": align})
    return cleaned


def load_cheque_print_template(book_id, kind="Al día"):
    row = one("""SELECT ancho_mm,alto_mm,talon_mm,campos,version FROM plantillas_impresion_cheques WHERE chequera=%s""", book_id)
    if not row:
        return default_cheque_print_template(kind)
    stub = row["talon_mm"] if row["talon_mm"] is not None else CHEQUE_PRINT_DEFAULT_STUB
    fields = row["campos"] if isinstance(row["campos"], list) else []
    return {
        "ancho_mm": row["ancho_mm"],
        "alto_mm": row["alto_mm"],
        "talon_mm": stub,
        "campos": sanitize_cheque_print_fields(fields) if fields else cheque_print_model_fields(kind, stub),
        "version": row["version"],
    }


def cheque_print_amount_text(amount, places):
    text = format_decimal(amount, places)
    return f"**{text}.-" if places == 0 else f"**{text}"


def cheque_print_values(cheque):
    places = one("SELECT decimales FROM monedas WHERE id=%s", cheque["moneda"])["decimales"]
    amount = cheque["monto"] if cheque["monto"] is not None else Decimal("0")
    beneficiary = (cheque.get("nombre_receptor") or cheque.get("nombre_proveedor") or "").strip().upper()
    issued = cheque.get("fecha_emision")
    due = cheque.get("fecha_vencimiento")
    date_text = lambda value: value.strftime("%d/%m/%Y") if value else ""
    amount_text = cheque_print_amount_text(amount, places)
    words = importe_en_letras(amount, cheque["moneda_codigo"], places).upper()
    if places == 0 and not words.endswith(".-"):
        words += ".-"
    concept = (cheque.get("comentario") or "").strip()
    return {
        "monto": amount_text,
        "fecha_emision_dia": f"{issued.day:02d}" if issued else "",
        "fecha_emision_mes": f"{issued.month:02d}" if issued else "",
        "fecha_emision_anio": f"{issued.year}" if issued else "",
        "fecha_emision": date_text(issued),
        "fecha_vencimiento_dia": f"{due.day:02d}" if due else "",
        "fecha_vencimiento_mes": f"{due.month:02d}" if due else "",
        "fecha_vencimiento_anio": f"{due.year}" if due else "",
        "fecha_vencimiento": date_text(due),
        "beneficiario": beneficiary,
        "monto_letras": words,
        "numero_cheque": str(cheque["numero_cheque"]),
        "talon_numero": str(cheque["numero_cheque"]),
        "talon_fecha": date_text(issued),
        "talon_fecha_pago": date_text(due),
        "talon_beneficiario": beneficiary,
        "talon_monto": amount_text,
        "talon_concepto": concept,
    }


@app.route("/finanzas/chequeras/<int:item>/plantilla-impresion", methods=["GET", "POST"])
def cheque_print_template(item):
    administrator()
    if not can_list("chequeras") or not cheque_print_templates_installed():
        abort(404)
    book = required(one("""SELECT q.id,q.nombre,q.tipo_cheque,q.estado_generacion,c.nombre AS cuenta,b.nombre AS banco,m.codigo AS moneda
        FROM chequeras q JOIN cuentas_bancarias c ON c.id=q.cuenta_bancaria
        JOIN bancos b ON b.id=c.banco JOIN monedas m ON m.id=c.moneda WHERE q.id=%s""", item),
                    "Chequera inexistente.")
    kind = book["tipo_cheque"] if book["tipo_cheque"] in CHEQUE_PRINT_MODELS else "Al día"
    template = load_cheque_print_template(item, kind)
    if request.method == "POST":
        expected = int(field("version") or 0)
        if expected != template["version"] and one("SELECT 1 FROM plantillas_impresion_cheques WHERE chequera=%s", item):
            raise ValueError("La plantilla cambió en otra sesión. Recargá e intentá de nuevo.")
        try:
            width = Decimal(field("ancho_mm"))
            height = Decimal(field("alto_mm"))
            stub = Decimal(field("talon_mm") or 0)
        except (InvalidOperation, TypeError):
            raise ValueError("Ingresá el ancho, el alto y el talón en milímetros.")
        if width <= 20 or height <= 20 or width > 400 or height > 300:
            raise ValueError("El tamaño del cheque debe estar entre 20 y 400 mm de ancho y 20 y 300 mm de alto.")
        if stub < 0 or stub > 120:
            raise ValueError("El ancho del talón debe estar entre 0 y 120 mm.")
        fields = sanitize_cheque_print_fields(json.loads(field("campos") or "[]"))
        if one("SELECT 1 FROM plantillas_impresion_cheques WHERE chequera=%s FOR UPDATE", item):
            sql("""UPDATE plantillas_impresion_cheques
                SET ancho_mm=%s,alto_mm=%s,talon_mm=%s,campos=%s,version=version+1,editado_en=now(),editado_por=%s
                WHERE chequera=%s""", width, height, stub, Jsonb(fields), g.user["usuario"], item)
        else:
            sql("""INSERT INTO plantillas_impresion_cheques
                (chequera,empresa_id,ancho_mm,alto_mm,talon_mm,campos,creado_por)
                VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                item, g.user["empresa"], width, height, stub, Jsonb(fields), g.user["usuario"])
        g.db.commit()
        flash("Plantilla de impresión guardada.", "ok")
        return redirect(url_for("cheque_print_template", item=item), code=303)
    today = date.today()
    due = today + timedelta(days=30)
    sample_amount = Decimal("1500000")
    sample_places = 0 if book["moneda"] == "PYG" else 2
    sample_amount_text = cheque_print_amount_text(sample_amount, sample_places)
    sample_words = importe_en_letras(sample_amount, book["moneda"], sample_places).upper()
    if sample_places == 0:
        sample_words += ".-"
    sample = {
        "monto": sample_amount_text,
        "fecha_emision_dia": f"{today.day:02d}",
        "fecha_emision_mes": f"{today.month:02d}",
        "fecha_emision_anio": f"{today.year}",
        "fecha_emision": today.strftime("%d/%m/%Y"),
        "fecha_vencimiento_dia": f"{due.day:02d}",
        "fecha_vencimiento_mes": f"{due.month:02d}",
        "fecha_vencimiento_anio": f"{due.year}",
        "fecha_vencimiento": due.strftime("%d/%m/%Y"),
        "beneficiario": "PROVEEDOR DE EJEMPLO S.A.",
        "monto_letras": sample_words,
        "numero_cheque": "123456",
        "talon_numero": "123456",
        "talon_fecha": today.strftime("%d/%m/%Y"),
        "talon_fecha_pago": due.strftime("%d/%m/%Y"),
        "talon_beneficiario": "PROVEEDOR DE EJEMPLO S.A.",
        "talon_monto": sample_amount_text,
        "talon_concepto": "Pago de ejemplo",
    }
    return render_template(
        "cheque_print_template.html",
        book=book,
        template=template,
        field_catalog=CHEQUE_PRINT_FIELDS,
        sample=sample,
        model_al_dia=cheque_print_model_fields("Al día", template["talon_mm"]),
        model_diferido=cheque_print_model_fields("Diferido", template["talon_mm"]),
        cheque_kind=kind,
        standard_size=CHEQUE_PRINT_STANDARD_SIZE,
        default_stub=CHEQUE_PRINT_DEFAULT_STUB,
        title=f"Plantilla de impresión · {book['nombre']}",
    )


@app.get("/finanzas/cheques-propios/<int:item>/imprimir")
def own_cheque_print(item):
    administrator()
    if not can_list("cheques_propios") or not cheque_print_templates_installed():
        abort(404)
    cheque = required(one("""SELECT c.*,m.codigo AS moneda_codigo,m.decimales,q.nombre AS chequera_nombre
        FROM cheques_propios c JOIN monedas m ON m.id=c.moneda
        JOIN chequeras q ON q.id=c.chequera WHERE c.id=%s""", item), "Cheque inexistente.")
    template = load_cheque_print_template(
        cheque["chequera"], cheque["tipo_cheque"] if cheque["tipo_cheque"] in CHEQUE_PRINT_MODELS else "Al día")
    values = cheque_print_values(cheque)
    return render_template(
        "own_cheque_form_print.html",
        cheque=cheque,
        template=template,
        values=values,
        field_labels=dict(CHEQUE_PRINT_FIELDS),
        title=f"Cheque N.º {cheque['numero_cheque']}",
    )


@app.route("/catalogo/<table>/editar", defaults={"item": None}, methods=["GET", "POST"])
@app.route("/catalogo/<table>/editar/<int:item>", methods=["GET", "POST"])
def edit(table, item, viewing=False):
    administrator()
    if table == "descuentos":
        return discount_editor(item, viewing)

    if table not in CAT or (table in ARTICLE_GROUP_CATALOGS and not g.article_options) or ((table in FINANCE_MASTERS or table in ACCOUNTING_CATALOGS or table in PLAN_CATALOGS) and not can_list(table)):
        abort(404)
    if g.multi_company and (not can_list(table) or (table == "empresas" and item is None and not viewing)):
        abort(403)
    if g.multi_company and table == "usuarios" and request.method == "POST":
        lock_user_administration()
    if request.method == "POST" and g.article_options and table in {"articulos", "clasificaciones"}:
        lock_article_options()
    if request.method == "POST" and (table in ACCOUNTING_CATALOGS or table in PLAN_CATALOGS):
        one("SELECT id FROM empresas WHERE id=%s FOR UPDATE", g.user["empresa"])
    if table == "clasificaciones" and request.method == "POST":
        sql("LOCK TABLE clasificaciones IN SHARE ROW EXCLUSIVE MODE")
    title, names, refs = catalog_spec(table)
    if table == "cuentas_contables" and one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='cuentas_contables' AND column_name='moneda') AS existe""")["existe"]:
        names += " moneda"
        refs = {**refs, "moneda": "monedas"}
    if table == "conceptos_financieros" and financial_accounting_installed():
        names += " cuenta_contable"
        refs = {**refs, "cuenta_contable": "cuentas_contables"}
    names = names.split()
    columns = [name for name in names if name != "clave"]
    audit_fields = AUDIT_FIELDS
    if table in PLAN_CATALOGS and table != "cuentas_contables":
        audit_fields = {key: label for key, label in AUDIT_FIELDS.items() if not key.startswith("inactivado")}
    record = dict(DEFAULTS) if item is None and not viewing else {}
    if table == "empresas":
        columns.append("logo_imagen IS NOT NULL AS tiene_logo")
    if item is not None:
        record = required(one(f"SELECT {','.join(columns + list(audit_fields))} FROM {table} WHERE id=%s"
                              + (" FOR UPDATE" if request.method == "POST" else ""), item), "Registro inexistente.")
    if table == "causas_stock" and item is None and not viewing:
        record.update(dict.fromkeys(STOCK_CAUSE_FLAGS.values(), True))
    if table == "chequeras":
        record["estado_generacion"] = one("SELECT estado_generacion FROM chequeras WHERE id=%s",item)["estado_generacion"] if item else "pendiente"
        if item and not viewing and record["estado_generacion"] != "pendiente":
            raise ValueError("Solo se pueden editar chequeras pendientes.")
        if viewing and request.args.get("cheques") == "1":
            record["cheques_generados"] = rows("""SELECT id,numero_cheque,estado FROM cheques_propios
                WHERE chequera=%s ORDER BY numero_cheque""",item)
    copied = request.args.get("copiar", type=int) if item is None and not viewing else None
    if copied is not None and request.method == "GET":
        origin = required(one(f"SELECT {','.join(columns)} FROM {table} WHERE id=%s", copied), "Registro inexistente.")
        record.update({key: value for key, value in origin.items() if key not in COPY_CLEAR})
        record.pop("exento", None)
        if table == "sucursales":
            record.pop("deposito_venta", None)
        if table == "clientes":
            record["exento"] = origin["tipo_documento"] == "Diplomático"
    if table == "precios" and item is None and not viewing and request.method == "GET" and copied is None:
        article_id = request.args.get("articulo", type=int)
        list_id = request.args.get("lista", type=int)
        if article_id and one("SELECT id FROM articulos WHERE id=%s", article_id):
            record["articulo"] = article_id
        if list_id and one("SELECT id FROM listas_precios WHERE id=%s", list_id):
            record["lista"] = list_id
    if table == "empresas" and item is None and not viewing and copied is None:
        pyg = one("SELECT id FROM monedas WHERE codigo='PYG'")["id"]
        record.update(moneda_venta=pyg,moneda_local=pyg,condicion_venta="Contado")
    if table in PLAN_CATALOGS and item is None:
        record.setdefault("version_modelo", 1)
        record.setdefault("orden", 0)
    if table == "rangos_seriales":
        if copied is not None:
            record.pop("numero_actual",None)
        choices = {**CHOICES,"tipo_documento":["Factura","Nota de crédito"]}
    else:
        choices = CHOICES
    if table == "cuentas_bancarias":
        choices = {**choices, "tipo_cuenta": ["Corriente", "Ahorro", "Otra"]}
    if table in CHEQUE_STATES or table == "chequeras":
        choices = {**choices, "tipo_cheque": ("Al día", "Diferido")}
    if table in CHEQUE_STATES:
        choices = {**choices, "estado": CHEQUE_STATES[table]}
        if item is None and not viewing:
            record["estado"] = CHEQUE_STATES[table][0]
            record.pop("numero_cheque", None)
    if copied is not None and table == "cuentas_bancarias":
        record.pop("numero_cuenta", None)
        record.pop("cuenta_contable", None)
    if copied is not None and table == "chequeras":
        record.pop("numero_inicial", None)
        record.pop("numero_final", None)
    if table == "clientes" and item is None and not viewing and copied is None:
        record["tipo_documento"] = "RUC"
    readonly = {"tipos_clasificacion":{"codigo"},"articulos":{"codigo"},"clientes":{"exento"},"rangos_seriales":{"numero_actual"}}.get(table,set())
    fixed_rate_company = None
    if table == "tasas_cambio":
        fixed_rate_company = g.user.get("empresa") if g.multi_company else record.get("empresa") if item else None
        if not fixed_rate_company and not g.multi_company:
            branch = one("SELECT empresa FROM sucursales WHERE id=%s", g.user.get("sucursal"))
            company = branch or one("SELECT min(id) AS empresa FROM empresas WHERE activo HAVING count(*)=1")
            fixed_rate_company = company["empresa"] if company else None
        if fixed_rate_company:
            if item is not None and record["empresa"] != fixed_rate_company:
                abort(403)
            record["empresa"] = fixed_rate_company
            readonly.add("empresa")
    if table == "cheques_propios":
        readonly = {"numero_cheque", "banco", "cuenta_bancaria", "tipo_cheque", "moneda"}
        if item is not None:
            readonly.add("chequera")
    if request.method == "POST":
        corrected_ruc = False
        data = {name: field(name) for name in names if name not in BOOL and name != "clave"}
        data.update({name: name in request.form for name in names if name in BOOL})
        for name in readonly:
            data.pop(name, None)
        if g.get("purchase_accounting"):
            for key,label in accounting_catalog_fields(table).items():
                if data.get(key) and data[key]!=str(record.get(key)):
                    validate_purchase_account(data[key],label)
        if table in PLAN_CATALOGS:
            validate_plan_catalog(table, data, record, item)
        if table in ACCOUNTING_CATALOGS:
            required(data["codigo"], "Ingresá el código.")
            required(data["nombre"], "Ingresá el nombre.")
            benefit = data.get("beneficio_predeterminado")
            if benefit and (not data["imputable"] or (
                benefit != str(record.get("beneficio_predeterminado")) and not one(
                    "SELECT 1 FROM centros_beneficios WHERE id=%s AND activo AND imputable FOR SHARE", benefit
                )
            )):
                raise ValueError("Para un centro de costo imputable, seleccioná un centro de beneficio activo e imputable.")
            if data["padre"] and not one(f"SELECT 1 FROM {table} WHERE id=%s AND NOT imputable AND id IS DISTINCT FROM %s::bigint",
                                         data["padre"], item):
                raise ValueError("Seleccioná un código padre no imputable.")
        if table == "clasificaciones":
            classification_type = required(data["tipo_clasificacion"], "Seleccioná un tipo de clasificación.")
            if not one("SELECT 1 FROM tipos_clasificacion WHERE id=%s AND (activo OR id=%s)",
                       classification_type, record.get("tipo_clasificacion")):
                raise ValueError("Seleccioná un tipo de clasificación activo.")
            if data["padre"] and not one(
                "SELECT 1 FROM clasificaciones WHERE id=%s AND id IS DISTINCT FROM %s::bigint",
                data["padre"], item
            ):
                raise ValueError("Seleccioná un código padre válido.")
        if g.company_currency_options:
            enabled = {str(currency_id) for currency_id in enabled_currency_ids()}
            for key, reference in refs.items():
                if reference == "monedas" and data.get(key) and data[key] != str(record.get(key)) and data[key] not in enabled:
                    raise ValueError("Seleccioná una moneda habilitada para la empresa.")
        if g.article_options:
            if table in {"articulos", "clientes", "proveedores"} and data.get("grupo") and not one(
                f"SELECT 1 FROM grupos_{table} WHERE id=%s AND (activo OR id=%s)", data["grupo"], record.get("grupo")
            ):
                raise ValueError("Seleccioná un grupo activo.")
            if table == "articulos":
                validate_article_classifications(data)
            if table == "clasificaciones" and item is not None:
                validate_catalog_classification_change(item, record, data)
        if table in ("monedas", "unidades_medida"):
            limit = 2 if table == "monedas" else 3
            default = 0 if data.get("codigo") in ("PYG", "UN") else limit
            value = data["decimales"]
            if value is None:
                data["decimales"] = record.get("decimales", default)
            elif value not in {str(n) for n in range(limit + 1)}:
                raise ValueError(f"Ingresá entre 0 y {limit} decimales.")
        if table == "unidades_medida":
            data["codigo"] = (data.get("codigo") or "").upper()
            if not data["codigo"]:
                raise ValueError("Ingresá el código de la unidad de medida.")
            if item is not None and record.get("codigo") == "UN" and (
                data["codigo"] != "UN" or not data.get("activo")
            ):
                raise ValueError("La unidad UN debe permanecer activa.")
        if table == "articulos":
            data["unidad"] = data["unidad"] or "UN"
            if not one("""SELECT 1 FROM unidades_medida
                          WHERE codigo=%s AND empresa_id=%s AND (activo OR codigo=%s)""",
                       data["unidad"], g.user["empresa"], record.get("unidad")):
                raise ValueError("Seleccioná una unidad de medida activa.")
        if table == "clientes" and (data["tipo_documento"] not in CHOICES["tipo_documento"] or not data["documento"]):
            raise ValueError("Seleccioná un tipo de documento e ingresá su número.")
        if table == "clientes" and data["tipo_documento"] == "RUC":
            data["documento"], corrected_ruc = normalize_ruc(data["documento"])
        if table in ("monedas","tipos_pago") and data.get("codigo"):
            data["codigo"] = data["codigo"].upper()
        if table in ("monedas","tipos_pago"):
            if table == "monedas" and record.get("codigo") == "PYG" and (
                data["codigo"] != "PYG" or not data["local"] or not data["activo"]
            ):
                raise ValueError("PYG debe conservarse como moneda local activa.")
            if table == "tipos_pago" and item is not None and (
                str(record["medio"]) != data["medio"] or str(record["moneda"]) != data["moneda"]
            ) and one("SELECT id FROM arqueos WHERE tipo_pago=%s UNION ALL SELECT id FROM documento_pagos WHERE tipo_pago=%s LIMIT 1",item,item):
                raise ValueError("El medio y la moneda de un tipo de pago utilizado se conservan. Creá un tipo nuevo.")
        if data.get("lista_precio") and str(record.get("lista_precio")) != data["lista_precio"] and not one(
            """SELECT l.id FROM listas_precios l JOIN monedas m ON m.id=l.moneda
               WHERE l.id=%s AND l.activo AND m.activo""",data["lista_precio"]
        ):
            raise ValueError("Seleccioná una lista de precios activa en una moneda activa.")
        if table == "precios":
            price_currency = required(one("""SELECT m.codigo,m.decimales FROM listas_precios l
                JOIN monedas m ON l.moneda=m.id WHERE l.id=%s FOR SHARE OF l""",data["lista"]),"Seleccioná una lista.")
            data["precio"] = money(data["precio"],price_currency["decimales"])
        if table == "listas_precios" and item is not None and str(record["moneda"]) != data["moneda"] and one(
            "SELECT id FROM precios WHERE lista=%s UNION ALL SELECT id FROM documentos WHERE lista=%s LIMIT 1",item,item
        ):
            raise ValueError("Creá otra lista para usar una moneda diferente.")
        if table == "empresas":
            legacy_url = data.pop("logo_url")
            upload = request.files.get("logo_imagen")
            if upload and upload.filename:
                data["logo_imagen"] = company_logo_upload(upload)
                data["logo_url"] = None
            elif "quitar_logo" in request.form:
                data.update(logo_imagen=None, logo_url=None)
            elif legacy_url:
                if not re.fullmatch(r"https://[^\s]+|/static/[A-Za-z0-9_./-]+", legacy_url):
                    raise ValueError("El logo debe ser una URL HTTPS o una ruta de imagen bajo /static/.")
                data["logo_url"] = legacy_url
        if table == "computadoras" and computer_print_model_installed():
            model = data.get("modelo_documento")
            if model not in MODEL_DOCUMENTO_LABELS:
                raise ValueError("Seleccioná el modelo de documento de la computadora.")
            data["papel"] = PAPER_WIDTH_BY_MODEL[model]
            mode = data.get("modo_impresion")
            if mode not in MODO_IMPRESION_LABELS:
                raise ValueError("Seleccioná si el puesto previsualiza o imprime al abrir.")
            if computer_show_receipt_installed():
                show = data.get("mostrar_comprobante")
                if show not in MOSTRAR_COMPROBANTE_LABELS:
                    raise ValueError("Seleccioná si el puesto muestra la pantalla del comprobante.")
            if computer_ticket_codepage_installed():
                codepage = data.get("pagina_codigo_ticket")
                if codepage not in PAGINA_CODIGO_TICKET:
                    raise ValueError("Seleccioná la página de códigos de la ticketera.")
        if table == "usuarios" and data.get("deposito_venta") and not one(
            "SELECT id FROM depositos WHERE id=%s AND sucursal=%s AND activo",data["deposito_venta"],data["sucursal"]
        ):
            raise ValueError("Seleccioná un depósito activo de la sucursal del usuario.")
        if table == "usuarios":
            if data["rol"] == "Cajero" and not data["sucursal"]:
                raise ValueError("Asigná una sucursal al cajero.")
            if item is not None and (str(record["sucursal"]) != data["sucursal"] or not data["activo"]) and one(
                "SELECT id FROM sesiones WHERE usuario=%s AND cierre IS NULL",item
            ):
                if record["sucursal"] is not None:
                    raise ValueError("Cerrá el turno abierto del usuario antes de cambiar su sucursal o inactivarlo.")
        if table == "empresas":
            if g.company_parameters:
                taxpayer = request.form.get("venta_tipo_contribuyente", type=int)
                if taxpayer not in (1, 2):
                    raise ValueError("Seleccioná el tipo de contribuyente del emisor.")
                data["venta_tipo_contribuyente"] = taxpayer
                activities = data["venta_actividad_economica"]
                if activities and activities.splitlines() != (record.get("venta_actividad_economica") or "").splitlines():
                    data["venta_actividad_economica"] = normalize_invoice_activities(activities)
                if data["moneda_secundaria"] and data["moneda_secundaria"] == data["moneda_local"]:
                    raise ValueError("Seleccioná una moneda secundaria distinta de la principal.")
            if not g.company_parameters:
                data["tipo_costeo"] = data.get("tipo_costeo") or record.get("tipo_costeo") or ARTICLE_COST_METHODS[0]
                if data["tipo_costeo"] not in ARTICLE_COST_METHODS:
                    raise ValueError("Seleccioná un método de costeo válido.")
                if not data["moneda_venta"]:
                    raise ValueError("Seleccioná la moneda de venta.")
            if not data["moneda_local"]:
                raise ValueError("Seleccioná la moneda principal.")
            if item is not None and str(record["moneda_local"]) != data["moneda_local"] and one(
                "SELECT id FROM tasas_cambio WHERE empresa=%s LIMIT 1",item
            ):
                raise ValueError("La empresa ya tiene tasas registradas con esa moneda local.")
        if table == "sucursales" and data.get("deposito_venta") and not one(
            "SELECT 1 FROM depositos WHERE id=%s AND sucursal=%s AND activo", data["deposito_venta"], item
        ):
            raise ValueError("Seleccioná un depósito activo de esta sucursal.")
        if table == "sucursales" and scale_barcode_type_installed():
            barcode_type = data.get("tipo_codigo_balanza")
            if barcode_type not in CHOICES["tipo_codigo_balanza"]:
                raise ValueError("Seleccioná el tipo de código de barras de balanza.")
        if table == "terminos_pago":
            if data["tipo"] == "Crédito":
                data["cantidad_cuotas"] = None
            if item is not None and one("SELECT id FROM termino_cuotas WHERE termino=%s AND (%s <> 'Cuotas' OR numero_cuota>%s) LIMIT 1",
                                        item,data["tipo"],data["cantidad_cuotas"]):
                raise ValueError("Ajustá o eliminá antes el detalle de cuotas incompatible.")
        if table == "tasas_cambio":
            if fixed_rate_company is not None:
                data["empresa"] = fixed_rate_company
            company = required(one("SELECT moneda_local FROM empresas WHERE id=%s FOR SHARE",data["empresa"]),"Seleccioná la empresa.")
            data["moneda_local"] = company["moneda_local"]
            if str(company["moneda_local"]) == data["moneda"]:
                raise ValueError("Elegí una moneda distinta a la moneda local de la empresa.")
            for column in ("tasa_compra","tasa_venta","tasa_caja"):
                data[column] = money(data[column],8)
                if not data[column]:
                    raise ValueError("Las tres tasas de cambio deben ser mayores que cero.")
        if table == "usuarios":
            data["usuario"] = (data["usuario"] or "").lower()
            if not data["usuario"]:
                raise ValueError("Ingresá el nombre de usuario.")
            if item == g.user["id"] and (not data["activo"] or data["rol"] != "Administrador"):
                raise ValueError("Tu cuenta debe conservar su acceso de administrador.")
            if field("clave") or item is None:
                if len(field("clave") or "") < 12:
                    raise ValueError("La contraseña debe tener al menos 12 caracteres.")
                data["clave_hash"] = generate_password_hash(field("clave"))
        if table in CHEQUE_STATES:
            validate_cheque(table, data, record, item)
        elif table in FINANCE_MASTERS:
            validate_finance_master(table, data, record, item)
        if table in FINANCE_MASTERS and item is None:
            data["empresa_id"] = g.user.get("empresa")
        if table == "unidades_medida" and item is None:
            data["empresa_id"] = g.user["empresa"]
        if item is None:
            item = one(f"INSERT INTO {table} ({','.join(data)},creado_en,creado_por) "
                       f"VALUES ({','.join(['%s']*len(data))},now(),%s) RETURNING id",
                       *data.values(), g.user["usuario"])["id"]
        else:
            active = next((key for key in ("activo","habilitado") if key in data), None)
            activation_sql = ""
            values = list(data.values()) + [g.user["usuario"]]
            if active and record[active] != data[active]:
                activation_sql = ",inactivado_en=now(),inactivado_por=%s" if not data[active] else ",inactivado_en=NULL,inactivado_por=NULL"
                if not data[active]:
                    values.append(g.user["usuario"])
            sql(f"UPDATE {table} SET {','.join(name+'=%s' for name in data)},"
                f"version=version+1,editado_en=now(),editado_por=%s{activation_sql} WHERE id=%s",
                *values, item)
        if table in ACCOUNTING_CATALOGS:
            save_center_branches(table, item)
        g.db.commit()
        if corrected_ruc:
            flash(f"Registro guardado. Se corrigió el dígito verificador: {data['documento']}.")
        else:
            flash("Registro guardado.", "saved")
        return redirect(url_for("catalog_view", table=table, item=item, refrescar_listado=table), code=303)
    center_branches = center_level = None
    if table in ACCOUNTING_CATALOGS:
        center_branches = rows(f"""SELECT s.id,s.nombre,s.activo,a.centro IS NOT NULL AS asignada
            FROM sucursales s LEFT JOIN {table}_sucursales a ON a.sucursal=s.id AND a.centro=%s
            WHERE a.centro IS NOT NULL OR (NOT %s AND s.activo)
            ORDER BY s.nombre,s.id""", item, viewing)
        if item is not None:
            center_level = one(center_levels(table) + " SELECT nivel FROM niveles WHERE id=%s", item)["nivel"]
    if table == "cuentas_contables" and item is not None:
        center_level = one(center_levels(table) + " SELECT nivel FROM niveles WHERE id=%s", item)["nivel"]
    logo_preview = None
    if table == "empresas":
        logo_preview = url_for("company_logo", item=item) if item and record.get("tiene_logo") else record.get("logo_url")
    return render_template("edit.html", logo_preview=logo_preview, title=title, table=table, item=item, names=names, record=record, bools=BOOL,
                           choices=choices, readonly=readonly, viewing=viewing, audit_fields=audit_fields,
                           plan_choices={key: PLAN_CHOICES[key] for key in names if key in PLAN_CHOICES} if table in PLAN_CATALOGS else {},
                           center_branches=center_branches, center_level=center_level,
                           purchase_account_fields=accounting_catalog_fields(table) if g.get("purchase_accounting") else {},
                           cancel_item=item, company_params=(MOVED_COMPANY_PARAMS if g.company_parameters else COMPANY_PARAMS) if table=="empresas" else (),
                           classification_groups=classification_groups(item, table)
                           if table == "clasificaciones" or table in ACCOUNTING_TREES else None,
                           units=rows("""SELECT codigo,descripcion FROM unidades_medida
                                         WHERE empresa_id=%s AND (activo OR codigo=%s) ORDER BY codigo""",
                                      g.user["empresa"], record.get("unidad")) if table=="articulos" else [],
                           price_decimals=one("SELECT m.decimales FROM listas_precios l JOIN monedas m ON m.id=l.moneda WHERE l.id=%s",record.get("lista")) if table=="precios" and record.get("lista") else None,
                           optional_refs=OPTIONAL_REFS | {"canal_venta","ceco_costo_ventas"} | {"cuenta_contable"} | ({"moneda"} if table == "cuentas_contables" else set()),
                           article_classification_choices=article_classification_choices() if g.article_options and table == "articulos" and not viewing else None,
                           refs={key: (rows("SELECT id,nombre FROM depositos WHERE sucursal=%s AND (activo OR id=%s) ORDER BY nombre", item, record.get(key))
                                  if table == "sucursales" and key == "deposito_venta" else
                                  rows(f"""SELECT id,codigo || ' · ' || nombre nombre FROM {table}
                                            WHERE %s OR (NOT imputable AND id IS DISTINCT FROM %s::bigint)
                                            ORDER BY codigo,id""", viewing, item)
                                  if table in ACCOUNTING_CATALOGS and key == "padre" else
                                  rows("""SELECT id,codigo || ' · ' || nombre nombre FROM centros_beneficios
                                          WHERE (activo AND imputable) OR id=%s ORDER BY codigo,id""", record.get(key))
                                  if key == "beneficio_predeterminado" else
                                  account_option_rows(
                                      "a.empresa_id=%s AND a.imputable AND (a.activo OR a.id=%s)",
                                      g.user.get("empresa"), record.get(key))
                                  if table == "cuentas_bancarias" and key == "cuenta_contable" else
                                  purchase_account_choices(record.get(key))
                                  if key in accounting_catalog_fields(table) else
                                  plan_reference_rows(val, key, record, item, viewing)
                                  if table in PLAN_CATALOGS else
                                  option_rows(val, record.get(key), not viewing and g.company_currency_options))
                                 for key,val in refs.items()
                                 if viewing or key not in ARTICLE_CLASSIFICATIONS})


def plan_reference_rows(table, key, record, item, viewing):
    label = "codigo || ' · ' || nombre"
    if table == "monedas":
        return rows("""SELECT id,codigo || ' · ' || descripcion AS nombre FROM monedas
                       WHERE activo OR id=%s ORDER BY codigo""", record.get(key))
    if table == "modelos_presentacion_contable":
        return rows(f"SELECT id,{label} || ' · v' || version_modelo::text AS nombre FROM {table} ORDER BY codigo,version_modelo")
    if table == "cuentas_contables":
        where = "a.id IS DISTINCT FROM %s::bigint AND NOT a.imputable" if key == "padre" else "a.activo AND a.imputable"
        values = (item, record.get(key)) if key == "padre" else (record.get(key),)
        return account_option_rows(f"({where}) OR a.id=%s", *values)
    return rows("""SELECT r.id,m.codigo || ' · v' || m.version_modelo::text || ' · ' ||
                          r.codigo || ' · ' || r.nombre AS nombre
                   FROM rubros_presentacion_contable r JOIN modelos_presentacion_contable m ON m.id=r.modelo
                   WHERE r.id IS DISTINCT FROM %s::bigint OR %s ORDER BY m.codigo,m.version_modelo,r.codigo""",
                item if key == "padre" else None, viewing)


def validate_plan_catalog(table, data, record, item):
    for key in ("codigo", "nombre"):
        if key in data:
            required(data[key], f"Ingresá el {key}.")
    for key in data.keys() & PLAN_CHOICES.keys():
        if data[key] not in PLAN_CHOICES[key]:
            raise ValueError("Seleccioná una clasificación válida.")
    if table == "cuentas_contables":
        if data.get("moneda") and not one(
            "SELECT 1 FROM monedas WHERE id=%s AND (activo OR id=%s)",
            data["moneda"], record.get("moneda"),
        ):
            raise ValueError("Seleccioná una moneda válida para la cuenta.")
        if data["padre"] and not one("""SELECT 1 FROM cuentas_contables
            WHERE id=%s AND clase=%s AND NOT imputable AND id IS DISTINCT FROM %s::bigint""",
                                   data["padre"], data["clase"], item):
            raise ValueError("Seleccioná una cuenta padre no imputable de la misma clase.")
        if item is not None and not data["imputable"] and one(
            "SELECT 1 FROM cuentas_rubros_presentacion WHERE cuenta=%s", item
        ):
            raise ValueError("Quitá las correspondencias de esta cuenta antes de desmarcar Imputable.")
        if item is not None and record["clase"] != data["clase"] and one(
            "SELECT 1 FROM cuentas_rubros_presentacion WHERE cuenta=%s", item
        ):
            raise ValueError("Quitá las correspondencias de esta cuenta antes de cambiar la clase.")
    elif table == "modelos_presentacion_contable":
        required(data["vigente_desde"], "Ingresá la fecha de inicio de vigencia.")
        if data["vigente_hasta"] and date.fromisoformat(data["vigente_hasta"]) < date.fromisoformat(data["vigente_desde"]):
            raise ValueError("La fecha final de vigencia debe ser igual o posterior a la inicial.")
        if item is not None and record["estado_financiero"] != data["estado_financiero"] and one(
            "SELECT 1 FROM cuentas_rubros_presentacion WHERE modelo=%s", item
        ):
            raise ValueError("Creá una nueva versión del modelo para cambiar el estado financiero de presentación.")
    elif table == "rubros_presentacion_contable":
        required(one("SELECT id FROM modelos_presentacion_contable WHERE id=%s", data["modelo"]), "Seleccioná un modelo.")
        if data["padre"] and not one("""SELECT 1 FROM rubros_presentacion_contable
            WHERE id=%s AND modelo=%s AND id IS DISTINCT FROM %s::bigint""", data["padre"], data["modelo"], item):
            raise ValueError("Seleccioná un rubro padre del mismo modelo.")
    else:
        valid = one("""SELECT 1 FROM rubros_presentacion_contable r
            JOIN modelos_presentacion_contable m ON m.id=r.modelo
            JOIN cuentas_contables c ON c.id=%s
            WHERE r.id=%s AND m.id=%s AND c.imputable
            AND (c.activo OR c.id=%s)
            AND ((m.estado_financiero='balance_general') = (c.clase IN ('activo','pasivo','patrimonio')))""",
                    data["cuenta"], data["rubro"], data["modelo"], record.get("cuenta"))
        required(valid, "Seleccioná una cuenta imputable compatible con el estado financiero y un rubro del modelo elegido.")


def validate_finance_master(table, data, record, item):
    required(data["nombre"], "Ingresá un nombre.")
    if table == "cuentas_bancarias":
        required(data["numero_cuenta"], "Ingresá el número de cuenta.")
        account = data.get("cuenta_contable")
        if account:
            company = g.user.get("empresa")
            required(one("""SELECT id FROM cuentas_contables
                WHERE empresa_id=%s AND id=%s AND imputable AND (activo OR id=%s) FOR SHARE""",
                company, account, record.get("cuenta_contable")),
                "Seleccioná una cuenta contable imputable de esta empresa.")
            if one("""SELECT 1 FROM cuentas_bancarias
                WHERE empresa_id=%s AND cuenta_contable=%s AND id IS DISTINCT FROM %s::bigint""",
                company, account, item):
                raise ValueError("Esta cuenta contable ya está asignada a otra cuenta bancaria.")

        if item is not None and g.get("bank_reconciliations") and (
                str(record.get("moneda")) != str(data["moneda"])
                or str(record.get("cuenta_contable") or "") != str(account or "")):
            if one("SELECT 1 FROM conciliaciones_bancarias WHERE cuenta_bancaria=%s AND NOT anulado LIMIT 1", item):
                raise ValueError("La cuenta tiene conciliaciones bancarias. Conservá su moneda y su cuenta contable.")
        if data["tipo_cuenta"] not in ("Corriente", "Ahorro", "Otra"):
            raise ValueError("Seleccioná el tipo de cuenta.")
        for key, related in (("banco", "bancos"), ("moneda", "monedas")):
            if not one(f"SELECT id FROM {related} WHERE id=%s AND (activo OR id=%s)",
                       data[key], record.get(key)):
                raise ValueError(f"Seleccioná un valor activo para {key}.")
        if item is not None and any(str(record[k]) != data[k] for k in ("banco", "moneda", "numero_cuenta")):
            if one("SELECT 1 FROM chequeras WHERE cuenta_bancaria=%s LIMIT 1", item):
                raise ValueError("La cuenta tiene chequeras vinculadas. Conservá su banco, moneda y número.")
    elif table == "conceptos_financieros":
        if data.get("cuenta_contable"):
            validate_purchase_account(data["cuenta_contable"], "el concepto financiero")
        data["codigo"] = required(data["codigo"], "Ingresá el código del concepto.").upper()
    elif table == "chequeras":
        account = required(one("""SELECT id FROM cuentas_bancarias
                                   WHERE id=%s AND (activo OR id=%s) FOR UPDATE""",
                               data["cuenta_bancaria"], record.get("cuenta_bancaria")),
                           "Seleccioná una cuenta bancaria activa.")
        first, last = (int(data[key] or 0) for key in ("numero_inicial", "numero_final"))
        if not 0 < first <= last <= 9223372036854775807:
            raise ValueError("Ingresá un rango válido de números de cheque.")
        if data["tipo_cheque"] not in ("Al día", "Diferido"):
            raise ValueError("Seleccioná el tipo de cheque.")
        if item is not None and one("SELECT ultimo_cheque FROM chequeras WHERE id=%s", item)["ultimo_cheque"] is not None:
            if (account["id"], first, last, data["tipo_cheque"]) != (
                record["cuenta_bancaria"], record["numero_inicial"], record["numero_final"], record["tipo_cheque"]
            ):
                raise ValueError("La chequera ya asignó números. Conservá su cuenta, tipo y rango.")
        if one("""SELECT 1 FROM chequeras WHERE cuenta_bancaria=%s AND id IS DISTINCT FROM %s
                  AND numero_inicial<=%s AND numero_final>=%s LIMIT 1""", account["id"], item, last, first):
            raise ValueError("El rango se superpone con otra chequera de esta cuenta.")
        data.update(numero_inicial=first, numero_final=last)


def validate_cheque(table, data, record, item):
    if data["estado"] not in CHEQUE_STATES[table]:
        raise ValueError("Seleccioná un estado válido.")
    own = table == "cheques_propios"
    if own and item is None:
        raise ValueError("Los cheques propios se generan al aprobar una chequera.")
    elif not own:
        required(data["numero_cheque"], "Ingresá el número de cheque.")
        required(data["cuenta_bancaria"], "Ingresá la cuenta bancaria que figura en el cheque.")
        if data["tipo_cheque"] not in ("Al día", "Diferido"):
            raise ValueError("Seleccioná el tipo de cheque.")
        if not one("SELECT id FROM bancos WHERE id=%s AND (activo OR id=%s)", data["banco"], record.get("banco")):
            raise ValueError("Seleccioná un banco activo.")
    currency = required(one("SELECT decimales FROM monedas WHERE id=%s", data.get("moneda", record.get("moneda"))),
                        "Seleccioná la moneda.")
    data["monto"] = money(data["monto"], currency["decimales"]) if data["monto"] is not None else None
    if table == "cheques_clientes" and data["estado"] != record.get("estado") and "Depositado" in (data["estado"], record.get("estado")):
        raise ValueError("El estado Depositado lo asigna un depósito bancario.")
    if table == "cheques_clientes" and record.get("estado") == "Depositado" and (
            data["monto"] != record.get("monto") or str(data.get("moneda")) != str(record.get("moneda"))):
        raise ValueError("El cheque está en un depósito bancario. Desaprobá el depósito antes de cambiar su monto o moneda.")
    if item is not None and g.get("bank_reconciliations") and record.get("estado") == "Acreditado" and one(
            """SELECT 1 FROM conciliacion_cheques k JOIN conciliaciones_bancarias c ON c.id=k.conciliacion
               WHERE k.tipo=%s AND k.cheque=%s AND NOT c.anulado LIMIT 1""", "propio" if own else "cliente", item):
        if (data["estado"], data["monto"], str(data.get("moneda", record.get("moneda")))) != (
                record["estado"], record.get("monto"), str(record.get("moneda"))):
            raise ValueError("El cheque fue acreditado por una conciliación bancaria. "
                             "Desaprobá la conciliación antes de cambiar su estado, monto o moneda.")
    for key in ("fecha_emision", "fecha_vencimiento", "fecha_acreditacion", "fecha_pago" if own else "fecha_deposito"):
        if data[key]:
            try:
                data[key] = date.fromisoformat(data[key])
            except ValueError as error:
                raise ValueError("Ingresá fechas válidas para el cheque.") from error
    if data["fecha_emision"] and data["fecha_vencimiento"] and data["fecha_vencimiento"] < data["fecha_emision"]:
        raise ValueError("El vencimiento no puede ser anterior a la emisión.")
    party = "proveedor" if own else "cliente"
    if data.get(party):
        catalog = "proveedores" if own else "clientes"
        linked = required(one(f"SELECT nombre FROM {catalog} WHERE id=%s", data[party]),
                          "Seleccioná un tercero válido.")
        if own:
            if not data["nombre_proveedor"]:
                data["nombre_proveedor"] = linked["nombre"]
        else:
            data["nombre_cliente"] = linked["nombre"]
    elif not own:
        data["nombre_cliente"] = None


def lock_article_options():
    sql("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", f"nawa-opciones-articulos:{g.user['empresa']}")


def current_article_options():
    return one("SELECT tipo_area,tipo_rubro,tipo_subrubro FROM opciones WHERE empresa_id=%s",
               g.user["empresa"]) or dict.fromkeys(ARTICLE_TYPE_OPTIONS)


def company_currencies():
    if not g.get("company_currency_options"):
        return rows("SELECT id,codigo,descripcion,decimales FROM monedas WHERE activo ORDER BY local DESC,codigo")
    return rows("""SELECT m.id,m.codigo,m.descripcion,m.decimales FROM monedas m
                   WHERE m.activo AND NOT EXISTS (
                       SELECT 1 FROM monedas_no_habilitadas n WHERE n.moneda=m.id
                   ) ORDER BY m.local DESC,m.codigo""")


def enabled_currency_ids():
    return [row["id"] for row in company_currencies()]


def save_company_currencies(required_currencies):
    active = {r["id"] for r in rows("SELECT id FROM monedas WHERE activo")}
    selected = set(request.form.getlist("monedas", type=int))
    if not selected <= active:
        raise ValueError("Seleccioná monedas activas.")
    if not (required_currencies & active) <= selected:
        raise ValueError("Conservá habilitadas las monedas principal, secundaria y predeterminada de ventas que estén configuradas.")
    sql("DELETE FROM monedas_no_habilitadas WHERE empresa_id=%s AND moneda=ANY(%s::bigint[])",
        g.user["empresa"], list(selected))
    sql("""INSERT INTO monedas_no_habilitadas(empresa_id,moneda)
           SELECT %s,id FROM monedas WHERE activo AND NOT (id=ANY(%s::bigint[]))
           ON CONFLICT DO NOTHING""", g.user["empresa"], list(selected))


SALE_INVOICE_MODES = {
    "autoimpresor": "Autoimpresor",
    "sifen": "Factura electrónica (SIFEN)",
    "preimpresa": "Factura preimpresa",
}


@app.cli.command("actualizar-modalidad-facturas")
def update_sale_invoice_mode():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_modalidad_facturas.sql").read_text(encoding="utf-8"))
    click.echo("Modalidad de factura de venta instalada.")


def occasional_sale_customer():
    if not one("SELECT to_regclass('public.opciones') IS NOT NULL AS instalada")["instalada"]:
        return None
    if not one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='opciones'
              AND column_name='venta_cliente_ocasional') AS instalada""")["instalada"]:
        return None
    record = one("SELECT venta_cliente_ocasional FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return record["venta_cliente_ocasional"] if record else None


def valid_occasional_customer(customer):
    if not customer or customer["tipo_documento"] != "RUC":
        return False
    document = (customer["documento"] or "").strip()
    return bool(re.fullmatch(r"[0-9]{1,8}\s*-\s*[0-9]", document) and not normalize_ruc(document)[1])


VALE_TIPOS = ("compras_propios", "compras_terceros", "descuentos")
VALE_TIPO_LABELS = {
    "compras_propios": "Compras propios",
    "compras_terceros": "Compras de terceros",
    "descuentos": "Descuentos",
}
VALE_ESTADOS = ("Registrado", "Emitido", "Canjeado", "Anulado")
VALE_BENEFICIARIO_DEFAULT = "Innominado (Confirma antes de usar)"
VALE_VALIDEZ_DIAS = 30


def ensure_vales_schema(db):
    db.execute(Path(__file__).with_name("migracion_vales_compras.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_vales_canje.sql").read_text(encoding="utf-8"))
    db.execute(Path(__file__).with_name("migracion_vales_transaccional.sql").read_text(encoding="utf-8"))


def vales_base_schema_installed():
    """Tabla vales + canje (suficiente para mostrar el menú). Solo lectura; no DDL."""
    if "vales_base_schema_installed" not in g:
        g.vales_base_schema_installed = bool(one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.tables
            WHERE table_schema='public' AND table_name='vales')
            AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='vales'
              AND column_name='canje_documento') AS instalada""")["instalada"])
    return g.vales_base_schema_installed


def vales_schema_installed():
    """True cuando vales base + flags transaccionales (aprobado/anulado) están instalados."""
    if "vales_schema_installed" not in g:
        g.vales_schema_installed = bool(
            vales_base_schema_installed()
            and one("""SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='vales'
                  AND column_name='aprobado') AS instalada""")["instalada"]
        )
    return g.vales_schema_installed


def require_vales_schema():
    if not vales_schema_installed():
        raise ValueError(
            "Vales de compras no están instalados o falta la actualización transaccional. Ejecutá: "
            "python -m flask --app app actualizar-vales-compras"
        )


def vale_options_installed():
    """Columnas de vales en opciones (no depende de multiempresa / article_options)."""
    if "vale_options_installed" not in g:
        g.vale_options_installed = bool(one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='opciones'
              AND column_name='venta_grupo_vales_compras') AS instalada""")["instalada"])
    return g.vale_options_installed


def vale_option_form_context():
    """Contexto de selects de grupos de vales para Opciones Generales (sin pasar tuplas a rows)."""
    options = sale_options_for_vales()
    installed = vale_options_installed()
    article_groups = []
    issuer_groups = []
    if installed:
        article_groups = rows(
            "SELECT id,codigo || ' · ' || descripcion AS nombre FROM grupos_articulos "
            "WHERE activo OR id=%s ORDER BY codigo,id",
            options["grupo_vales"],
        )
        issuer_groups = rows(
            "SELECT id,codigo || ' · ' || descripcion AS nombre FROM grupos_clientes "
            "WHERE activo OR id=%s ORDER BY codigo,id",
            options["grupo_emisores"],
        )
    return {
        "vale_options_installed": installed,
        "vale_options": options,
        "article_group_choices": article_groups,
        "issuer_group_choices": issuer_groups,
    }


def sale_options_for_vales(db=None):
    """Grupo de artículos de vales y de emisores desde Opciones → Ventas."""
    if not vale_options_installed():
        return {"grupo_vales": None, "grupo_emisores": None}
    query = (
        "SELECT venta_grupo_vales_compras AS grupo_vales, "
        "venta_grupo_emisores_vales AS grupo_emisores FROM opciones WHERE empresa_id=%s"
    )
    empresa = g.user["empresa"]
    if db is not None:
        record = db.execute(query, (empresa,)).fetchone()
    else:
        record = one(query, empresa)
    return {
        "grupo_vales": record["grupo_vales"] if record else None,
        "grupo_emisores": record["grupo_emisores"] if record else None,
    }


def article_matches_vale_group(article_grupo, grupo_vales):
    """True si el grupo del artículo es el configurado en Opciones → Ventas para vales."""
    if article_grupo is None or grupo_vales is None:
        return False
    try:
        return int(article_grupo) == int(grupo_vales)
    except (TypeError, ValueError):
        return False


def article_is_vale_compras(article_id, grupo_vales=None, db=None):
    if not article_id:
        return False
    grupo = grupo_vales if grupo_vales is not None else sale_options_for_vales(db)["grupo_vales"]
    if not grupo:
        return False
    query = "SELECT grupo FROM articulos WHERE empresa_id=%s AND id=%s"
    if db is not None:
        row = db.execute(query, (g.user["empresa"], article_id)).fetchone()
    else:
        row = one(query, g.user["empresa"], article_id)
    return bool(row and article_matches_vale_group(row["grupo"], grupo))


def next_vale_numero(db, empresa_id):
    row = db.execute(
        "SELECT COALESCE(MAX(numero), 0) + 1 AS siguiente FROM vales WHERE empresa_id=%s",
        (empresa_id,),
    ).fetchone()
    return int(row["siguiente"])


def emit_vales_compras_propios(db, sale, lines, *, usuario=None):
    """Emite un vale de compras propio por cada unidad de artículo del grupo configurado."""
    if not vales_schema_installed():
        return []
    options = sale_options_for_vales(db)
    grupo = options["grupo_vales"]
    if not grupo:
        return []
    company = g.user["empresa"]
    currency = sale.get("moneda")
    if not currency:
        raise ValueError("La factura debe tener moneda para emitir vales.")
    issued = []
    next_number = next_vale_numero(db, company)
    validez_desde = sale.get("emision") or date.today()
    if isinstance(validez_desde, datetime):
        validez_desde = validez_desde.date()
    elif isinstance(validez_desde, str):
        validez_desde = date.fromisoformat(validez_desde)
    validez_hasta = validez_desde + timedelta(days=VALE_VALIDEZ_DIAS)
    origen_numero = sale.get("numero")
    origen_interno = str(origen_numero) if origen_numero is not None else None
    for line in lines:
        article_id = line.get("articulo")
        if not article_is_vale_compras(article_id, grupo, db):
            continue
        quantity = Decimal(str(line.get("cantidad") or 0))
        if quantity <= 0:
            continue
        if quantity != quantity.to_integral_value():
            raise ValueError(
                "Los artículos de vales de compras solo admiten cantidades enteras."
            )
        units = int(quantity)
        unit_price = Decimal(str(line.get("precio") or line.get("precio_unitario") or 0)).quantize(
            Decimal("0.01")
        )
        if unit_price <= 0:
            raise ValueError("El precio unitario del vale debe ser mayor a cero.")
        beneficiary = (line.get("vale_beneficiario") or "").strip() or VALE_BENEFICIARIO_DEFAULT
        for _ in range(units):
            row = db.execute(
                "INSERT INTO vales ("
                "empresa_id, numero, tipo, estado, fecha_emision, validez_desde, validez_hasta, "
                "monto, moneda, beneficiario, cliente, origen_tipo, origen_documento, "
                "origen_numero_interno, articulo, sucursal, caja, creado_por, "
                "aprobado, anulado"
                ") VALUES ("
                "%s,%s,'compras_propios','Emitido',%s,%s,%s,%s,%s,%s,%s,'Factura',%s,%s,%s,%s,%s,%s,"
                "false,false"
                ") RETURNING id, numero, monto, beneficiario, validez_desde, validez_hasta, "
                "fecha_emision, estado, tipo, aprobado, anulado",
                (
                    company,
                    next_number,
                    validez_desde,
                    validez_desde,
                    validez_hasta,
                    unit_price,
                    currency,
                    beneficiary,
                    sale.get("cliente"),
                    sale["id"],
                    origen_interno,
                    article_id,
                    sale.get("sucursal"),
                    sale.get("caja_emision"),
                    usuario or (g.user.get("usuario") if g.get("user") else None),
                ),
            ).fetchone()
            issued.append(dict(row))
            next_number += 1
    return issued


def load_vales_for_sale(db, sale_id):
    if not vales_schema_installed():
        return []
    return [
        dict(row)
        for row in db.execute(
            "SELECT id, numero, tipo, estado, monto, beneficiario, validez_desde, validez_hasta, "
            "fecha_emision, origen_documento FROM vales "
            "WHERE empresa_id=%s AND origen_documento=%s ORDER BY numero",
            (g.user["empresa"], sale_id),
        ).fetchall()
    ]


def lookup_vale_for_redemption(numero, *, currency_id, as_of=None, for_update=False):
    """Busca un vale propio Emitido canjeable (misma moneda y vigencia)."""
    require_vales_schema()
    try:
        number = int(str(numero).strip())
    except (TypeError, ValueError):
        raise ValueError("Ingresá el número del vale (código de barras).") from None
    day = as_of or date.today()
    lock = " FOR UPDATE OF v" if for_update else ""
    vale = one(
        """SELECT v.id, v.numero, v.tipo, v.estado, v.monto, v.moneda, v.beneficiario,
                  v.validez_desde, v.validez_hasta, v.fecha_emision, v.aprobado, v.anulado,
                  v.articulo, v.origen_documento, v.origen_tipo,
                  m.codigo AS moneda_codigo
           FROM vales v JOIN monedas m ON m.id=v.moneda
           WHERE v.empresa_id=%s AND v.numero=%s""" + lock,
        g.user["empresa"],
        number,
    )
    if not vale:
        raise ValueError("No existe un vale con ese número.")
    if vale["tipo"] != "compras_propios":
        raise ValueError("Por ahora solo se canjean vales de compras propios.")
    if vale.get("anulado"):
        raise ValueError(f"El vale {vale['numero']} está anulado y no se puede canjear.")
    if not vale.get("aprobado"):
        raise ValueError(f"El vale {vale['numero']} no está aprobado. Aprobalo antes de canjearlo.")
    if vale["estado"] != "Emitido":
        raise ValueError(f"El vale {vale['numero']} está {vale['estado']} y no se puede canjear.")
    beneficiary = (vale.get("beneficiario") or "").strip()
    if not beneficiary or beneficiary.casefold() == VALE_BENEFICIARIO_DEFAULT.casefold():
        raise ValueError(
            f"El vale {vale['numero']} aún tiene el beneficiario por defecto. "
            "Editá el beneficiario real antes de canjearlo."
        )
    if vale["moneda"] != currency_id:
        raise ValueError(f"El vale está en {vale['moneda_codigo']}; la factura usa otra moneda.")
    if day < vale["validez_desde"] or day > vale["validez_hasta"]:
        raise ValueError(
            f"El vale {vale['numero']} no está vigente "
            f"({vale['validez_desde']:%d/%m/%Y} a {vale['validez_hasta']:%d/%m/%Y})."
        )
    if one("SELECT id FROM documento_pagos WHERE vale=%s", vale["id"]):
        raise ValueError(f"El vale {vale['numero']} ya está vinculado a un cobro.")
    return vale


def transition_sale_vales(item, expected, target):
    """Al aprobar: Emitido→Canjeado. Al desaprobar/anular: Canjeado→Emitido."""
    if not vales_schema_installed():
        return
    for vale in rows(
        """SELECT v.id, v.numero, v.estado, p.id AS pago_id
           FROM vales v JOIN documento_pagos p ON p.vale=v.id
           WHERE p.documento=%s ORDER BY v.id FOR UPDATE OF v""",
        item,
    ):
        if vale["estado"] != expected:
            raise ValueError(
                f"El vale N.º {vale['numero']} figura {vale['estado']}. "
                f"Debe estar {expected} para continuar."
            )
        if target == "Canjeado":
            sql(
                """UPDATE vales SET estado='Canjeado', canje_documento=%s, canje_pago=%s,
                       canjeado_en=now(), canjeado_por=%s WHERE id=%s""",
                item,
                vale["pago_id"],
                g.user.get("usuario"),
                vale["id"],
            )
        else:
            sql(
                """UPDATE vales SET estado='Emitido', canje_documento=NULL, canje_pago=NULL,
                       canjeado_en=NULL, canjeado_por=NULL WHERE id=%s""",
                vale["id"],
            )


VALE_REDEMPTION_NC_MOTIVO_PREFIX = "Canje de vale"


def vale_redemption_credit_note_lines(sale_id):
    """Líneas de NC por vales canjeados originados en factura de venta."""
    if not vales_schema_installed():
        return []
    prepared = []
    for vale in rows(
        """SELECT v.id, v.numero, v.monto, v.articulo, v.origen_documento, v.beneficiario,
                  a.codigo AS articulo_codigo, a.nombre AS articulo_nombre, a.iva, a.unidad, a.barras,
                  a.controla_stock
           FROM vales v
           JOIN documento_pagos p ON p.vale=v.id
           LEFT JOIN articulos a ON a.id=v.articulo
           WHERE p.documento=%s AND v.estado='Canjeado'
           ORDER BY v.numero, v.id""",
        sale_id,
    ):
        if not vale["origen_documento"] or not vale["articulo"]:
            continue
        origin = one(
            "SELECT id, tipo, aprobado, anulado FROM documentos WHERE id=%s",
            vale["origen_documento"],
        )
        if not origin or origin["tipo"] != "Venta" or not origin["aprobado"] or origin["anulado"]:
            continue
        if not vale["articulo_codigo"]:
            raise ValueError(
                f"El vale N.º {vale['numero']} no tiene artículo de origen para la nota de crédito."
            )
        monto = Decimal(str(vale["monto"])).quantize(Decimal("0.01"))
        if monto <= 0:
            continue
        tax_rate = Decimal(str(vale["iva"] or 0))
        tax = rounded(monto * tax_rate / (100 + tax_rate), 2) if tax_rate else Decimal("0.00")
        prepared.append(
            {
                "vale_id": vale["id"],
                "vale_numero": vale["numero"],
                "articulo": vale["articulo"],
                "codigo": vale["articulo_codigo"],
                "descripcion": vale["articulo_nombre"],
                "unidad": vale["unidad"],
                "barras": vale["barras"],
                "iva": tax_rate,
                "importe_iva": tax,
                "precio": monto,
                "total": monto,
                "beneficiario": vale["beneficiario"],
            }
        )
    return prepared


def create_vale_redemption_credit_notes(sale_id):
    """Genera NC por canje: origen = factura actual; artículo = factura que emitió el vale."""
    if not vales_schema_installed():
        return []
    if has_credit_note(sale_id):
        return [
            row["id"]
            for row in rows(
                """SELECT id FROM documentos
                   WHERE tipo='Nota de crédito' AND origen=%s AND NOT anulado
                     AND motivo LIKE %s
                   ORDER BY id""",
                sale_id,
                VALE_REDEMPTION_NC_MOTIVO_PREFIX + "%",
            )
        ]
    lines = vale_redemption_credit_note_lines(sale_id)
    if not lines:
        return []
    sale = required(
        one(
            """SELECT * FROM documentos WHERE id=%s AND tipo='Venta' AND aprobado AND NOT anulado""",
            sale_id,
        ),
        "La factura de canje debe estar aprobada para emitir la nota de crédito del vale.",
    )
    if not sale.get("numero_legal"):
        raise ValueError("La factura debe tener número legal para emitir la nota de crédito del vale.")
    if not sale.get("caja_emision"):
        raise ValueError("La factura no tiene caja de emisión para la nota de crédito del vale.")
    # documentos.moneda es id (smallint); precision_for(monedas) espera codigo texto.
    currency = (
        one("SELECT decimales FROM monedas WHERE id=%s", sale["moneda"])
        if sale.get("moneda")
        else None
    )
    places = currency["decimales"] if currency else 2
    total = sum((line["total"] for line in lines), Decimal("0"))
    numbers = ", ".join(str(line["vale_numero"]) for line in lines)
    motivo = f"{VALE_REDEMPTION_NC_MOTIVO_PREFIX} N.º {numbers}"
    snapshot = sale.get("copia_ticket") or {}
    # documentos.solicitud es NOT NULL (idempotencia); misma regla que document_new.
    nonce = uuid.uuid4()
    note = one(
        """INSERT INTO documentos(
               tipo, sucursal, deposito, cliente, origen, sesion, usuario, lista, emision,
               condicion, vencimiento, motivo, total, copia_ticket, solicitud, moneda, termino_pago,
               moneda_local, tasa_cambio, tasa_aplicada, conversion, total_local,
               caja_emision, numero_legal_origen, actualiza_stock, aprobado
           ) VALUES (
               'Nota de crédito', %s, %s, %s, %s, %s, %s, %s, %s,
               %s, %s, %s, %s, %s, %s, %s, %s,
               %s, %s, %s, %s, %s,
               %s, %s, false, false
           ) RETURNING id""",
        sale["sucursal"],
        sale["deposito"],
        sale["cliente"],
        sale_id,
        sale["sesion"],
        g.user["id"],
        sale["lista"],
        sale["emision"],
        sale["condicion"],
        sale["vencimiento"],
        motivo,
        total,
        Jsonb(snapshot),
        nonce,
        sale["moneda"],
        sale["termino_pago"],
        sale["moneda_local"],
        sale["tasa_cambio"],
        sale["tasa_aplicada"],
        sale["conversion"],
        sale["total_local"] if sale["total"] == total else rounded(
            total * (sale["tasa_aplicada"] or 1), places
        ),
        sale["caja_emision"],
        sale["numero_legal"],
    )
    note_id = note["id"]
    for line in lines:
        one(
            """INSERT INTO documento_articulos(
                   documento, articulo, codigo, descripcion, cantidad, precio, descuento,
                   iva, importe_iva, total, repone, unidad, barras
               ) VALUES (%s,%s,%s,%s,1,%s,0,%s,%s,%s,false,%s,%s) RETURNING id""",
            note_id,
            line["articulo"],
            line["codigo"],
            line["descripcion"],
            line["precio"],
            line["iva"],
            line["importe_iva"],
            line["total"],
            line["unidad"],
            line["barras"],
        )
    sql("SELECT set_config('pos.usuario_stock',%s,true)", str(g.user["id"]))
    approve_issued_document(note_id)
    balance = sale_balance(sale)
    applied = min(total, balance)
    sql("UPDATE documentos SET aplicado_saldo_nc=%s WHERE id=%s", applied, note_id)
    return [note_id]


def load_vale_redemption_credit_notes(sale_id):
    if not vales_schema_installed():
        return []
    return rows(
        """SELECT id, numero_legal, total FROM documentos
           WHERE tipo='Nota de crédito' AND origen=%s AND aprobado AND NOT anulado
             AND motivo LIKE %s
           ORDER BY id""",
        sale_id,
        VALE_REDEMPTION_NC_MOTIVO_PREFIX + "%",
    )


def format_vale_amount(amount, currency_code=None):
    value = Decimal(str(amount)).quantize(Decimal("0.01"))
    formatted = format_decimal(value, 0 if value == int(value) else 2)
    return f"{currency_code or ''} {formatted}".strip()


def escpos_code128_bytes(value, *, hri=False):
    """Código de barras CODE128 ESC/POS. hri=False oculta el número debajo del barcode."""
    data = str(value or "").encode("ascii", errors="strict")
    if not data:
        raise ValueError("El código de barras del vale no puede estar vacío.")
    # CODE128 mode B: {B + payload
    payload = b"{B" + data
    return (
        b"\x1d\x68\x50"  # GS h 80 — altura
        + b"\x1d\x77\x02"  # GS w 2 — ancho módulo
        + (b"\x1d\x48\x00" if not hri else b"\x1d\x48\x02")  # GS H — sin HRI / debajo
        + b"\x1d\x6b\x49"  # GS k 73 (CODE128)
        + bytes([len(payload)])
        + payload
    )


def build_vale_ticket_bytes(vale, *, company_name=None, currency_code=None, paper_width=58, codepage="cp850"):
    width = 32 if int(paper_width or 58) <= 58 else 42
    amount = format_vale_amount(vale["monto"], currency_code)
    issued = vale.get("fecha_emision") or vale.get("validez_desde")
    valid_from = vale.get("validez_desde")
    valid_to = vale.get("validez_hasta")

    def fmt_date(value):
        if hasattr(value, "strftime"):
            return value.strftime("%d/%m/%Y")
        return str(value or "-")

    out = []
    out.extend(_ticket_wrap(company_name or "NAWA", width))
    out.append(_ticket_center("VALE DE COMPRAS", width))
    out.append("-" * width)
    out.extend(_ticket_wrap("Tipo: compras propios", width))
    out.extend(_ticket_wrap(f"Beneficiario: {vale.get('beneficiario') or VALE_BENEFICIARIO_DEFAULT}", width))
    out.append(_ticket_row("Monto", amount, width))
    out.extend(_ticket_wrap(f"Emision: {fmt_date(issued)}", width))
    out.extend(_ticket_wrap(f"Valido: {fmt_date(valid_from)} a {fmt_date(valid_to)}", width))
    out.append("")
    text = ticket_escpos_header(codepage) + encode_ticket_text("\r\n".join(out) + "\r\n", codepage)
    barcode = escpos_code128_bytes(vale["numero"], hri=False)
    return text + barcode + b"\n\n\n\x1d\x56\x00"


def build_vale_ticket_payload(vale, company_name=None, currency_symbol=None):
    return {
        "vale_id": vale["id"],
        "numero": vale["numero"],
        "payload": build_vale_ticket_bytes(
            vale, company_name=company_name, currency_code=currency_symbol
        ),
    }


@app.get("/vales")
def purchase_vouchers():
    """Compatibilidad: el listado transaccional vive en /listado/vales."""
    if not can_list("vales"):
        abort(403)
    return redirect(url_for("listing", section="vales", **request.args.to_dict(flat=True)), code=302)


@app.route("/vales/<int:item>", methods=["GET", "POST"])
def purchase_voucher(item):
    if not can_list("vales"):
        abort(403)
    if not vales_schema_installed():
        abort(503, description="Ejecutá actualizar-vales-compras con el usuario dueño de la base.")
    post = request.method == "POST"
    vale = one(
        """SELECT v.*, m.codigo AS moneda_codigo, c.nombre AS cliente_nombre,
                  e.nombre AS emisor_nombre, a.codigo AS articulo_codigo, a.nombre AS articulo_nombre,
                  s.nombre AS sucursal_nombre,
                  coalesce(d.numero_legal, d.numero::text) AS factura_numero,
                  coalesce(cj.numero_legal, cj.numero::text) AS canje_factura
           FROM vales v
           JOIN monedas m ON m.id=v.moneda
           LEFT JOIN clientes c ON c.id=v.cliente
           LEFT JOIN clientes e ON e.id=v.emisor
           LEFT JOIN articulos a ON a.id=v.articulo
           LEFT JOIN sucursales s ON s.id=v.sucursal
           LEFT JOIN documentos d ON d.id=v.origen_documento
           LEFT JOIN documentos cj ON cj.id=v.canje_documento
           WHERE v.empresa_id=%s AND v.id=%s""" + (" FOR UPDATE OF v" if post else ""),
        g.user["empresa"],
        item,
    )
    if not vale:
        abort(404)
    if not is_admin() and vale.get("sucursal") and vale["sucursal"] != g.user["sucursal"]:
        abort(403)
    if post:
        action = field("accion")
        actor = g.user["usuario"]
        if request.form.get("version", type=int) != vale["version"]:
            raise ValueError("El vale cambió. Volvé a abrirlo antes de continuar.")
        if vale["anulado"]:
            raise ValueError("El vale está anulado.")
        if action == "guardar":
            if vale["aprobado"]:
                raise ValueError("Desaprobá el vale antes de editarlo.")
            beneficiary = (field("beneficiario") or "").strip()
            if not beneficiary:
                raise ValueError("Ingresá el beneficiario del vale.")
            if len(beneficiary) > 120:
                raise ValueError("El beneficiario admite hasta 120 caracteres.")
            sql(
                """UPDATE vales SET beneficiario=%s, version=version+1,
                       editado_en=now(), editado_por=%s WHERE id=%s""",
                beneficiary,
                actor,
                item,
            )
        elif action in ("aprobar", "desaprobar", "anular"):
            if (action == "aprobar" and vale["aprobado"]) or (action == "desaprobar" and not vale["aprobado"]):
                raise ValueError("El estado actual no permite esta acción.")
            require_approved_to_annul(action, vale["aprobado"])
            if action in ("desaprobar", "anular") and vale["estado"] == "Canjeado":
                raise ValueError("El vale ya fue canjeado. No se puede desaprobar ni anular.")
            if action == "anular" and vale["canje_documento"]:
                raise ValueError("El vale tiene canje vinculado. No se puede anular.")
            mark = {"aprobar": "aprobado", "desaprobar": "desaprobado", "anular": "anulado"}[action]
            if action == "anular":
                sql(
                    f"""UPDATE vales SET aprobado=false, anulado=true, version=version+1,
                           estado=CASE WHEN estado IN ('Registrado','Emitido') THEN 'Anulado' ELSE estado END,
                           {mark}_en=now(), {mark}_por=%s WHERE id=%s""",
                    actor,
                    item,
                )
            else:
                sql(
                    f"""UPDATE vales SET aprobado=%s, anulado=false, version=version+1,
                           {mark}_en=now(), {mark}_por=%s WHERE id=%s""",
                    action == "aprobar",
                    actor,
                    item,
                )
        else:
            abort(400)
        g.db.commit()
        flash(
            {
                "guardar": "Vale guardado.",
                "aprobar": "Vale aprobado.",
                "desaprobar": "Vale desaprobado.",
                "anular": "Vale anulado.",
            }[action],
            "saved",
        )
        return redirect(url_for("purchase_voucher", item=item, refrescar_listado="vales"), code=303)

    editing = (
        not vale["aprobado"]
        and not vale["anulado"]
        and request.args.get("editar") == "1"
    )
    audit = {
        label: vale.get(key)
        for key, label in {
            **{k: v for k, v in AUDIT_FIELDS.items() if not k.startswith("inactivado")},
            "aprobado_en": "Fecha de aprobación",
            "aprobado_por": "Usuario de aprobación",
            "desaprobado_en": "Fecha de desaprobación",
            "desaprobado_por": "Usuario de desaprobación",
            "anulado_en": "Fecha de anulación",
            "anulado_por": "Usuario de anulación",
        }.items()
    }
    return render_template(
        "vale.html",
        vale=vale,
        editing=editing,
        audit=audit,
        tipo_label=VALE_TIPO_LABELS.get(vale["tipo"], vale["tipo"]),
    )


DNIT_HEADER_FIELDS = {
    "nombres": "Nombres del contribuyente",
    "representante": "Apellidos y nombres del representante legal",
    "contador": "Apellidos y nombres del contador",
    "contador_ruc": "RUC del contador",
    "formulario": "Formulario de declaración jurada",
    "orden": "Número de orden de la declaración jurada",
}


def dnit_header_settings():
    return one("""SELECT to_jsonb(o)->'cabecera_dnit' AS cabecera
                  FROM opciones o WHERE empresa_id=%s""", g.user["empresa"]) or {}


@app.cli.command("actualizar-cabecera-dnit")
def update_dnit_header():
    with connection() as db:
        db.execute("ALTER TABLE opciones ADD COLUMN IF NOT EXISTS cabecera_dnit jsonb NOT NULL DEFAULT '{}'::jsonb")
    click.echo("Cabecera DNIT instalada.")


@app.route("/configuracion/opciones", methods=["GET", "POST"])
def article_options():
    administrator()
    if not g.article_options:
        abort(404)
    if request.method == "POST":
        lock_article_options()
    selected = current_article_options()
    types = rows("SELECT id,codigo,descripcion,activo FROM tipos_clasificacion ORDER BY codigo,id")
    if request.method == "POST":
        save_general_options(selected, types)
        if sales_channels_installed() and "criterio_ceco_ventas" in request.form:
            channel = request.form.get("canal_venta", type=int)
            criterion = field("criterio_ceco_ventas")
            if criterion not in SALES_COST_CRITERIA:
                raise ValueError("Seleccioná un criterio de centro de costo válido.")
            if channel:
                validate_sales_channel(channel)
            sql("UPDATE opciones SET canal_venta=%s, criterio_ceco_ventas=%s WHERE empresa_id=%s",
                channel, criterion, g.user["empresa"])
        if "guardar_tasa_diaria" in request.form:
            sql("UPDATE opciones SET exigir_tasa_diaria=%s WHERE empresa_id=%s",
                "exigir_tasa_diaria" in request.form, g.user["empresa"])
        if "guardar_pos_diferir_asientos" in request.form and pos_defer_journals_installed():
            sql("UPDATE opciones SET pos_diferir_asientos=%s WHERE empresa_id=%s",
                "pos_diferir_asientos" in request.form, g.user["empresa"])
        if scale_config_scope_installed() and "venta_config_balanza" in request.form:
            scope = field("venta_config_balanza")
            if scope not in CHOICES["venta_config_balanza"]:
                raise ValueError("Seleccioná cómo determinar la configuración de balanza.")
            sql("UPDATE opciones SET venta_config_balanza=%s WHERE empresa_id=%s",
                scope, g.user["empresa"])
        if scale_barcode_type_installed() and "venta_tipo_codigo_balanza" in request.form:
            barcode_type = field("venta_tipo_codigo_balanza")
            if barcode_type not in CHOICES["venta_tipo_codigo_balanza"]:
                raise ValueError("Seleccioná el tipo de código de barras de balanza.")
            sql("UPDATE opciones SET venta_tipo_codigo_balanza=%s WHERE empresa_id=%s",
                barcode_type, g.user["empresa"])
        if "dnit_cabecera" in request.form and dnit_header_settings().get("cabecera") is not None:
            header = {key: field(f"dnit_{key}") for key in DNIT_HEADER_FIELDS}
            sql("UPDATE opciones SET cabecera_dnit=%s WHERE empresa_id=%s", Jsonb(header), g.user["empresa"])
        g.db.commit()
        flash("Opciones guardadas.", "saved")
        tab = field("pestana")
        subtab = "impresion" if tab == "ventas" and field("subpestana") == "impresion" else None
        return redirect(url_for("article_options", pestana=tab, subpestana=subtab), code=303)
    invoice_options = sale_print_options()
    parameters = company_sale_options() if g.company_parameters else {}
    return render_template("article_options.html", selected=selected, types=types,
                           sales_channels=sales_channel_options(), sales_channel_config=sales_channel_config(),
                           sales_cost_criteria=SALES_COST_CRITERIA,
                           finance_rate_installed=one("""SELECT EXISTS (
                               SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                               AND table_name='opciones' AND column_name='exigir_tasa_diaria') AS instalada""")["instalada"],
                           daily_rate=daily_exchange_required(g.user["empresa"]),
                           pos_defer_journals_installed=pos_defer_journals_installed(),
                           defer_pos_journals=defer_pos_sale_journals(),
                           dnit_fields=DNIT_HEADER_FIELDS, dnit_header=dnit_header_settings().get("cabecera"),
                           permite_salida_costo_cero=allows_zero_dispatch_cost(g.user["empresa"]),
                           adjustment_options=count_adjustment_options(),
                           adjustment_causes={kind: rows(f"""SELECT id,codigo || ' · ' || descripcion nombre
                               FROM causas_stock WHERE activo AND {STOCK_CAUSE_FLAGS[kind]} ORDER BY codigo,id""")
                               for kind in ("Entrada", "Salida")},
                           invoice_modes=SALE_INVOICE_MODES, discount_pending_orders=discount_pending_orders(),
                           parameters=parameters, cost_methods=ARTICLE_COST_METHODS,
                           center_options=center_settings() if g.accounting_catalogs_installed else None,
                           center_option_keys=CENTER_OPTIONS,
                           purchase_account_labels=purchase_account_labels()
                           if g.get("purchase_accounting") else {},
                           purchase_account_values=purchase_account_defaults() if g.get("purchase_accounting") else {},
                           purchase_account_options=purchase_account_choices() if g.get("purchase_accounting") else [],
                           journal_rounding_accounts=journal_option_accounts() if g.manual_journals else {},
                           journal_rounding_values=journal_rounding_settings() if g.manual_journals else {},
                           journal_rounding_choices={key:rounding_account_choices(key) for key in journal_option_accounts()}
                           if g.manual_journals else {},
                           sale_conditions=CHOICES["condicion_venta"],
                           sale_currencies=rows("SELECT id,codigo || ' · ' || descripcion nombre FROM monedas "
                                                "WHERE activo OR id=%s ORDER BY codigo", parameters.get("moneda_venta"))
                           if g.company_parameters else (),
                           price_lists=rows("SELECT id,nombre FROM listas_precios WHERE activo OR id=%s ORDER BY nombre",
                                            parameters.get("lista_precio")) if g.company_parameters else (),
                           occasional_id=occasional_sale_customer(),
                           occasional_choices=[customer for customer in rows("""
                               SELECT id,nombre,documento,tipo_documento FROM clientes
                               WHERE activo AND tipo_documento='RUC' ORDER BY nombre,id""")
                               if valid_occasional_customer(customer)],
                           **vale_option_form_context(),
                           invoice_mode=invoice_options.get("venta_modalidad_fiscal"), invoice_options=invoice_options,
                           scale_config_installed=scale_config_scope_installed(),
                           scale_config_scope=sale_scale_config_scope(),
                           scale_config_labels=SCALE_CONFIG_LABELS,
                           scale_barcode_type_installed=scale_barcode_type_installed(),
                           scale_barcode_type=company_scale_barcode_type(),
                           scale_barcode_type_labels=SCALE_BARCODE_TYPE_LABELS,
                           sale_updates_stock=sale_stock_default(), purchase_updates_stock=purchase_stock_default(),
                           currencies=rows("""SELECT m.id,m.codigo,m.descripcion,
                               NOT EXISTS (SELECT 1 FROM monedas_no_habilitadas n WHERE n.moneda=m.id) AS habilitada,
                               m.id=e.moneda_local OR COALESCE(m.id=%s::bigint,false) AS obligatoria
                               FROM monedas m CROSS JOIN empresas e WHERE e.id=%s AND m.activo
                               ORDER BY m.local DESC,m.codigo""",
                               (parameters.get("moneda_secundaria") if g.company_parameters else company_sale_options()["moneda_venta"]),
                               g.user["empresa"])
                           if g.company_currency_options else ())


def save_general_options(selected, types):
    if "conteo_actualiza_stock" not in request.form or "venta_copias" not in request.form:
        raise ValueError("Volvé a abrir Opciones Generales antes de guardar.")

    copies = request.form.get("venta_copias", type=int)
    paper_model = field("venta_papel")
    if ((field("venta_copias") and copies not in (1, 2))
            or paper_model not in (None, "ticket80", "ticket58", "a4")):
        raise ValueError("Seleccioná la cantidad de ejemplares y el modelo de papel de la factura.")
    activity_print = field("venta_imprime_actividades")
    if activity_print not in ("ninguna", "todas", "principal"):
        raise ValueError("Seleccioná cómo imprimir las actividades económicas.")

    invoice_mode = field("venta_modalidad_fiscal")
    if invoice_mode is not None and invoice_mode not in SALE_INVOICE_MODES:
        raise ValueError("Seleccioná una modalidad de factura válida.")
    generate_cdc = "venta_genera_cdc" in request.form
    taxpayer_type = request.form.get("venta_tipo_contribuyente", type=int)
    if not g.company_parameters and taxpayer_type not in (1, 2):
        raise ValueError("Seleccioná el tipo de contribuyente del emisor.")
    if generate_cdc and invoice_mode != "sifen":
        raise ValueError("Para generar CDC, seleccioná la modalidad Factura electrónica (SIFEN).")
    activities = field("venta_actividad_economica")
    previous_activities = sale_print_options().get("venta_actividad_economica")
    if not g.company_parameters and activities and activities.splitlines() != (previous_activities or "").splitlines():
        activities = normalize_invoice_activities(activities)
    occasional_id = request.form.get("venta_cliente_ocasional", type=int)
    if field("venta_cliente_ocasional"):
        customer = one("SELECT documento,tipo_documento FROM clientes WHERE id=%s AND activo", occasional_id)
        if not valid_occasional_customer(customer):
            raise ValueError("Seleccioná un cliente ocasional activo con RUC válido.")

    if not vale_options_installed() and (
            field("venta_grupo_vales_compras") or field("venta_grupo_emisores_vales")):
        raise ValueError(
            "Vales de compras no están instalados. Ejecutá actualizar-vales-compras "
            "con el usuario dueño de la base (DATABASE_URL)."
        )
    grupo_vales = request.form.get("venta_grupo_vales_compras", type=int) if vale_options_installed() else None
    if vale_options_installed() and field("venta_grupo_vales_compras"):
        if not one("SELECT 1 FROM grupos_articulos WHERE id=%s AND activo", grupo_vales):
            raise ValueError("Seleccioná un grupo de artículos activo para vales de compras.")
    elif vale_options_installed():
        grupo_vales = None
    grupo_emisores = request.form.get("venta_grupo_emisores_vales", type=int) if vale_options_installed() else None
    if vale_options_installed() and field("venta_grupo_emisores_vales"):
        if not one("SELECT 1 FROM grupos_clientes WHERE id=%s AND activo", grupo_emisores):
            raise ValueError("Seleccioná un grupo de clientes activo para emisores de vales.")
    elif vale_options_installed():
        grupo_emisores = None

    classifications = {key: request.form.get(key, type=int) for key in ARTICLE_TYPE_OPTIONS}
    active = {row["id"] for row in types if row["activo"]}
    for column, (key, value) in zip(ARTICLE_CLASSIFICATIONS, classifications.items()):
        if value is not None and value not in active and value != selected[key]:
            raise ValueError("Seleccioná tipos de clasificación activos.")
        if value != selected[key] and one(
            f"SELECT 1 FROM articulos a JOIN clasificaciones c ON c.id=a.{column} "
            "WHERE c.tipo_clasificacion IS DISTINCT FROM %s::bigint LIMIT 1", value
        ):
            raise ValueError("Quitá o reasigná las clasificaciones de artículos antes de cambiar ese tipo.")

    adjustment_causes = {}
    for kind, key in (("Entrada", "causa_ajuste_entrada"), ("Salida", "causa_ajuste_salida")):
        cause = request.form.get(key, type=int)
        if cause is not None:
            validate_count_cause(kind, cause)
        adjustment_causes[key] = cause
    if sale_outbound_cause_installed() and "causa_salida_venta" in request.form:
        sale_cause = request.form.get("causa_salida_venta", type=int)
        if sale_cause is not None:
            validate_count_cause("Salida", sale_cause)
        adjustment_causes["causa_salida_venta"] = sale_cause

    company = company_sale_options(lock=True)
    if g.company_parameters:
        sale_currency = request.form.get("moneda_venta", type=int)
        condition = field("condicion_venta")
        cost_method = field("tipo_costeo")
        price_list = request.form.get("lista_precio", type=int)
        if condition not in CHOICES["condicion_venta"] or cost_method not in ARTICLE_COST_METHODS:
            raise ValueError("Seleccioná una condición de venta y un método de costeo válidos.")
        if not one("SELECT 1 FROM monedas WHERE id=%s AND (activo OR id=%s)", sale_currency, company["moneda_venta"]):
            raise ValueError("Seleccioná una moneda de venta válida.")
        if field("lista_precio") and not one(
            "SELECT 1 FROM listas_precios WHERE id=%s AND (activo OR id=%s)", price_list, company["lista_precio"]
        ):
            raise ValueError("Seleccioná una lista de precios válida.")
        required_currencies = {company["moneda_local"], company["moneda_secundaria"], sale_currency}
        changed_fields = dict(moneda_venta=sale_currency, condicion_venta=condition,
                              lista_precio=price_list, tipo_costeo=cost_method)
    else:
        required_currencies = {company["moneda_local"], company["moneda_venta"]}
        changed_fields = dict(venta_actividad_economica=activities, venta_tipo_contribuyente=taxpayer_type)
    if g.accounting_catalogs_installed:
        for table, (scope_key, level_key) in CENTER_OPTIONS.items():
            scope = field(scope_key)
            level = request.form.get(level_key, type=int)
            if scope not in ("empresa", "sucursal") or level is None or not 0 <= level <= 2147483647:
                raise ValueError(f"Seleccioná un alcance y un nivel imputable válido para {ACCOUNTING_CATALOGS[table]}.")
            validate_center_settings(table, scope, level)
            changed_fields.update({scope_key: scope, level_key: level})
    if g.manual_journals:
        for key, (label,_) in journal_option_accounts().items():
            if key not in request.form:
                raise ValueError("Volvé a abrir Opciones Generales antes de guardar.")
            account = request.form.get(key,type=int)
            if field(key) and account not in {row["id"] for row in rounding_account_choices(key)}:
                raise ValueError(f"Seleccioná una cuenta válida de {label.lower()}.")
            changed_fields[key] = account
        for result in ("perdida", "ganancia"):
            rounding = changed_fields.get(f"cuenta_redondeo_{result}")
            exchange = changed_fields.get(f"cuenta_cambio_{result}")
            if rounding and rounding == exchange:
                raise ValueError("Seleccioná cuentas distintas para redondeos y diferencias de cambio.")
    if g.get("purchase_accounting"):
        old_accounts = purchase_account_defaults()
        for key,label in purchase_account_labels().items():
            if key not in request.form:
                raise ValueError("Volvé a abrir Opciones Generales antes de guardar.")
            raw = field(key)
            value = request.form.get(key,type=int)
            if raw and (not value or value!=old_accounts.get(key)):
                validate_purchase_account(value,label)
            changed_fields[key] = value
    if g.company_currency_options:
        save_company_currencies(required_currencies)
    values = dict(
        empresa_id=g.user["empresa"],
        compra_actualiza_stock="compra_actualiza_stock" in request.form,
        stock_permite_salida_costo_cero="stock_permite_salida_costo_cero" in request.form,
        conteo_actualiza_stock=field("conteo_actualiza_stock") != "no",
        venta_actualiza_stock="venta_actualiza_stock" in request.form,
        venta_descuento_orden_pendiente="venta_descuento_orden_pendiente" in request.form,
        venta_modalidad_fiscal=invoice_mode,
        venta_domicilio_fiscal=field("venta_domicilio_fiscal"),
        venta_genera_cdc=generate_cdc,
        venta_cliente_ocasional=occasional_id,
        venta_copias=copies,
        venta_papel=paper_model,
        venta_imprime_actividades=activity_print,
        **classifications,
        **adjustment_causes,
        **changed_fields,
    )
    if vale_options_installed():
        values["venta_grupo_vales_compras"] = grupo_vales
        values["venta_grupo_emisores_vales"] = grupo_emisores
    columns = ", ".join(values)
    placeholders = ", ".join(["%s"] * len(values))
    updates = ", ".join(f"{column}=excluded.{column}" for column in values if column != "empresa_id")
    sql(f"INSERT INTO opciones({columns}) VALUES ({placeholders}) "
        f"ON CONFLICT (empresa_id) DO UPDATE SET {updates}", *values.values())


def article_classification_choices():
    selected = current_article_options()
    records = rows("""SELECT id,codigo || ' · ' || descripcion AS nombre,padre,tipo_clasificacion
                      FROM clasificaciones WHERE tipo_clasificacion=ANY(%s::bigint[]) ORDER BY codigo,id""",
                   list(selected.values()))
    return {column: [record for record in records if record["tipo_clasificacion"] == selected[key]]
            for column, key in zip(ARTICLE_CLASSIFICATIONS, ARTICLE_TYPE_OPTIONS)}


def validate_article_classifications(data):
    options = current_article_options()
    parent = None
    for index, (column, key) in enumerate(zip(ARTICLE_CLASSIFICATIONS, ARTICLE_TYPE_OPTIONS)):
        value = data[column]
        if value is not None:
            if not options[key] or (index and parent is None) or not one(
                "SELECT 1 FROM clasificaciones WHERE id=%s AND tipo_clasificacion=%s "
                "AND (%s OR padre=%s)", value, options[key], index == 0, parent
            ):
                raise ValueError("Seleccioná un área, rubro y subrubro compatibles con las opciones y la jerarquía.")
        parent = value


def validate_catalog_classification_change(item, record, data):
    type_changed = str(record["tipo_clasificacion"]) != data["tipo_clasificacion"]
    parent_changed = (str(record["padre"]) if record["padre"] is not None else None) != data["padre"]
    if (type_changed or parent_changed) and one(
        """SELECT 1 FROM articulos WHERE
           (%s AND clasificacion_area=%s) OR clasificacion_rubro=%s OR clasificacion_subrubro=%s LIMIT 1""",
        type_changed, item, item, item
    ):
        raise ValueError("Reasigná esta clasificación en los artículos vinculados antes de cambiar su tipo o padre.")


def classification_groups(selected_id=None, table="clasificaciones"):
    if table in ACCOUNTING_TREES:
        records = rows(f"""SELECT id,codigo,nombre descripcion,padre,0 tipo_clasificacion,
                                  NULL tipo_codigo,%s tipo_descripcion FROM {table} ORDER BY codigo,id""",
                       CAT[table][0])
    else:
        records = rows("""SELECT c.id,c.codigo,c.descripcion,c.padre,c.tipo_clasificacion,
                             t.codigo tipo_codigo,t.descripcion tipo_descripcion
                      FROM clasificaciones c JOIN tipos_clasificacion t ON t.id=c.tipo_clasificacion
                      ORDER BY t.codigo,c.codigo,c.id""")
    nodes = {r["id"]: dict(r, children=[]) for r in records}
    groups = {}
    selected = nodes.get(selected_id)
    selected = nodes.get(selected["padre"]) if selected else None
    while selected and not selected.get("expanded"):
        selected["expanded"] = True
        selected = nodes.get(selected["padre"])
    for record in records:
        groups.setdefault(record["tipo_clasificacion"], {
            "codigo": record["tipo_codigo"], "descripcion": record["tipo_descripcion"], "roots": [],
        })
    for node in nodes.values():
        if node["padre"] is None:
            groups[node["tipo_clasificacion"]]["roots"].append(node)
        else:
            nodes[node["padre"]]["children"].append(node)
    return groups.values()


def classification_tree(section):
    return render_template("classification_tree.html", section=section, title=CAT[section][0],
                           groups=classification_groups(table=section))


@app.get("/listado/<section>")
def listing(section):
    if section not in CAT and section not in TYPES and section not in READ and section not in STOCK_TYPES:
        abort(404)
    if not can_list(section):
        abort(403)
    if (section == "clasificaciones" or section in ACCOUNTING_TREES) and request.args.get("vista") == "arbol":
        return classification_tree(section)
    q = request.args.get("q", "").strip()
    per = request.args.get("por", 25, type=int)
    per = per if per in (25, 50, 100) else 25
    page = max(request.args.get("pagina", 1, type=int), 1)
    params = []
    date_column = None
    facets = []
    if section in CAT:
        administrator()
        title, fields, refs = catalog_spec(section)
        hidden_fields = {"clave"}
        if section == "tasas_cambio" and g.multi_company:
            hidden_fields.add("empresa")
        if section == "empresas":
            hidden_fields.update(("direccion", "logo_url", "correo", "telefono", "tipo_costeo", "venta_actividad_economica", "venta_tipo_contribuyente"))
        if section == "causas_stock":
            hidden_fields.update(STOCK_CAUSE_FLAGS.values())
        if section == "cheques_clientes":
            hidden_fields.update(("nombre_emisor", "comentario", "fecha_acreditacion", "fecha_deposito"))
        if section == "computadoras":
            hidden_fields.update(("modo_impresion", "mostrar_comprobante", "pagina_codigo_ticket",
                                  "utiliza_pos", "utilizar_pos_bancard", "url_pos_bancard",
                                  "utilizar_pos_dinelco", "url_pos_dinelco"))
        fields = [f for f in fields.split() if f not in hidden_fields and f not in accounting_catalog_fields(section)]
        reference_columns = {"monedas": "codigo", "tipos_clasificacion": "descripcion", "clasificaciones": "codigo",
                             **dict.fromkeys(ACCOUNTING_TREES | set(PLAN_CATALOGS), "codigo"),
                             "grupos_articulos": "descripcion", "grupos_clientes": "descripcion",
                             "grupos_proveedores": "descripcion"}
        select = "t.id," + ",".join(
            f"(SELECT {reference_columns.get(refs[f], 'nombre')} FROM {refs[f]} WHERE id=t.{f}) AS {f}" if f in refs else "t."+f
            for f in fields)
        if section == "precios":
            select += ",(SELECT m.codigo FROM listas_precios l JOIN monedas m ON m.id=l.moneda WHERE l.id=t.lista) AS moneda"
        if section == "chequeras":
            select += ",t.estado_generacion='aprobado' AS aprobado,t.estado_generacion='anulado' AS anulado"
            facets = [("aprobado", "Aprobado"), ("anulado", "Anulado")]
        if section == "cheques_propios":
            select = """t.id,t.numero_cheque,b.nombre AS banco,c.numero_cuenta,m.codigo AS moneda,
                t.estado,t.tipo_cheque AS tipo,t.fecha_emision AS fecha,t.fecha_vencimiento AS fecha_vto,
                t.fecha_pago,t.fecha_acreditacion,coalesce(t.nombre_proveedor,t.nombre_receptor) AS nombre,
                t.monto AS importe"""
            facets = [("banco","Banco"),("numero_cuenta","Número de cuenta"),("moneda","Moneda"),
                      ("estado","Estado"),("tipo","Tipo")]
            date_column = "fecha"
            query = f"""SELECT {select} FROM cheques_propios t
                JOIN bancos b ON b.id=t.banco JOIN cuentas_bancarias c ON c.id=t.cuenta_bancaria
                JOIN monedas m ON m.id=t.moneda"""
            book = request.args.get("chequera", type=int)
            if book is not None:
                required(one("SELECT id FROM chequeras WHERE id=%s",book), "Chequera inexistente.")
                query += " WHERE t.chequera=%s"
                params.append(book)
                title = f"Cheques Propios · Chequera {book}"
        else:
            query = f"SELECT {select} FROM {section} t"
        if section in ACCOUNTING_TREES:
            query = center_levels(section) + f" SELECT {select},n.nivel FROM {section} t JOIN niveles n ON n.id=t.id"
    elif section in TYPES:
        title = {"ventas": "Facturas de Venta", "compras": "Facturas de Compra", "notas": "Notas de Crédito"}[section]
        query = """SELECT d.id,d.fecha::date fecha,coalesce(d.numero_legal,d.numero,d.id::text) numero,
                         coalesce(c.nombre,p.nombre,'') tercero,s.nombre sucursal,d.condicion,m.codigo moneda,d.aprobado,d.anulado,d.total
                   FROM documentos d LEFT JOIN clientes c ON d.cliente=c.id
                   LEFT JOIN proveedores p ON d.proveedor=p.id JOIN sucursales s ON d.sucursal=s.id JOIN monedas m ON m.id=d.moneda
                   WHERE d.tipo=%s"""
        params.append(TYPES[section])
        if not is_admin():
            query += " AND d.sucursal=%s"
            params.append(g.user["sucursal"])
        facets = [("sucursal", "Sucursal"), ("condicion", "Condición"), ("moneda","Moneda")]
        if section == "ventas":
            if sale_journal_flag_installed():
                query = query.replace("d.aprobado,d.anulado,d.total",
                                      "d.aprobado,d.anulado,CASE WHEN d.tipo='Venta' THEN d.asiento_generado END AS asiento_generado,d.total")
            query = query.replace("d.total\n", f"CASE WHEN d.tipo='Venta' THEN 'Factura' ELSE d.tipo END tipo_documento,d.total,{sales_listing_balance()} saldo\n")
            if can_list("notas"):
                query = query.replace("d.tipo=%s", "d.tipo IN (%s,%s)")
                params.insert(1, TYPES["notas"])
            facets.append(("tipo_documento", "Tipo de documento"))
            if sale_journal_flag_installed():
                facets.append(("asiento_generado", "Asiento generado"))
        if section == "compras":
            query = query.replace("d.total\n", f"d.tipo_compra tipo_documento,d.total,{purchase_balance_expression()} saldo\n")
            facets.append(("tipo_documento", "Tipo de documento"))
        date_column = "fecha"
    elif section in STOCK_TYPES:
        kind, title = STOCK_TYPES[section]
        transaction_column = f",{STOCK_TRANSACTION_TYPE_SQL} AS tipo_transaccion" if kind in STOCK_TRANSACTION_TYPES else ""
        destination = ",sd.nombre sucursal_destino,dd.nombre deposito_destino" if kind == "Traslado" else ""
        query = f"""SELECT d.id,coalesce(d.numero_tipo,d.id) numero,d.fecha,s.nombre sucursal,p.nombre deposito{destination},
                        c.descripcion causa{transaction_column},d.aprobado,d.anulado,
                        CASE WHEN d.anulado THEN 'Anulado' WHEN d.aprobado THEN 'Aprobado' ELSE 'Pendiente' END estado
                    FROM documentos_stock d JOIN sucursales s ON s.id=d.sucursal
                    JOIN depositos p ON p.id=d.deposito JOIN causas_stock c ON c.id=d.causa
                    LEFT JOIN sucursales sd ON sd.id=d.sucursal_destino LEFT JOIN depositos dd ON dd.id=d.deposito_destino
                    WHERE d.tipo=%s"""
        params.append(kind)
        facets = [("sucursal", "Sucursal"), ("deposito", "Depósito"), ("estado", "Estado")]
        if kind in STOCK_TRANSACTION_TYPES:
            facets.append(("tipo_transaccion", "Tipo de transacción"))
        date_column = "fecha"
    elif section in READ:
        title = READ[section]
        query = {
            "asientos_contables": """SELECT d.id,d.numero,d.fecha,s.nombre AS sucursal,d.comentario,
                d.referencia,d.estado,
                CASE WHEN d.transaccion_origen='AM' THEN 'Asientos Contables' ELSE t.nombre END tipo_transaccion,
                CASE WHEN d.transaccion_origen='AM' THEN d.id ELSE d.numero_origen END numero_origen
                FROM asientos_contables d JOIN sucursales s ON s.id=d.sucursal
                JOIN registros_transaccionales t ON t.codigo=d.transaccion_origen""",
            "cierres_contables": """SELECT c.id,c.hasta AS fecha,t.nombre AS tipo_transaccion,c.comentario,c.aprobado
                                    FROM cierres_contables c
                                    JOIN registros_transaccionales t ON t.codigo=c.transaccion""",
            "ordenes_venta": """SELECT o.id,o.fecha,coalesce(c.nombre,'Consumidor final') cliente,
                       d.nombre deposito,m.codigo moneda,o.condicion,o.total,o.aprobado,o.anulado,
                       CASE WHEN o.anulado THEN 'Anulada'
                            WHEN o.aprobado AND avance.pendiente=0 THEN 'Totalmente facturada'
                            WHEN avance.facturado>0 THEN 'Parcialmente facturada'
                            WHEN o.aprobado THEN 'Aprobada' ELSE 'Borrador' END estado
                    FROM ordenes_venta o LEFT JOIN clientes c ON c.id=o.cliente
                    JOIN depositos d ON d.id=o.deposito JOIN monedas m ON m.id=o.moneda
                    CROSS JOIN LATERAL (SELECT sum(pendiente) pendiente,sum(facturado) facturado
                                        FROM orden_venta_avance WHERE orden=o.id) avance""",
            "ordenes_compra": """SELECT o.id,o.fecha,p.nombre proveedor,d.nombre deposito,m.codigo moneda,
                       o.condicion,o.total,o.aprobado,o.anulado,CASE WHEN o.anulado THEN 'Anulada' WHEN NOT o.aprobado THEN 'Borrador'
                           WHEN progreso.pendiente=0 THEN 'Totalmente facturada'
                           WHEN progreso.facturado>0 THEN 'Parcialmente facturada' ELSE 'Pendiente' END estado
                    FROM ordenes_compra o JOIN proveedores p ON p.id=o.proveedor
                    JOIN depositos d ON d.id=o.deposito JOIN monedas m ON m.id=o.moneda
                    CROSS JOIN LATERAL (SELECT sum(a.pendiente) pendiente,sum(a.facturado) facturado
                                        FROM orden_compra_avance a WHERE a.orden=o.id) progreso""",
            "costos_articulos": """SELECT c.id,a.codigo,c.barras,a.nombre,c.unidad,c.tipo_costeo,c.costo_actual
                                 FROM costos_articulos c JOIN articulos a ON a.id=c.articulo
                                 WHERE c.empresa=public.nawa_empresa()""",
            "stock": """SELECT s.id,a.codigo,a.nombre articulo,a.barras,a.unidad,b.nombre sucursal,
                               d.codigo || ' · ' || d.nombre deposito,s.cantidad
                        FROM stock s JOIN articulos a ON a.id=s.articulo
                        JOIN depositos d ON d.id=s.deposito JOIN sucursales b ON b.id=d.sucursal""",
            "movimientos_financieros": """SELECT d.id,d.fecha,s.nombre sucursal,d.tipo,c.nombre causa,m.codigo moneda,
                          CASE WHEN d.anulado THEN 'Anulado' WHEN d.aprobado THEN 'Aprobado' ELSE 'Pendiente' END estado,
                          coalesce((SELECT sum(l.importe) FROM movimiento_financiero_conceptos l WHERE l.movimiento=d.id),0) total
                   FROM movimientos_financieros d JOIN sucursales s ON s.id=d.sucursal
                   JOIN causas_movimientos_financieros c ON c.id=d.causa JOIN monedas m ON m.id=d.moneda""",
            "depositos_bancarios": """SELECT d.id,d.fecha,s.nombre sucursal,b.nombre || ' · ' || c.nombre cuenta,d.numero_boleta boleta,m.codigo moneda,
                          CASE WHEN d.anulado THEN 'Anulado' WHEN d.aprobado THEN 'Aprobado' ELSE 'Pendiente' END estado,
                          coalesce((SELECT sum(l.importe) FROM depositos_bancarios_valores l WHERE l.deposito=d.id),0) total
                   FROM depositos_bancarios d JOIN sucursales s ON s.id=d.sucursal
                   JOIN cuentas_bancarias c ON c.id=d.cuenta_bancaria JOIN bancos b ON b.id=c.banco
                   JOIN monedas m ON m.id=d.moneda""",
            "conciliaciones_bancarias": """SELECT d.id,d.codigo,d.fecha,b.nombre || ' · ' || c.nombre cuenta,m.codigo moneda,
                          d.saldo_extracto saldo,
                          CASE WHEN d.anulado THEN 'Anulado' WHEN d.aprobado THEN 'Aprobado' ELSE 'Pendiente' END estado
                   FROM conciliaciones_bancarias d JOIN cuentas_bancarias c ON c.id=d.cuenta_bancaria
                   JOIN bancos b ON b.id=c.banco JOIN monedas m ON m.id=d.moneda""",
            "movimientos_stock": """SELECT m.id,m.fecha::date fecha,a.nombre articulo,d.nombre deposito,m.concepto,a.unidad,m.cantidad
                         FROM movimientos_stock m JOIN articulos a ON a.id=m.articulo JOIN depositos d ON d.id=m.deposito""",
            "sesiones": """SELECT s.id,c.nombre caja,u.nombre cajero,s.apertura::date fecha,s.cierre,
                         CASE WHEN s.cierre IS NULL THEN 'Abierta' ELSE 'Cerrada' END estado
                         FROM sesiones s JOIN cajas c ON c.id=s.caja JOIN usuarios u ON u.id=s.usuario""",
            "conteos": """SELECT c.id,c.fecha::date fecha,d.nombre deposito,u.nombre usuario,
                         CASE WHEN c.anulado_en IS NOT NULL THEN 'Anulado'
                              WHEN c.aplicado IS NOT NULL THEN 'Aprobado' ELSE 'Pendiente' END estado
                         FROM conteos c JOIN depositos d ON d.id=c.deposito JOIN usuarios u ON u.id=c.usuario""",
            "vales": """SELECT v.id, v.numero, v.fecha_emision::date AS fecha,
                              CASE v.tipo
                                  WHEN 'compras_propios' THEN 'Compras propios'
                                  WHEN 'compras_terceros' THEN 'Compras de terceros'
                                  WHEN 'descuentos' THEN 'Descuentos'
                                  ELSE v.tipo END AS tipo,
                              v.estado, v.aprobado, v.anulado, v.beneficiario,
                              coalesce(c.nombre, '') AS cliente, m.codigo AS moneda, v.monto,
                              v.validez_hasta::date AS validez_hasta,
                              coalesce(d.numero_legal, d.numero::text, v.origen_numero_interno) AS factura_origen,
                              coalesce(cj.numero_legal, cj.numero::text) AS canje
                       FROM vales v
                       JOIN monedas m ON m.id=v.moneda
                       LEFT JOIN clientes c ON c.id=v.cliente
                       LEFT JOIN documentos d ON d.id=v.origen_documento
                       LEFT JOIN documentos cj ON cj.id=v.canje_documento""",
        }[section]
        if section == "vales":
            if not vales_schema_installed():
                abort(503, description="Ejecutá actualizar-vales-compras con el usuario dueño de la base.")
            query += " WHERE v.empresa_id=%s"
            params.append(g.user["empresa"])
            if not is_admin():
                query += " AND (v.sucursal=%s OR v.sucursal IS NULL)"
                params.append(g.user["sucursal"])
        if section == "sesiones" and not is_admin():
            query += " WHERE s.usuario=%s"
            params.append(g.user["id"])
        date_column = None if section in ("stock", "costos_articulos") else "fecha"
        facets = {
            "asientos_contables": [("estado","Estado"),("sucursal","Sucursal"),("tipo_transaccion","Transacción de origen")],
            "cierres_contables": [("tipo_transaccion", "Tipo de transacción")],
            "ordenes_venta": [("estado", "Estado")],
            "ordenes_compra": [("estado", "Estado")],
            "costos_articulos": [("tipo_costeo", "Método de costeo")],
            "stock": [("sucursal", "Sucursal"), ("deposito", "Depósito")],
            "movimientos_financieros": [("sucursal", "Sucursal"), ("tipo", "Tipo"), ("estado", "Estado")],
            "depositos_bancarios": [("sucursal", "Sucursal"), ("cuenta", "Cuenta bancaria"), ("moneda", "Moneda"), ("estado", "Estado")],
            "conciliaciones_bancarias": [("cuenta", "Cuenta bancaria"), ("moneda", "Moneda"), ("estado", "Estado")],
            "movimientos_stock": [("deposito", "Depósito"), ("concepto", "Movimiento")],
            "sesiones": [("caja", "Caja"), ("estado", "Estado")],
            "conteos": [("deposito", "Depósito"), ("estado", "Estado")],
            "vales": [("tipo", "Tipo"), ("estado", "Estado"), ("moneda", "Moneda")],
        }[section]
    else:
        abort(404)
    if not is_admin() and security_installed():
        scope_sql, scope_params = security_scope_filter(section,"scoped")
        query = f"SELECT scoped.* FROM ({query}) scoped WHERE {scope_sql}"
        params.extend(scope_params)
    options = {}
    for column, label in facets:
        if section == "chequeras":
            options[column] = (label, ["Sí", "No"])
            continue
        options[column] = (label, [row["valor"] for row in rows(
            f"SELECT DISTINCT t.{column} valor FROM ({query}) t ORDER BY valor", *params
        )])
    query_params = tuple(params)
    filters = ["(to_jsonb(t)-'id')::text ILIKE %s" if section in STOCK_TYPES else "t::text ILIKE %s"]
    params.append("%"+q+"%")
    if section == "stock":
        availability = request.args.get("existencia")
        if availability == "con":
            filters.append("t.cantidad > 0")
        elif availability == "sin":
            filters.append("t.cantidad = 0")
    if section in ("ventas","compras"):
        balance_filter = request.args.get("filtro_saldo")
        if balance_filter == "con":
            filters.append("t.saldo > 0")
        elif balance_filter == "sin":
            filters.append("t.saldo = 0 AND t.aprobado AND NOT t.anulado AND t.tipo_documento = 'Factura'")
    if date_column:
        for key, op in (("desde", ">="), ("hasta", "<=")):
            if request.args.get(key):
                filters.append(f"t.fecha {op} %s::date")
                params.append(date.fromisoformat(request.args[key]))
    for column, _ in facets:
        if section == "chequeras":
            value = request.args.get(column)
            if value in ("Sí", "No"):
                filters.append(f"t.{column}=%s")
                params.append(value == "Sí")
            continue
        if request.args.get(column):
            filters.append(f"t.{column}=%s")
            params.append(request.args[column])
    metadata = sql(f"SELECT * FROM ({query}) AS grid LIMIT 0", *query_params).description
    columns = {}
    active_filters = {}
    for col in metadata:
        key = col.name
        if section in STOCK_TYPES and key == "id":
            continue
        identifier = sql_composition.Identifier(key).as_string(g.db)
        kind = ("boolean" if col.type_code == 16 else "date" if col.type_code in (1082,1114,1184)
                else "number" if col.type_code in (20,21,23,700,701,1700) else "text")
        choices = {
            "text": (("contains","Contiene"),("starts","Empieza con"),("eq","Es igual a")),
            "number": (("eq","Es igual a"),("gte","Mayor o igual"),("lte","Menor o igual")),
            "date": (("eq","Es igual a"),("gte","Desde"),("lte","Hasta")),
            "boolean": (("eq","Es igual a"),),
        }[kind]
        columns[key] = (kind, choices)
        for suffix in ("", "_2"):
            op_key, value_key = f"op_{key}{suffix}", f"f_{key}{suffix}"
            value = request.args.get(value_key, "").strip()
            op = request.args.get(op_key, choices[0][0])
            if not value or len(value) > 300 or op not in dict(choices):
                continue
            if kind == "text":
                literal = value.replace("!", "!!").replace("%", "!%").replace("_", "!_")
                value_param = ("%" if op=="contains" else "") + literal + ("%" if op!="eq" else "")
                filters.append(f"t.{identifier}::text ILIKE %s ESCAPE '!'")
            elif kind == "boolean":
                if value not in ("true", "false"):
                    continue
                value_param = value == "true"
                filters.append(f"t.{identifier}=%s")
            else:
                try:
                    value_param = date.fromisoformat(value) if kind=="date" else Decimal(value)
                    if kind=="number" and not value_param.is_finite():
                        continue
                except (ValueError, InvalidOperation):
                    continue
                operator = {"eq":"=", "gte":">=", "lte":"<="}[op]
                date_cast = "::date" if kind=="date" else ""
                filters.append(f"t.{identifier}{date_cast} {operator} %s")
            params.append(value_param)
            active_filters.update({op_key:op,value_key:value})
    default_order = "numero" if section in STOCK_TYPES else "id"
    order_key = request.args.get("orden", default_order)
    order_dir = request.args.get("dir", "desc")
    if order_key not in columns or order_dir not in ("asc", "desc"):
        order_key, order_dir = default_order, "desc"
    sort_col = sql_composition.Identifier(order_key).as_string(g.db)
    ordering = f"t.{sort_col} {order_dir.upper()} NULLS LAST" + (",t.id DESC" if order_key!="id" else "")
    view_params = {k:v for k,v in request.args.items()
                   if k not in ("pagina","por","section","exportar","orden","dir")
                   and not k.startswith(("f_","op_"))}
    view_params.update(active_filters)
    if "orden" in request.args:
        view_params.update(orden=order_key, dir=order_dir)
    base = f"FROM ({query}) t WHERE " + " AND ".join(filters)
    column_labels = {"numero_cheque": "Número", "tipo_cheque": "Tipo", "fecha_emision": "Emisión",
                     "fecha_vencimiento": "Vencimiento"} if section == "cheques_clientes" else {}
    fmt = request.args.get("exportar")
    if fmt in ("xlsx", "pdf"):
        from exports import export_listing
        exported = ", ".join("t." + sql_composition.Identifier(key).as_string(g.db) for key in columns)
        result = sql(f"SELECT {exported} {base} ORDER BY {ordering}", *params)
        def export_places(key, record):
            if section == "costos_articulos" and key == "costo_actual":
                return precision_for("monedas", "PYG", 0)
            if key in ("total", "precio", "saldo", "importe", "monto") and record.get("moneda"):
                return precision_for("monedas", record["moneda"], 2)
            if key == "cantidad" and record.get("unidad"):
                return unit_places(record["unidad"])
            return None
        return export_listing(fmt, section, title, [column.name for column in result.description], result.fetchall(),
                              places=export_places, format_decimal=format_decimal, header_labels=column_labels)
    total = one(f"SELECT count(*) n {base}", *params)["n"]
    pages = max(1, (total+per-1)//per)
    page = min(page, pages)
    records = rows(f"SELECT * {base} ORDER BY {ordering} LIMIT %s OFFSET %s", *params, per,(page-1)*per)
    return render_template("list.html", section=section,title=title,records=records,total=total,
                           page=page,pages=pages,per=per,q=q,daterange=date_column,facets=options,
                           params=view_params,columns=columns,order_key=order_key,order_dir=order_dir,
                           active_filters=active_filters,column_labels=column_labels)


@app.get("/contabilidad/reportes/diario")
def journal_report():
    return accounting_movement_report()


@app.get("/contabilidad/reportes/mayor")
def ledger_report():
    return accounting_movement_report(ledger=True)


@app.get("/finanzas/reportes/mayor-bancos")
def bank_ledger_report():
    if not can_list("cuentas_bancarias"):
        abort(403)
    if "cuenta_contable" not in catalog_spec("cuentas_bancarias")[1].split():
        abort(404)
    return accounting_movement_report(ledger=True, bank=True)


ACCOUNTS_BALANCE_KINDS = {
    "cobrar": {
        "title": "Cuentas a Cobrar",
        "party": "cliente",
        "party_table": "clientes",
        "party_label": "Cliente",
        "section": "ventas",
        "report_key": "accounts_receivable",
    },
    "pagar": {
        "title": "Cuentas a Pagar",
        "party": "proveedor",
        "party_table": "proveedores",
        "party_label": "Proveedor",
        "section": "compras",
        "report_key": "accounts_payable",
    },
}


@app.get("/finanzas/reportes/cuentas-a-<kind>")
def accounts_balance_report(kind):
    """Cuentas a cobrar / a pagar: mismo estilo que Listado de Facturas de Venta."""
    from itertools import groupby
    from exports import export_listing

    spec = ACCOUNTS_BALANCE_KINDS.get(kind)
    if not spec:
        abort(404)
    if not can_list(spec["section"]):
        abort(403)
    party, party_table, party_label = spec["party"], spec["party_table"], spec["party_label"]
    receivable = kind == "cobrar"
    balance_sql = sales_listing_balance() if receivable else purchase_balance_expression()
    view = request.args.get("vista", "resumen")
    fmt = request.args.get("exportar")
    print_view = request.args.get("imprimir") == "1"
    if view not in ("resumen", "detalle") or fmt not in (None, "xlsx", "pdf", "csv"):
        abort(400)

    criteria = ["d.empresa_id=%s", "d.aprobado", "NOT d.anulado"]
    params = [g.user["empresa"]]
    if receivable:
        criteria.extend(["d.tipo='Venta'", "d.condicion IN ('Crédito','Cuotas')"])
    else:
        criteria.extend(["d.tipo='Compra'", "d.tipo_compra='Factura'"])
    branches = option_rows("sucursales")
    if not is_admin():
        criteria.append("d.sucursal=%s")
        params.append(g.user["sucursal"])
        branches = [row for row in branches if row["id"] == g.user["sucursal"]]
    party_options = option_rows(party_table)
    period_options = [
        ("documento", "Por fecha de documento"),
        ("vencimiento", "Por fecha de vencimiento"),
    ]
    period_filter = request.args.get("periodo", "documento") or "documento"
    if period_filter not in {code for code, _ in period_options}:
        abort(400)
    choices = {
        "periodo": ("Período", period_options),
        "sucursal": ("Sucursal", [(row["id"], row["nombre"]) for row in branches]),
        party: (party_label, [(row["id"], row["nombre"]) for row in party_options]),
        "condicion": ("Condición", [(v, v) for v in (("Crédito", "Cuotas") if receivable else ("Contado", "Crédito", "Cuotas"))]),
        "moneda": ("Moneda", [(row["id"], row["codigo"]) for row in rows("SELECT id,codigo FROM monedas ORDER BY codigo")]),
        "saldo": ("Saldo", [("con", "Con saldo"), ("sin", "Sin saldo")]),
    }
    filters = {"vista": view, "periodo": period_filter}
    dates = {key: date.fromisoformat(request.args[key]) for key in ("desde", "hasta") if request.args.get(key)}
    if "desde" in dates and "hasta" in dates and dates["desde"] > dates["hasta"]:
        raise ValueError("La fecha Desde debe ser anterior o igual a la fecha Hasta.")
    # Documento = emisión. Vencimiento = vencimiento de factura (o cuotas) / emisión si no hay.
    due_sql = "coalesce(d.vencimiento, d.emision)"
    date_column = "d.emision" if period_filter == "documento" else due_sql
    for key, operator in (("desde", ">="), ("hasta", "<=")):
        if key in dates:
            if period_filter == "vencimiento":
                criteria.append(
                    f"""(CASE WHEN EXISTS (
                            SELECT 1 FROM documento_vencimientos v WHERE v.documento=d.id
                         ) THEN EXISTS (
                            SELECT 1 FROM documento_vencimientos v
                            WHERE v.documento=d.id AND v.vencimiento {operator} %s
                         ) ELSE {due_sql} {operator} %s END)"""
                )
                params.extend([dates[key], dates[key]])
            else:
                criteria.append(f"{date_column} {operator} %s")
                params.append(dates[key])
            filters[key] = dates[key].isoformat()
    columns_by_filter = {
        "sucursal": "d.sucursal",
        party: f"d.{party}",
        "condicion": "d.condicion",
        "moneda": "d.moneda",
    }
    for key, (label, options) in choices.items():
        value = request.args.get(key, "") if key != "periodo" else period_filter
        if key == "periodo":
            filters[key] = value
            continue
        if not value:
            continue
        matches = {str(code): code for code, _ in options}
        if value not in matches:
            raise ValueError(f"Seleccioná un valor válido para {label}.")
        filters[key] = value
        if key == "saldo":
            operator = ">" if value == "con" else "="
            criteria.append(f"({balance_sql}) {operator} 0")
        else:
            criteria.append(f"{columns_by_filter[key]}=%s")
            params.append(matches[value])

    columns = {
        "id": "ID",
        "fecha": "Fecha de emisión",
        "vencimiento": "Vencimiento",
        "numero": "Número",
        party: party_label,
        "sucursal": "Sucursal",
        "condicion": "Condición",
        "moneda": "Moneda",
        "total": "Total",
        "aplicado": "Aplicado",
        "saldo": "Saldo",
    }
    select = f"""d.id, d.emision fecha, coalesce(d.vencimiento, d.emision) vencimiento,
                 coalesce(d.numero_legal, d.numero, d.id::text) numero,
                 p.nombre {party}, s.nombre sucursal, d.condicion, m.codigo moneda,
                 d.total, greatest(0, d.total - ({balance_sql})) aplicado, ({balance_sql}) saldo,
                 m.decimales decimales_moneda, d.timbrado"""
    joins = f"""FROM documentos d
                JOIN {party_table} p ON p.id=d.{party}
                JOIN sucursales s ON s.id=d.sucursal
                JOIN monedas m ON m.id=d.moneda"""
    ordering = "d.emision DESC, d.id DESC"
    if view == "detalle":
        columns = {key: columns[key] for key in ("fecha", "numero", party, "sucursal", "moneda", "total", "aplicado", "saldo")}
        unit_price = "costo_unitario" if not receivable else "precio_unitario"
        columns.update(
            codigo="Código",
            descripcion="Artículo",
            unidad="Unidad",
            cantidad="Cantidad",
            **{unit_price: "Costo unitario con IVA" if not receivable else "Precio unitario con IVA"},
            descuento="Descuento",
            iva="IVA (%)",
            importe="Importe de línea",
        )
        select += f""", l.codigo, l.descripcion, l.unidad, l.cantidad, l.precio {unit_price},
                      l.descuento, l.iva, l.total importe, coalesce(u.decimales, 3) decimales_unidad"""
        joins += """ LEFT JOIN documento_articulos l ON l.documento=d.id
                     LEFT JOIN unidades_medida u ON u.codigo=l.unidad AND u.empresa_id=d.empresa_id"""
        ordering += ", l.id"
    base = joins + " WHERE " + " AND ".join(criteria)
    statement = f"SELECT {select} {base} ORDER BY {ordering}"

    def places(key, record):
        if key in ("total", "aplicado", "saldo", "costo_unitario", "precio_unitario", "descuento", "importe"):
            return record["decimales_moneda"]
        if key == "cantidad":
            return record.get("decimales_unidad")
        return None

    if print_view:
        records = rows(statement, *params)
        invoices = []
        for _, grouped in groupby(records, key=lambda row: row["id"]):
            group = list(grouped)
            invoices.append((group[0], group))
        company = one("SELECT nombre FROM empresas WHERE id=%s", g.user["empresa"])
        applied_filters = [
            (label, dict((str(code), name) for code, name in options)[filters[key]])
            for key, (label, options) in choices.items()
            if key in filters
        ]
        return render_template(
            "accounts_balance_print.html",
            title=spec["title"],
            purchase=not receivable,
            party_label=party_label,
            view=view,
            endpoint="accounts_balance_report",
            filters=dict(kind=kind, **filters),
            applied_filters=applied_filters,
            invoices=invoices,
            places=places,
            company=company,
            today=date.today(),
        )
    if fmt:
        label = "Detalle" if view == "detalle" else "Resumen"
        return export_listing(
            fmt,
            f"cuentas_a_{kind}_{view}",
            f"{spec['title']} · {label}",
            list(columns),
            rows(statement, *params),
            places,
            format_decimal,
            header_labels=columns,
        )
    return render_template(
        "invoice_report.html",
        endpoint="accounts_balance_report",
        report_route={"kind": kind},
        title=spec["title"],
        choices=choices,
        filters=filters,
        required_filters=["periodo"],
    )


def accounting_movement_report(ledger=False, bank=False):
    if not can_list("asientos_contables"):
        abort(403)
    company = required(one("SELECT nombre FROM empresas WHERE id=%s",g.user["empresa"]), "Empresa inexistente.")
    currencies = required(journal_currencies(g.user["empresa"],None), "Configurá las dos monedas contables.")
    today = date.today()
    bases = [(key, currencies[key]) for key in ("principal", "secundaria")]
    if bank:
        bases.insert(0, ("original", "Moneda de la cuenta bancaria"))
    base = request.args.get("base", bases[0][0])
    if base not in dict(bases):
        abort(400)
    try:
        start = date.fromisoformat(request.args.get("desde") or today.replace(day=1).isoformat())
        end = date.fromisoformat(request.args.get("hasta") or today.isoformat())
    except ValueError:
        abort(400, description="Ingresá fechas válidas.")
    if start>end:
        abort(400, description="Desde debe ser anterior o igual a Hasta.")
    branches = option_rows("sucursales")
    origins = rows("SELECT codigo,nombre FROM registros_transaccionales ORDER BY nombre,codigo")
    branch_filter = request.args.get("sucursal","")
    origin_filter = request.args.get("origen","")
    if branch_filter and branch_filter not in {str(branch["id"]) for branch in branches}:
        abort(400)
    if origin_filter and origin_filter not in {origin["codigo"] for origin in origins}:
        abort(400)
    account_key = "cuenta_bancaria" if bank else "cuenta"
    accounts = rows("""SELECT cb.id, cb.cuenta_contable, cb.moneda, m.codigo AS moneda_codigo,
            m.decimales, b.nombre || ' · ' || cb.nombre || ' · ' ||
            cb.numero_cuenta || ' · ' || m.codigo AS nombre
        FROM cuentas_bancarias cb JOIN bancos b ON b.id=cb.banco
        JOIN monedas m ON m.id=cb.moneda
        WHERE cb.empresa_id=%s AND cb.cuenta_contable IS NOT NULL
        ORDER BY b.nombre,cb.nombre,cb.numero_cuenta,cb.id""", g.user["empresa"]) if bank else account_option_rows("a.imputable")
    selected = {str(account["id"]): account for account in accounts}
    account_filter = request.args.get(account_key, "")
    if account_filter and account_filter not in selected:
        abort(400)
    journal_aux = not ledger and not bank
    auxiliary_types = {}
    auxiliaries = []
    aux_type_filter = ""
    auxiliary_filter = ""
    if journal_aux:
        auxiliary_types = JOURNAL_AUXILIARIES if "articulo" in journal_storage_columns() else {
            key: value for key, value in JOURNAL_AUXILIARIES.items() if key != "articulo"
        }
        aux_type_filter = request.args.get("tipo_auxiliar", "")
        if aux_type_filter and aux_type_filter not in auxiliary_types:
            abort(400)
        if aux_type_filter:
            label, table = auxiliary_types[aux_type_filter]
            code_sql = "x.codigo" if aux_type_filter == "articulo" else "coalesce(nullif(x.documento, ''), x.id::text)"
            auxiliaries = rows(
                f"""SELECT x.id, {code_sql} || ' · ' || x.nombre AS nombre
                    FROM {table} x
                    WHERE x.empresa_id=%s
                    ORDER BY {code_sql}, x.nombre, x.id""",
                g.user["empresa"],
            )
        auxiliary_filter = request.args.get("auxiliar", "") if aux_type_filter else ""
        if auxiliary_filter and auxiliary_filter not in {str(row["id"]) for row in auxiliaries}:
            abort(400)
    title = "Mayor de Bancos" if bank else "Libro Mayor" if ledger else "Libro Diario"
    endpoint = "bank_ledger_report" if bank else "ledger_report" if ledger else "journal_report"
    view = request.args.get("vista","detalle")
    if ledger and view not in ("detalle","resumen"):
        abort(400)
    filters = dict(desde=start.isoformat(),hasta=end.isoformat(),base=base,sucursal=branch_filter,origen=origin_filter,**{account_key: account_filter})
    if journal_aux:
        filters.update(tipo_auxiliar=aux_type_filter, auxiliar=auxiliary_filter)
    if ledger:
        filters["vista"] = view
    if request.args.get("imprimir")!="1":
        choices = {
            account_key: ("Cuenta bancaria" if bank else "Cuenta", [(account["id"], account["nombre"]) for account in accounts]),
            "sucursal": ("Sucursal", [(branch["id"], branch["nombre"]) for branch in branches]),
            "origen": ("Transacción de origen", [(origin["codigo"], origin["nombre"]) for origin in origins]),
        }
        if journal_aux:
            choices["tipo_auxiliar"] = (
                "Tipo auxiliar",
                [(key, label) for key, (label, _table) in auxiliary_types.items()],
            )
            choices["auxiliar"] = (
                "Auxiliar",
                [(row["id"], row["nombre"]) for row in auxiliaries],
            )
        return render_template("invoice_report.html",title=title,endpoint=endpoint,filters=filters,
            journal_report=True,ledger_report=ledger,journal_aux_filters=journal_aux,choices=choices,journal_bases=bases)

    date_filter = "d.fecha <= %s" if ledger else "d.fecha BETWEEN %s AND %s"
    # Diario y Mayor: el filtro de cuenta limita partidas (no el asiento completo).
    account_criteria = "p.cuenta=%s"
    order = "a.codigo,a.id,d.fecha,d.numero,d.id,p.linea" if ledger else "d.fecha,d.numero,d.id,p.linea"
    amount_base = "principal" if base == "original" else base
    bank_accounts = {account["cuenta_contable"]: account for account in accounts} if bank else {}
    account_ids = ([selected[account_filter]["cuenta_contable"]] if account_filter
                   else list(bank_accounts)) if bank else None
    currency_id = currencies["moneda_" + amount_base] if base != "original" else None
    account_value = account_filter or None if not bank else None
    aux_type_value = aux_type_filter or None if journal_aux else None
    auxiliary_value = int(auxiliary_filter) if journal_aux and auxiliary_filter else None
    lines = rows(f"""SELECT d.id,d.numero,d.fecha,d.comentario,s.nombre AS sucursal,s.codigo AS sucursal_codigo,
            t.nombre AS origen,d.numero_origen,p.comentario AS concepto,a.id AS cuenta,a.codigo,a.nombre,
            p.debe_{amount_base} AS debe,p.haber_{amount_base} AS haber,
            d.moneda_principal,d.moneda_secundaria,d.moneda_origen,d.tasa_origen,d.tasa_secundaria,
            d.transaccion_origen
        FROM asientos_contables d
        JOIN asiento_partidas p ON (p.empresa_id,p.asiento)=(d.empresa_id,d.id)
        JOIN cuentas_contables a ON (a.empresa_id,a.id)=(p.empresa_id,p.cuenta)
        JOIN sucursales s ON (s.empresa,s.id)=(d.empresa_id,d.sucursal)
        JOIN registros_transaccionales t ON t.codigo=d.transaccion_origen
        WHERE d.empresa_id=%s AND d.estado IN ('aprobado','registrado') AND {date_filter}
          AND (%s::bigint IS NULL OR d.moneda_{amount_base}=%s) AND (%s::bigint IS NULL OR d.sucursal=%s)
          AND (%s::text IS NULL OR d.transaccion_origen=%s)
          AND (%s::bigint IS NULL OR {account_criteria})
          AND (%s::bigint[] IS NULL OR p.cuenta=ANY(%s::bigint[]))
          AND (%s::text IS NULL OR p.tipo_auxiliar=%s)
          AND (%s::bigint IS NULL OR p.auxiliar=%s)
        ORDER BY {order}""",
        g.user["empresa"],*((end,) if ledger else (start,end)),
        currency_id,currency_id,branch_filter or None,branch_filter or None,
        origin_filter or None,origin_filter or None,account_value,account_value,account_ids,account_ids,
        aux_type_value, aux_type_value, auxiliary_value, auxiliary_value)
    if ledger:
        precision = currencies["dec_" + amount_base]
        if bank:
            for line in lines:
                account = bank_accounts[line["cuenta"]]
                line["nombre"] = account["nombre"]
                if base == "original":
                    convert_bank_ledger_line(line, account)
        groups = ledger_report_groups(lines, start, view)
        for group in groups:
            if base == "original":
                account = bank_accounts[group["cuenta"]]
                group.update(currency=account["moneda_codigo"], precision=account["decimales"])
        return render_template("ledger_report_print.html", title=title, groups=groups, endpoint=endpoint,
            bank=bank, filters=filters,start=start,end=end,company=company["nombre"],currency=dict(bases)[base],
            precision=precision,printed=one("SELECT localtimestamp AS hora")["hora"])
    pages = journal_report_pages(lines)
    aux_type_label = auxiliary_types.get(aux_type_filter, (None,))[0] if journal_aux and aux_type_filter else None
    auxiliary_label = next((row["nombre"] for row in auxiliaries if str(row["id"]) == auxiliary_filter), None) if journal_aux else None
    return render_template("journal_report_print.html",title=title,pages=pages,filters=filters,start=start,end=end,
        company=company["nombre"],currency=currencies[base],precision=currencies["dec_"+base],
        account_label=next((account["nombre"] for account in accounts if str(account["id"])==account_filter),None),
        aux_type_label=aux_type_label, auxiliary_label=auxiliary_label,
        printed=one("SELECT localtimestamp AS hora")["hora"])


def convert_bank_ledger_line(line, account):
    currency = account["moneda"]
    if currency == line["moneda_principal"]:
        return
    if currency == line["moneda_origen"]:
        rate = line["tasa_origen"]
    elif currency == line["moneda_secundaria"]:
        rate = line["tasa_secundaria"]
    else:
        rate = None
    if not rate and line["transaccion_origen"] == "CD":
        exchange = one("""SELECT c.recibido
            FROM cambios_divisas c
            JOIN tipos_pago p ON p.id=c.forma_recibe
            WHERE c.empresa=%s AND c.id=%s AND c.moneda_recibe=%s
              AND p.cuenta_forma_pago=%s AND c.valor_local=%s""",
            g.user["empresa"], line["numero_origen"], currency, line["cuenta"],
            line["debe"] + line["haber"])
        if exchange and bool(line["debe"]) != bool(line["haber"]):
            key = "debe" if line["debe"] else "haber"
            line[key] = rounded(exchange["recibido"], account["decimales"])
            return
    if not rate or rate <= 0:
        if line["debe"] or line["haber"]:
            raise ValueError(
                f"El asiento {line['numero']} del {line['fecha']:%d/%m/%Y} "
                f"no tiene una tasa histórica para {account['moneda_codigo']} "
                f"en la cuenta {account['nombre']}.")
        return
    for key in ("debe", "haber"):
        line[key] = rounded(line[key] / rate, account["decimales"])


def ledger_report_groups(lines, start, view):
    from itertools import groupby

    groups = []
    for _, account in groupby(lines,key=lambda row: row["cuenta"]):
        entries = list(account)
        opening = sum((row["debe"]-row["haber"] for row in entries if row["fecha"]<start),Decimal(0))
        movements = [row for row in entries if row["fecha"]>=start]
        if not movements and not opening:
            continue
        if view=="resumen":
            movements = [dict(fecha=day,debe=sum(row["debe"] for row in records),
                haber=sum(row["haber"] for row in records),concepto="Movimientos del día")
                for day, batch in groupby(movements,key=lambda row: row["fecha"]) for records in [list(batch)]]
        balance = opening
        detail = []
        for row in movements:
            balance += row["debe"]-row["haber"]
            detail.append(dict(row,saldo=balance))
        groups.append(dict(cuenta=entries[0]["cuenta"],codigo=entries[0]["codigo"],nombre=entries[0]["nombre"],opening=opening,
            movements=detail,debe=sum(row["debe"] for row in detail),haber=sum(row["haber"] for row in detail),saldo=balance))
    return groups


def journal_report_pages(lines):
    from itertools import groupby
    from textwrap import wrap

    pages = []
    total = [Decimal(0),Decimal(0)]

    def new_page():
        page = {"incoming":tuple(total),"outgoing":tuple(total),"rows":[],"units":0}
        pages.append(page)
        return page

    page = new_page()
    page_limit = 49
    for _, group in groupby(lines,key=lambda row: row["id"]):
        parts = list(group)
        header = parts[0]
        label = " · ".join(str(value) for value in (header["origen"],header["numero_origen"],
            header["sucursal_codigo"],header["sucursal"],header["comentario"]) if value)
        heading_units = max(1,len(wrap(label,115)))
        weights = [max(1,len(wrap(row["nombre"],42)),len(wrap(row["concepto"] or "",42))) for row in parts]
        if page["units"] and page["units"]+heading_units+weights[0]+int(len(parts)==1)>page_limit:
            page = new_page()
        page["rows"].append(("asiento",dict(header,label=label,continuation=False)))
        page["units"] += heading_units
        subtotal = [Decimal(0),Decimal(0)]
        for position, (row,weight) in enumerate(zip(parts,weights),1):
            if position>1 and page["units"]+weight+int(position==len(parts))>page_limit:
                page = new_page()
                page["rows"].append(("asiento",dict(header,label=label,continuation=True)))
                page["units"] += heading_units
            page["rows"].append(("partida",row))
            page["units"] += weight
            for index,key in enumerate(("debe","haber")):
                total[index] += row[key]
                subtotal[index] += row[key]
            page["outgoing"] = tuple(total)
        page["rows"].append(("sumas",dict(zip(("debe","haber"),subtotal))))
        page["units"] += 1
    return pages


@app.get("/compras/reportes/facturas")
def purchase_invoice_report():
    return invoice_listing_report("compras")


@app.get("/ventas/reportes/facturas")
def sale_invoice_report():
    return invoice_listing_report("ventas")


@app.get("/contabilidad/reportes/marangatu")
def marangatu_report():
    from marangatu import build_import_row, zip_import_rows

    administrator()
    if not g.get("multi_company"):
        abort(404)
    kind = request.args.get("tipo","compras")
    if kind not in ("compras","ventas") or not can_list(kind):
        abort(403)
    purchase = kind == "compras"
    period = request.args.get("periodo",date.today().strftime("%Y-%m"))
    taxes = tuple(request.args.get(key,"") for key in ("iva","ire","irp"))
    identifier = request.args.get("identificador","").strip().upper()
    batch = request.args.get("lote",1,type=int)
    if not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])",period) or not 1 <= batch:
        abort(400, description="Revisá el período fiscal y el lote.")
    start = date.fromisoformat(period+"-01")
    if not date(2021,1,1) <= start <= date(9998,12,1):
        abort(400,description="Seleccioná un período a partir de enero de 2021.")
    end = (start.replace(day=28) + timedelta(days=4)).replace(day=1)
    action = request.args.get("accion")
    records, batch_count, errors = [],0,[]
    ready = False
    if action in ("revisar","descargar"):
        if any(value not in ("S","N") for value in taxes) or "S" not in taxes:
            errors.append("Elegí Sí o No para cada impuesto e imputá al menos a uno.")
        if not re.fullmatch(r"[A-Z0-9]{5}",identifier):
            errors.append("Ingresá un identificador único de cinco letras o números para el lote.")
        company = one("SELECT ruc FROM empresas WHERE id=%s",g.user["empresa"])
        ruc = (company["ruc"] or "").strip()
        if not re.fullmatch(r"[0-9]{1,19}(?:-[0-9])?",ruc):
            errors.append("Revisá el RUC registrado en Empresa.")
        party = "proveedores" if purchase else "clientes"
        foreign_key = "proveedor" if purchase else "cliente"
        identification = "'RUC'" if purchase else "coalesce(d.copia_ticket->'cliente'->>'tipo_documento',p.tipo_documento)"
        document = "p.documento" if purchase else "coalesce(d.copia_ticket->'cliente'->>'documento',p.documento)"
        name = "p.nombre" if purchase else "coalesce(d.copia_ticket->'cliente'->>'nombre',p.nombre,'Consumidor final')"
        doc_type = "d.tipo_compra" if purchase else "CASE WHEN d.tipo='Venta' THEN 'Factura' ELSE d.tipo END"
        mode = "d.tipo_emision_comprobante" if purchase else """CASE WHEN d.sifen_cdc IS NOT NULL THEN 'Electrónico'
            ELSE d.copia_ticket->'datos_fiscales'->>'venta_modalidad_fiscal' END"""
        supported = ["Compra"] if purchase else ["Venta","Nota de crédito"] if can_list("notas") else ["Venta"]
        candidates = rows(f"""SELECT d.id,d.emision,d.total,d.condicion,m.codigo AS moneda,d.timbrado,
            coalesce(d.numero_legal,d.numero) AS numero,{doc_type} AS tipo,
            {identification} AS identificacion,{document} AS documento,{name} AS tercero,
            d.cliente IS NULL AND ({document}) IS NULL AS consumidor_final,{mode} AS modalidad,
            CASE WHEN o.tipo=%s AND o.aprobado AND NOT o.anulado THEN coalesce(o.numero_legal,o.numero) END AS numero_origen,
            CASE WHEN o.tipo=%s AND o.aprobado AND NOT o.anulado THEN o.timbrado END AS timbrado_origen,
            coalesce(sum(l.total) FILTER (WHERE l.iva=10),0) AS gravado10,
            coalesce(sum(l.total) FILTER (WHERE l.iva=5),0) AS gravado5,
            coalesce(sum(l.total) FILTER (WHERE l.iva=0),0) AS exento
            FROM documentos d JOIN monedas m ON m.id=d.moneda
            LEFT JOIN {party} p ON p.id=d.{foreign_key}
            LEFT JOIN documentos o ON o.id=d.origen
            LEFT JOIN documento_articulos l ON l.documento=d.id
            WHERE d.empresa_id=%s AND d.tipo=ANY(%s) AND d.emision >= %s AND d.emision < %s
                AND d.aprobado AND NOT d.anulado
            GROUP BY d.id,m.id,p.id,o.id ORDER BY d.emision,d.id""",
            supported[0],supported[0],g.user["empresa"],supported,start,end)
        eligible = [row for row in candidates if row["modalidad"] not in ("Virtual","Electrónico","sifen")]
        skipped = len(candidates)-len(eligible)
        batch_count = (len(eligible)+4999)//5000
        records = eligible[(batch-1)*5000:batch*5000]
        entries = []
        for row in records:
            try:
                if row["modalidad"] not in ("Manual","preimpresa","autoimpresor"):
                    raise ValueError("No consta la modalidad de emisión.")
                entries.append(build_import_row(row,purchase,taxes))
            except ValueError as error:
                row["error"] = str(error)
        ready = bool(records) and not errors and len(entries)==len(records)
        if action=="descargar" and ready:
            stem = f"{ruc.split('-')[0]}_REG_{start:%m%Y}_{identifier}"
            response = make_response(zip_import_rows(stem,entries))
            response.headers["Content-Type"] = "application/zip"
            response.headers["Content-Disposition"] = f'attachment; filename="{stem}.zip"'
            response.headers["Cache-Control"] = "no-store"
            return response
    else:
        skipped = 0
    return render_template("marangatu.html",title="Registro de Comprobantes (Marangatu)",kind=kind,period=period,
        taxes=taxes,identifier=identifier,batch=batch,batch_count=batch_count,action=action,records=records,
        errors=errors,ready=ready,skipped=skipped)


@app.get("/<any(compras,ventas):section>/reportes/libro-iva")
def vat_book(section):
    if not can_list(section):
        abort(403)
    purchase = section=="compras"
    title = "Libro Compras IVA" if purchase else "Libro Ventas IVA"
    today = date.today()
    start = date.fromisoformat(request.args.get("desde") or today.replace(day=1).isoformat())
    end = date.fromisoformat(request.args.get("hasta") or today.isoformat())
    if start>end:
        abort(400,description="Desde debe ser anterior o igual a Hasta.")
    filters = dict(desde=start.isoformat(),hasta=end.isoformat())
    if request.args.get("imprimir")!="1":
        return render_template("vat_book_filters.html",title=title,section=section,filters=filters)

    party = "proveedor" if purchase else "cliente"
    table = "proveedores" if purchase else "clientes"
    document_type = "d.tipo_compra" if purchase else "CASE WHEN d.tipo='Venta' THEN 'Factura' ELSE d.tipo END"
    identity = "p.documento" if purchase else "coalesce(d.copia_ticket->'cliente'->>'documento',p.documento)"
    name = "p.nombre" if purchase else "coalesce(d.copia_ticket->'cliente'->>'nombre',p.nombre,'Consumidor final')"
    document_types = ["Compra"] if purchase else ["Venta","Nota de crédito"] if can_list("notas") else ["Venta"]
    records = rows(f"""SELECT d.id,d.emision,d.total,
        m.codigo moneda_codigo,m.decimales,d.timbrado,coalesce(d.numero_legal,d.numero) numero,
        {identity} documento,{name} tercero,{document_type} tipo,
        coalesce(sum(l.total) FILTER(WHERE l.iva=0),0) exento,
        coalesce(sum(l.total-l.importe_iva) FILTER(WHERE l.iva=5),0) base5,
        coalesce(sum(l.importe_iva) FILTER(WHERE l.iva=5),0) iva5,
        coalesce(sum(l.total-l.importe_iva) FILTER(WHERE l.iva=10),0) base10,
        coalesce(sum(l.importe_iva) FILTER(WHERE l.iva=10),0) iva10
        FROM documentos d JOIN monedas m ON m.id=d.moneda
        LEFT JOIN {table} p ON p.id=d.{party}
        LEFT JOIN documento_articulos l ON l.documento=d.id
        WHERE d.tipo=ANY(%s) AND d.emision BETWEEN %s AND %s AND d.aprobado AND NOT d.anulado
          AND (%s OR d.sucursal=%s)
        GROUP BY d.id,m.id,p.id ORDER BY d.emision,d.id""",
        document_types,start,end,is_admin(),g.user["sucursal"])
    grouped = {}
    columns = ("base10","iva10","base5","iva5","exento","total")
    for record in records:
        if sum(record[key] for key in columns[:-1]) != record["total"]:
            raise ValueError(f"El desglose de IVA del comprobante {record['numero'] or record['id']} no coincide con su total.")
        sign = -1 if record["tipo"]=="Nota de crédito" else 1
        group = grouped.setdefault(record["moneda_codigo"],dict(places=record["decimales"],records=[],totals=dict.fromkeys(columns,0)))
        line = {**record,**{key:record[key]*sign for key in columns}}
        group["records"].append(line)
        for key in columns:
            group["totals"][key] += line[key]
    return render_template("vat_book_print.html",title=title,section=section,filters=filters,
        company=g.user["empresa_nombre"],grouped=grouped,columns=columns)


def invoice_listing_report(section):
    if not can_list(section):
        abort(403)
    purchase = section == "compras"
    title = f"Listado de Factura de {'Compras' if purchase else 'Ventas'}"
    endpoint = "purchase_invoice_report" if purchase else "sale_invoice_report"
    party = "proveedor" if purchase else "cliente"
    party_label = "Proveedor" if purchase else "Cliente"
    type_sql = "d.tipo_compra" if purchase else "CASE WHEN d.tipo='Venta' THEN 'Factura' ELSE d.tipo END"
    balance_sql = purchase_balance_expression() if purchase else SALES_REPORT_BALANCE_SQL
    view = request.args.get("vista", "resumen")
    fmt = request.args.get("exportar")
    print_view = request.args.get("imprimir") == "1"
    if view not in ("resumen", "detalle") or fmt not in (None, "xlsx", "pdf", "csv"):
        abort(400)

    if purchase:
        criteria = ["d.tipo='Compra'"]
    elif can_list("notas"):
        criteria = ["d.tipo IN ('Venta','Nota de crédito')"]
    else:
        criteria = ["d.tipo='Venta'"]
    params = []
    branches = option_rows("sucursales")
    if not is_admin():
        criteria.append("d.sucursal=%s")
        params.append(g.user["sucursal"])
        branches = [row for row in branches if row["id"] == g.user["sucursal"]]
    if purchase or is_admin():
        party_options = option_rows("proveedores" if purchase else "clientes")
    else:
        party_options = rows("""SELECT c.id,c.nombre FROM clientes c WHERE EXISTS (
            SELECT 1 FROM documentos d WHERE d.cliente=c.id AND d.tipo='Venta' AND d.sucursal=%s
        ) ORDER BY c.nombre,c.id""", g.user["sucursal"])
    parties = [(r["id"], r["nombre"]) for r in party_options]
    if not purchase:
        parties.insert(0, ("consumidor_final", "Consumidor final (sin cliente asignado)"))
    document_types = ("Factura", "Nota de crédito") if purchase or can_list("notas") else ("Factura",)
    choices = {
        "sucursal": ("Sucursal", [(r["id"], r["nombre"]) for r in branches]),
        party: (party_label, parties),
        "condicion": ("Condición", [(v, v) for v in ("Contado", "Crédito", "Cuotas")]),
        "moneda": ("Moneda", [(r["id"], r["codigo"]) for r in rows("SELECT id,codigo FROM monedas ORDER BY codigo")]),
        "tipo_documento": ("Tipo de documento", [(v, v) for v in document_types]),
        "saldo": ("Saldo", [("con", "Con saldo"), ("sin", "Sin saldo")]),
    }
    filters = {"vista": view}
    dates = {key: date.fromisoformat(request.args[key]) for key in ("desde", "hasta") if request.args.get(key)}
    if "desde" in dates and "hasta" in dates and dates["desde"] > dates["hasta"]:
        raise ValueError("La fecha Desde debe ser anterior o igual a la fecha Hasta.")
    for key, operator in (("desde", ">="), ("hasta", "<=")):
        if key in dates:
            criteria.append(f"d.emision {operator} %s")
            params.append(dates[key])
            filters[key] = dates[key].isoformat()
    columns_by_filter = {
        "sucursal": "d.sucursal", party: f"d.{party}", "condicion": "d.condicion",
        "moneda": "d.moneda", "tipo_documento": type_sql,
    }
    for key, (label, options) in choices.items():
        value = request.args.get(key, "")
        if not value:
            continue
        matches = {str(code): code for code, _ in options}
        if value not in matches:
            raise ValueError(f"Seleccioná un valor válido para {label}.")
        filters[key] = value
        if key == "saldo":
            operator = ">" if value == "con" else "="
            criteria.append(f"({balance_sql}) {operator} 0")
        elif key == "cliente" and value == "consumidor_final":
            criteria.append("d.cliente IS NULL")
        else:
            criteria.append(f"{columns_by_filter[key]}=%s")
            params.append(matches[value])

    columns = {
        "id": "ID", "fecha": "Fecha de emisión", "numero": "Número", party: party_label,
        "sucursal": "Sucursal", "condicion": "Condición", "moneda": "Moneda",
        "tipo_documento": "Tipo de documento", "aprobado": "Aprob.", "anulado": "Anul.",
        "total": "Total", "saldo": "Saldo",
    }
    party_table = "proveedores" if purchase else "clientes"
    party_name = "coalesce(p.nombre,'')" if purchase else (
        "coalesce(d.copia_ticket->'cliente'->>'nombre',p.nombre,'Consumidor final')"
    )
    joins = f"""FROM documentos d LEFT JOIN {party_table} p ON p.id=d.{party}
                JOIN sucursales s ON s.id=d.sucursal JOIN monedas m ON m.id=d.moneda"""
    select = f"""d.id,d.emision fecha,coalesce(d.numero_legal,d.numero,d.id::text) numero,
                 {party_name} {party},s.nombre sucursal,d.condicion,m.codigo moneda,
                 {type_sql} tipo_documento,d.aprobado,d.anulado,d.total,{balance_sql} saldo,
                 m.decimales decimales_moneda"""
    if print_view:
        order_column = "d.orden_compra" if purchase else "d.orden_venta"
        movement_key = "factura_compra" if purchase else "factura_venta"
        movement_type = "Entrada" if purchase else "Salida"
        select += f""",d.fecha::date fecha_registro,d.timbrado,{order_column} orden,
                       referencia.numero movimiento,referencia.estado estado_movimiento,
                       coalesce((SELECT sum(iva.importe_iva) FROM documento_articulos iva
                                 WHERE iva.documento=d.id),0) iva_documento"""
        joins += f""" LEFT JOIN LATERAL (
            SELECT coalesce(ds.numero_tipo,ds.id) numero,
                   CASE WHEN ds.aprobado THEN 'Aprobado' ELSE 'Pendiente' END estado
            FROM documentos_stock ds WHERE ds.{movement_key}=d.id AND ds.tipo='{movement_type}' AND NOT ds.anulado
            ORDER BY ds.aprobado DESC,ds.id DESC LIMIT 1
        ) referencia ON true"""
    ordering = "d.emision DESC,d.id DESC"
    if view == "detalle":
        columns = {key: columns[key] for key in ("fecha", "numero", party, "sucursal", "moneda", "tipo_documento")}
        unit_price = "costo_unitario" if purchase else "precio_unitario"
        columns.update(codigo="Código", descripcion="Artículo", unidad="Unidad", cantidad="Cantidad",
                       **{unit_price: "Costo unitario con IVA" if purchase else "Precio unitario con IVA"},
                       descuento="Descuento", iva="IVA (%)", importe="Importe de línea")
        select += f""",l.codigo,l.descripcion,l.unidad,l.cantidad,l.precio {unit_price},l.descuento,l.iva,l.total importe,
                     coalesce(u.decimales,3) decimales_unidad"""
        joins += """ LEFT JOIN documento_articulos l ON l.documento=d.id
                      LEFT JOIN unidades_medida u ON u.codigo=l.unidad AND u.empresa_id=d.empresa_id"""
        ordering += ",l.id"
    base = joins + " WHERE " + " AND ".join(criteria)

    def places(key, record):
        if key in ("total", "saldo", "costo_unitario", "precio_unitario", "descuento", "importe"):
            return record["decimales_moneda"]
        if key == "cantidad":
            return record["decimales_unidad"]
        return None

    statement = f"SELECT {select} {base} ORDER BY {ordering}"
    if print_view:
        from itertools import groupby

        records = rows(statement, *params)
        invoices = []
        for _, grouped in groupby(records, key=lambda row: row["id"]):
            group = list(grouped)
            invoices.append((group[0], group))
        company = one("SELECT nombre FROM empresas WHERE id=%s", g.user["empresa"])
        applied_filters = [(label, dict((str(code), name) for code, name in options)[filters[key]])
                           for key, (label, options) in choices.items() if key in filters]
        return render_template("invoice_report_print.html", title=title, purchase=purchase, view=view,
                               endpoint=endpoint, filters=filters, applied_filters=applied_filters,
                               invoices=invoices, places=places, company=company, today=date.today())
    if fmt:
        from exports import export_listing
        label = "Detalle" if view == "detalle" else "Resumen"
        return export_listing(fmt, f"facturas_{section}_{view}", f"{title} · {label}", list(columns),
                              rows(statement, *params), places, format_decimal, header_labels=columns)

    return render_template("invoice_report.html", endpoint=endpoint, title=title, choices=choices, filters=filters)


def payment_count_for_shift(shift, payment_type, currency):
    lock_session(shift)
    payment = required(one("""SELECT t.medio FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
        WHERE t.id=%s AND t.moneda=%s AND t.activo AND m.activo""", payment_type, currency),
        "El tipo de pago debe estar activo y usar la moneda del documento.")
    sql("""INSERT INTO arqueos(sesion,medio,tipo_pago,fondo) VALUES (%s,%s,%s,0)
        ON CONFLICT (sesion,tipo_pago) DO NOTHING""", shift,payment["medio"],payment_type)
    return one("SELECT id FROM arqueos WHERE sesion=%s AND tipo_pago=%s", shift,payment_type)


def lock_session(sid):
    box = require_box(lock=True)
    info = required(one("""SELECT s.*, t.sucursal,t.papel,t.impresora,"""
                         + ("t.modelo_documento,t.modo_impresion," if computer_print_model_installed() else "")
                         + ("t.mostrar_comprobante," if computer_show_receipt_installed() else "")
                         + ("t.pagina_codigo_ticket," if computer_ticket_codepage_installed() else "")
                         + """c.codigo,c.punto_expedicion
                         FROM sesiones s JOIN cajas c ON c.id=s.caja JOIN computadoras t ON t.id=c.computadora
                         WHERE s.id=%s FOR UPDATE OF s""", sid), "Seleccioná una sesión de caja.")
    if info["caja"] != box["id"] or info["sucursal"] != g.user["sucursal"]:
        raise ValueError("El turno no pertenece a la caja asignada a este navegador.")
    if not is_admin() and g.user["id"] != info["usuario"]:
        abort(403)
    if info["cierre"]:
        raise ValueError("La caja ya está cerrada.")
    return info


@app.route("/caja/abrir", methods=["GET","POST"])
def opening():
    if not g.box:
        return redirect(url_for("configure_box")) if request.method == "GET" else abort(403)
    if request.method == "POST":
        caja = require_box(lock=True)
        funds = money(field("fondo") or "0",caja["decimales_moneda_local"])
        means = rows("""SELECT t.id,t.medio,m.efectivo,c.codigo FROM tipos_pago t
            JOIN medios_pago m ON m.id=t.medio JOIN monedas c ON c.id=t.moneda
            LEFT JOIN medios_sucursal ms ON ms.medio=m.id AND ms.sucursal=%s
            WHERE t.activo AND m.activo AND c.id=ANY(%s::bigint[])
              AND coalesce(ms.habilitado,NOT EXISTS(SELECT 1 FROM medios_sucursal WHERE sucursal=%s))
            ORDER BY t.id FOR SHARE OF t""", caja["sucursal"], enabled_currency_ids(), caja["sucursal"])
        cash = next((m["id"] for m in means if m["efectivo"] and m["codigo"]==caja["moneda_local"]),None)
        if not means or (funds and cash is None):
            raise ValueError("Configurá tipos de pago para la sucursal y un tipo de efectivo en la moneda local para el fondo.")
        sid = one("INSERT INTO sesiones(caja,usuario,creado_en,creado_por) VALUES (%s,%s,now(),%s) RETURNING id", caja["id"],g.user["id"],g.user["usuario"])["id"]
        for m in means:
            sql("INSERT INTO arqueos(sesion,medio,tipo_pago,fondo) VALUES (%s,%s,%s,%s)",
                sid,m["medio"],m["id"],funds if m["id"] == cash else 0)
        g.db.commit()
        return redirect(url_for("shift", sid=sid, refrescar_listado="sesiones"), code=303)
    copy_id = request.args.get("copiar", type=int)
    if copy_id is not None:
        copied = required(one("SELECT caja,usuario FROM sesiones WHERE id=%s",copy_id),"Turno inexistente.")
        if copied["caja"] != g.box["id"] or (not is_admin() and copied["usuario"] != g.user["id"]):
            abort(403)
    return render_template("open.html", copy_id=copy_id)


@app.route("/caja/<int:sid>", methods=["GET","POST"])
def shift(sid):
    info = required(one("""SELECT s.*, c.nombre caja_nombre,u.nombre cajero,u.usuario operador, e.usuario operador_cierre FROM sesiones s JOIN cajas c ON c.id=s.caja
                           JOIN usuarios u ON u.id=s.usuario LEFT JOIN usuarios e ON e.id=s.cerrado_por WHERE s.id=%s""",sid), "Turno inexistente.")
    if not is_admin() and info["usuario"] != g.user["id"]:
        abort(403)
    if request.method == "POST":
        lock_session(sid)
    counts = rows("""SELECT a.*,t.descripcion nombre,c.codigo moneda,m.efectivo,c.decimales,a.fondo+coalesce((SELECT sum(importe) FROM movimientos_caja
                     WHERE arqueo=a.id),0) calculado FROM arqueos a JOIN tipos_pago t ON t.id=a.tipo_pago JOIN monedas c ON c.id=t.moneda JOIN medios_pago m ON m.id=t.medio
                     WHERE a.sesion=%s ORDER BY a.id""",sid)
    if request.method == "POST":
        if field("accion") == "movimiento":
            a = required(next((x for x in counts if str(x["id"]) == field("arqueo")),None), "Seleccioná un medio.")
            kind = field("tipo_movimiento")
            places = a["decimales"]
            if kind is None:  # Compatibilidad con formularios abiertos antes de actualizar.
                amount = money(field("importe"), places, signed=True)
                concept = field("concepto")
                if not amount or not concept:
                    raise ValueError("Ingresá un importe distinto de cero y el motivo.")
            else:
                if kind not in ("Retiro", "Pago", "Ingreso"):
                    raise ValueError("Seleccioná un tipo de movimiento válido.")
                amount = money(field("importe"), places)
                reason, comment = field("motivo"), field("comentario")
                if not amount or not reason:
                    raise ValueError("Ingresá un importe positivo y el motivo.")
                if kind in ("Retiro", "Pago"):
                    if not a["efectivo"]:
                        raise ValueError("Seleccioná un tipo de efectivo para el retiro o pago.")
                    amount = -amount
                concept = " · ".join(part for part in (kind, reason, comment) if part)
            sql("INSERT INTO movimientos_caja(arqueo,usuario,concepto,importe) VALUES(%s,%s,%s,%s)",
                a["id"],g.user["id"],concept,amount)
        else:
            for a in counts:
                declared = money(field(f"declarado_{a['id']}"),a["decimales"])
                sql("UPDATE arqueos SET declarado=%s,esperado=%s WHERE id=%s",declared,a["calculado"],a["id"])
            sql("UPDATE sesiones SET cierre=now(),cerrado_por=%s WHERE id=%s",g.user["id"],sid)
        sql("UPDATE sesiones SET version=version+1,editado_en=now(),editado_por=%s WHERE id=%s",g.user["usuario"],sid)
        g.db.commit()
        return redirect(url_for("shift", sid=sid, refrescar_listado="sesiones"), code=303)
    return render_template("shift.html",info=info,counts=counts,editing=not info["cierre"] and bool(g.box and g.box["id"]==info["caja"]) and request.args.get("editar")=="1")


def stock_row(depot, article):
    sql("INSERT INTO stock(deposito,articulo) VALUES(%s,%s) ON CONFLICT DO NOTHING",depot,article)
    return one("SELECT * FROM stock WHERE deposito=%s AND articulo=%s FOR UPDATE",depot,article)


def change_stock(depot, article, delta, concept, doc=None, count=None, invoice_line=None, effective_date=None):
    if not delta:
        return
    stock = stock_row(depot,article)
    if stock["cantidad"]+delta < 0:
        if invoice_line is not None:
            number, code, name = invoice_line
            raise ValueError(f"Stock insuficiente en el depósito. Fila {number} de la factura: {code} · {name}.")
        raise ValueError("Stock insuficiente para el artículo indicado en el depósito.")
    sql("UPDATE stock SET cantidad=cantidad+%s,revision=revision+1 WHERE id=%s",delta,stock["id"])
    if effective_date is not None:
        sql("""INSERT INTO movimientos_stock(deposito,articulo,cantidad,usuario,concepto,fecha_efectiva)
               VALUES(%s,%s,%s,%s,%s,%s)""", depot, article, delta, g.user["id"], concept, effective_date)
        return
    sql("""INSERT INTO movimientos_stock(deposito,articulo,cantidad,usuario,concepto,linea_documento,linea_conteo)
           VALUES(%s,%s,%s,%s,%s,%s,%s)""",depot,article,delta,g.user["id"],concept,doc,count)


def line_sets(*fields):
    columns = [request.form.getlist(name) for name in fields]
    if len(set(map(len,columns))) != 1 or len(columns[0]) > 200:
        raise ValueError("Revisá las líneas del documento. El máximo es 200.")
    return zip(*columns)


def finance_cheques_installed():
    return one("""SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='movimiento_financiero_pagos'
          AND column_name='cheque_cliente') AS listo""")["listo"]


def finance_cheque_exclusion(column, alias="c"):
    """Condición SQL que excluye los cheques ya vinculados a un movimiento financiero."""
    if not finance_cheques_installed():
        return ""
    return (f" AND NOT EXISTS (SELECT 1 FROM movimiento_financiero_pagos mfl WHERE mfl.{column}={alias}.id)")


def prepare_movement_cheques(header, payments, item):
    """Valida los cheques de las líneas de pago con forma Cheque.

    Entrada: cheques de clientes Registrados, como en la factura de venta.
    Salida: cheques propios En Chequera, como en el pago a proveedores.
    Devuelve (tipo_pago, comentario, referencia, cheque_cliente, cheque_propio, importe).
    """
    installed = finance_cheques_installed()
    own = header["tipo"] == "Salida"
    currency = int(header["moneda"])
    result, seen = [], set()
    for payment, comment, reference, cheque, amount in payments:
        medium = one("""SELECT m.nombre FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
                        WHERE t.id=%s""", payment)["nombre"]
        if not installed:
            result.append((payment, comment, reference, None, None, amount))
            continue
        if medium != "Cheque":
            if cheque:
                raise ValueError("Solo las formas de pago Cheque llevan un cheque seleccionado.")
            result.append((payment, comment, reference, None, None, amount))
            continue
        if not can_list("cheques_propios" if own else "cheques_clientes"):
            raise ValueError("No tenés permiso para seleccionar cheques " + ("propios." if own else "de clientes."))
        if not cheque or not cheque.isascii() or not cheque.isdecimal():
            raise ValueError("Seleccioná un cheque " + ("propio" if own else "de cliente") + " para cada pago con Cheque.")
        cheque = int(cheque)
        if cheque in seen:
            raise ValueError("Un cheque no puede repetirse en el movimiento.")
        seen.add(cheque)
        if own:
            row = required(one("""SELECT id,numero_cheque FROM cheques_propios
                WHERE id=%s AND empresa_id=%s AND moneda=%s AND monto=%s AND proveedor IS NULL
                  AND estado='En Chequera' AND (fecha_emision IS NULL OR fecha_emision<=%s) FOR UPDATE""",
                cheque, g.user["empresa"], currency, amount, header["fecha"]),
                "El cheque propio debe estar En Chequera, sin proveedor asignado, con la moneda e importe del pago.")
            if supplier_payments_installed() and one("SELECT 1 FROM pagos_proveedores_cheques WHERE cheque=%s", cheque):
                raise ValueError("El cheque propio ya está vinculado a un pago a proveedor.")
            if one("SELECT 1 FROM movimiento_financiero_pagos WHERE cheque_propio=%s AND movimiento IS DISTINCT FROM %s",
                   cheque, item):
                raise ValueError("El cheque propio ya está vinculado a otro movimiento financiero.")
            result.append((payment, comment, f'Cheque Nro. {row["numero_cheque"]}', None, cheque, amount))
        else:
            row = required(one("""SELECT id,numero_cheque FROM cheques_clientes
                WHERE id=%s AND moneda=%s AND monto=%s AND estado='Registrado' FOR UPDATE""",
                cheque, currency, amount),
                "Seleccioná un cheque de cliente Registrado, con la moneda e importe del pago.")
            if sale_cheques_installed() and one("SELECT 1 FROM documento_pagos WHERE cheque_cliente=%s", cheque):
                raise ValueError("Ese cheque ya está vinculado a una factura.")
            if receipt_multi_installed() and one("SELECT 1 FROM recibos_cheques WHERE cheque=%s", cheque):
                raise ValueError("Ese cheque ya está vinculado a un recibo.")
            if one("SELECT 1 FROM movimiento_financiero_pagos WHERE cheque_cliente=%s AND movimiento IS DISTINCT FROM %s",
                   cheque, item):
                raise ValueError("Ese cheque ya está vinculado a otro movimiento financiero.")
            result.append((payment, comment, f'Cheque Nro. {row["numero_cheque"]}', cheque, None, amount))
    return result


def transition_movement_cheques(doc, action):
    """Cambia el estado de los cheques del movimiento al aprobar, desaprobar o anular."""
    if not finance_cheques_installed():
        return
    own = doc["tipo"] == "Salida"
    table, column = ("cheques_propios", "cheque_propio") if own else ("cheques_clientes", "cheque_cliente")
    approving = action == "aprobar"
    if own:
        expected, target = ("En Chequera", "Emitido") if approving else ("Emitido", "En Chequera")
    else:
        expected, target = ("Registrado", "En Cartera") if approving else ("En Cartera", "Registrado")
    if approving and one("""SELECT 1 FROM movimiento_financiero_pagos l JOIN tipos_pago t ON t.id=l.tipo_pago
            JOIN medios_pago m ON m.id=t.medio WHERE l.movimiento=%s AND m.nombre='Cheque'
              AND l.cheque_cliente IS NULL AND l.cheque_propio IS NULL""", doc["id"]):
        raise ValueError("Editá el movimiento y seleccioná el cheque en cada línea de pago con forma Cheque.")
    lines = rows(f"""SELECT c.id,c.numero_cheque,c.estado,c.moneda,c.monto,l.importe
        FROM movimiento_financiero_pagos l JOIN {table} c ON c.id=l.{column}
        WHERE l.movimiento=%s ORDER BY c.id FOR UPDATE OF c""", doc["id"])
    for cheque in lines:
        number = cheque["numero_cheque"]
        if cheque["estado"] != expected:
            if approving:
                raise ValueError(f"El cheque N.º {number} debe estar en estado {expected}.")
            raise ValueError(f"El cheque N.º {number} ya figura {cheque['estado']}. "
                             "No se puede revertir un movimiento con cheques que cambiaron de estado.")
        if approving and (cheque["moneda"] != doc["moneda"] or cheque["monto"] != cheque["importe"]):
            raise ValueError(f"El cheque N.º {number} debe coincidir con la moneda e importe de su línea de pago.")
        if own:
            sql("""UPDATE cheques_propios SET estado=%s,
                   fecha_emision=CASE WHEN %s='Emitido' THEN coalesce(fecha_emision,%s) ELSE fecha_emision END
                   WHERE id=%s""", target, target, doc["fecha"], cheque["id"])
        else:
            sql("UPDATE cheques_clientes SET estado=%s WHERE id=%s", target, cheque["id"])
    if action == "anular":
        sql("UPDATE movimiento_financiero_pagos SET cheque_cliente=NULL,cheque_propio=NULL WHERE movimiento=%s",
            doc["id"])


@app.get("/finanzas/movimientos/cheques")
def financial_movement_cheques():
    if not can_list("movimientos_financieros") or not finance_cheques_installed():
        abort(403)
    kind = request.args.get("tipo")
    currency = request.args.get("moneda", type=int)
    item = request.args.get("movimiento", type=int)
    try:
        issued = date.fromisoformat(request.args.get("fecha", ""))
    except ValueError:
        issued = date.today()
    if kind == "Salida":
        if not can_list("cheques_propios"):
            abort(403)
        cheques = rows("""SELECT c.id,c.numero_cheque,c.monto::text AS monto,b.nombre AS detalle
            FROM cheques_propios c JOIN bancos b ON b.id=c.banco
            WHERE c.empresa_id=%s AND c.moneda=%s AND c.estado='En Chequera' AND c.proveedor IS NULL
              AND c.monto>0 AND (c.fecha_emision IS NULL OR c.fecha_emision<=%s)
              AND NOT EXISTS (SELECT 1 FROM movimiento_financiero_pagos l
                              WHERE l.cheque_propio=c.id AND l.movimiento IS DISTINCT FROM %s)
              """ + ("""AND NOT EXISTS (SELECT 1 FROM pagos_proveedores_cheques pc WHERE pc.cheque=c.id)"""
                     if supplier_payments_installed() else "") + """
            ORDER BY c.numero_cheque,c.id""", g.user["empresa"], currency, issued, item)
    elif kind == "Entrada":
        if not can_list("cheques_clientes"):
            abort(403)
        cheques = rows("""SELECT c.id,c.numero_cheque,c.monto::text AS monto,
                coalesce(cl.nombre,c.nombre_cliente,'') AS detalle
            FROM cheques_clientes c LEFT JOIN clientes cl ON cl.id=c.cliente
            WHERE c.moneda=%s AND c.estado='Registrado' AND c.monto>0
              AND NOT EXISTS (SELECT 1 FROM movimiento_financiero_pagos l
                              WHERE l.cheque_cliente=c.id AND l.movimiento IS DISTINCT FROM %s)
              """ + ("AND NOT EXISTS (SELECT 1 FROM documento_pagos p WHERE p.cheque_cliente=c.id)"
                     if sale_cheques_installed() else "") + """
              """ + ("AND NOT EXISTS (SELECT 1 FROM recibos_cheques rc WHERE rc.cheque=c.id)"
                     if receipt_multi_installed() else "") + """
            ORDER BY c.numero_cheque,c.id""", currency, item)
    else:
        abort(400)
    return {"cheques": cheques}


def validate_financial_movement(header, concepts, payments, approving=False):
    if header["tipo"] not in ("Entrada", "Salida"):
        raise ValueError("Seleccioná Entrada o Salida.")
    flag = "usar_entradas" if header["tipo"] == "Entrada" else "usar_salidas"
    if not one(f"SELECT 1 FROM causas_movimientos_financieros WHERE id=%s AND activo AND {flag} FOR SHARE",
               header["causa"]):
        raise ValueError("Seleccioná una causa activa habilitada para este tipo de movimiento.")
    for concept, _, _ in concepts:
        if not one(f"SELECT 1 FROM conceptos_financieros WHERE id=%s AND activo AND {flag} FOR SHARE", concept):
            raise ValueError("Hay un concepto inactivo o no habilitado para este tipo de movimiento.")
    for payment, *_ in payments:
        if not one("SELECT 1 FROM tipos_pago WHERE id=%s AND activo AND moneda=%s FOR SHARE",
                   payment, header["moneda"]):
            raise ValueError("Seleccioná tipos de pago activos de la moneda del movimiento.")
    if approving and (not concepts or not payments or sum(r[-1] for r in concepts) != sum(r[-1] for r in payments)):
        raise ValueError("Para aprobar, los totales de conceptos y pagos deben ser iguales y mayores que cero.")


@app.route("/finanzas/movimientos/nuevo", methods=["GET", "POST"], defaults={"item": None})
@app.route("/finanzas/movimientos/<int:item>", methods=["GET", "POST"])
def financial_movement(item):
    if not can_list("movimientos_financieros"):
        abort(403)
    post = request.method == "POST"
    doc = None
    if item is not None:
        doc = one("""SELECT * FROM movimientos_financieros WHERE id=%s""" + (" FOR UPDATE" if post else ""), item)
        if doc is None:
            abort(404)
    source = doc
    if not post and item is None and (copy_id := request.args.get("copiar", type=int)):
        source = one("SELECT * FROM movimientos_financieros WHERE id=%s", copy_id)
        if source is None:
            abort(404)
    source_id = source["id"] if source else None
    concepts = rows("""SELECT l.*, c.codigo, c.nombre FROM movimiento_financiero_conceptos l
                       JOIN conceptos_financieros c ON c.id=l.concepto WHERE l.movimiento=%s ORDER BY l.linea""", source_id) if source else []
    payments = rows("""SELECT l.*, p.codigo, p.descripcion AS nombre FROM movimiento_financiero_pagos l
                       JOIN tipos_pago p ON p.id=l.tipo_pago WHERE l.movimiento=%s ORDER BY l.linea""", source_id) if source else []
    if post:
        action = field("accion")
        actor = g.user["usuario"]
        if doc and request.form.get("version", type=int) != doc["version"]:
            raise ValueError("El movimiento cambió. Volvé a abrirlo antes de continuar.")
        if doc and doc["anulado"]:
            raise ValueError("El movimiento está anulado.")
        if action == "guardar":
            if doc and doc["aprobado"]:
                raise ValueError("Desaprobá el movimiento antes de editarlo.")
            header = {k: field(k) for k in ("fecha", "hora", "sucursal", "tipo", "causa", "moneda", "tasa_cambio", "comentario")}
            header["fecha"] = date.fromisoformat(required(header["fecha"], "Ingresá la fecha."))
            header["hora"] = time.fromisoformat(required(header["hora"], "Ingresá la hora."))
            if header["hora"].tzinfo is not None:
                raise ValueError("Ingresá la hora local.")
            if not one("SELECT 1 FROM sucursales WHERE id=%s AND activo FOR SHARE", header["sucursal"]):
                raise ValueError("Seleccioná una sucursal activa.")
            currency = next((m for m in company_currencies() if str(m["id"]) == header["moneda"]), None)
            if currency is None:
                raise ValueError("Seleccioná una moneda habilitada.")
            header["tasa_cambio"] = money(header["tasa_cambio"], 8)
            if header["tasa_cambio"] <= 0:
                raise ValueError("Ingresá una tasa de cambio mayor que cero.")

            def read_lines(fields):
                result = []
                for values in line_sets(*fields):
                    if not any(values):
                        continue
                    reference, *details, amount = values
                    amount = money(amount, currency["decimales"])
                    if not reference or amount <= 0:
                        raise ValueError("Cada línea debe tener una selección y un importe mayor que cero.")
                    result.append((reference, *(value.strip() or None for value in details), amount))
                return result

            concept_values = read_lines(("concepto", "comentario_concepto", "importe_concepto"))
            payment_values = read_lines(("tipo_pago", "comentario_pago", "numero_cheque", "cheque", "importe_pago"))
            validate_financial_movement(header, concept_values, payment_values)
            payment_values = prepare_movement_cheques(header, payment_values, item)
            if doc:
                assignments = ", ".join(f"{key}=%s" for key in header)
                sql(f"""UPDATE movimientos_financieros SET {assignments},version=version+1,
                         editado_en=now(),editado_por=%s WHERE id=%s""", *header.values(), actor, item)
                sql("DELETE FROM movimiento_financiero_conceptos WHERE movimiento=%s", item)
                sql("DELETE FROM movimiento_financiero_pagos WHERE movimiento=%s", item)
            else:
                item = one("""INSERT INTO movimientos_financieros
                              (empresa_id,fecha,hora,sucursal,tipo,causa,moneda,tasa_cambio,comentario,creado_por)
                              VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                           g.user.get("empresa"), *header.values(), actor)["id"]
            for line, values in enumerate(concept_values, 1):
                sql("""INSERT INTO movimiento_financiero_conceptos
                       (movimiento,linea,concepto,comentario,importe) VALUES(%s,%s,%s,%s,%s)""", item, line, *values)
            for line, values in enumerate(payment_values, 1):
                if finance_cheques_installed():
                    sql("""INSERT INTO movimiento_financiero_pagos
                           (movimiento,linea,tipo_pago,comentario,numero_cheque,cheque_cliente,cheque_propio,importe)
                           VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""", item, line, *values)
                else:
                    sql("""INSERT INTO movimiento_financiero_pagos
                           (movimiento,linea,tipo_pago,comentario,numero_cheque,importe) VALUES(%s,%s,%s,%s,%s,%s)""",
                        item, line, *values[:3], values[5])
        else:
            if not doc or action not in ("aprobar", "desaprobar", "anular"):
                abort(400)
            if (action == "aprobar" and doc["aprobado"]) or (action == "desaprobar" and not doc["aprobado"]):
                raise ValueError("El estado actual no permite esta acción.")
            require_approved_to_annul(action, doc["aprobado"])
            if action == "aprobar":
                validate_financial_movement(doc, [(r["concepto"], r["comentario"], r["importe"]) for r in concepts],
                                            [(r["tipo_pago"], r["comentario"], r["numero_cheque"], None, r["importe"]) for r in payments],
                                            approving=True)
            transition_movement_cheques(doc, action)
            if action == "aprobar" or financial_accounting_installed():
                post_financial_journal(doc, action)
            mark = {"aprobar": "aprobado", "desaprobar": "desaprobado", "anular": "anulado"}[action]
            sql(f"""UPDATE movimientos_financieros SET aprobado=%s,anulado=%s,version=version+1,
                    {mark}_en=now(),{mark}_por=%s WHERE id=%s""", action == "aprobar",
                action == "anular", actor, item)
        g.db.commit()
        flash({"guardar": "Movimiento guardado.", "aprobar": "Movimiento aprobado.",
               "desaprobar": "Movimiento desaprobado.", "anular": "Movimiento anulado."}[action], "saved")
        return redirect(url_for("financial_movement", item=item, refrescar_listado="movimientos_financieros"), code=303)

    editing = doc is None or (not doc["aprobado"] and not doc["anulado"] and request.args.get("editar") == "1")
    defaults = one("SELECT CURRENT_DATE AS fecha, LOCALTIME(0) AS hora") if doc is None else {}
    header = dict(source or {}, **defaults)
    cheque_selection = finance_cheques_installed()
    link = "cheque_propio" if header.get("tipo") == "Salida" else "cheque_cliente"
    payments = [dict(line, cheque=line.get(link) if doc else None,
                     numero_cheque=None if not doc and line.get(link) else line["numero_cheque"]) for line in payments]
    currency_choices = [dict(m, nombre=m["codigo"]) for m in company_currencies()]
    if not source and currency_choices:
        local = one("SELECT moneda_local FROM empresas WHERE id=%s", g.user["empresa"])
        header["moneda"] = next((m["id"] for m in currency_choices
                                 if local and m["id"] == local["moneda_local"]), currency_choices[0]["id"])
    if source and all(m["id"] != source["moneda"] for m in currency_choices):
        existing = one("SELECT id,codigo AS nombre,decimales FROM monedas WHERE id=%s", source["moneda"])
        if existing:
            currency_choices.append(existing)
    audit = {label: (doc or {}).get(key) for key, label in {
        **{k:v for k,v in AUDIT_FIELDS.items() if not k.startswith("inactivado")},
        "aprobado_en":"Fecha de aprobación", "aprobado_por":"Usuario de aprobación",
        "desaprobado_en":"Fecha de desaprobación", "desaprobado_por":"Usuario de desaprobación",
        "anulado_en":"Fecha de anulación", "anulado_por":"Usuario de anulación",
    }.items()}
    return render_template("financial_movement.html", linked_journal=transaction_journal("MF",item) if item else None, item=item, header=header, editing=editing, audit=audit,
                           concepts=concepts, payments=payments, currencies=currency_choices,
                           branches=option_rows("sucursales"),
                           causes=rows("SELECT * FROM causas_movimientos_financieros ORDER BY nombre"),
                           concept_options=rows("SELECT * FROM conceptos_financieros ORDER BY codigo"),
                           cheque_selection=cheque_selection, cheques_url=url_for("financial_movement_cheques"),
                           payment_options=rows("""SELECT t.id,t.codigo,t.descripcion AS nombre,t.moneda,t.activo,
                               m.nombre='Cheque' AS cheque FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
                               ORDER BY t.codigo"""))


@app.get("/ficha/<section>")
def blank_record(section):
    if section in TYPES:
        if section != "ventas":
            administrator()
        title = TYPES[section]
        origin = request.args.get("origen", type=int)
        new_url = url_for("document_new", source=origin) if section == "notas" and origin else url_for("document_new",section=section) if section != "notas" else None
    elif section == "sesiones":
        title, new_url = READ[section], url_for("opening")
    elif section == "conteos":
        administrator()
        title, new_url = READ[section], url_for("count_new")
    else:
        abort(404)
    return render_template("blank.html", section=section, title=title, new_url=new_url)


@app.get("/inventario/<section>/<int:item>")
def inventory_view(section, item):
    administrator()
    if section == "stock":
        record = one("""SELECT a.codigo,a.nombre articulo,d.nombre deposito,a.unidad,s.cantidad,s.revision
                        FROM stock s JOIN articulos a ON a.id=s.articulo JOIN depositos d ON d.id=s.deposito
                        WHERE s.id=%s""", item)
        audit = {"Versión de stock": record["revision"]} if record else {}
    elif section == "costos_articulos":
        record = one("""SELECT a.codigo,c.barras,a.nombre articulo,c.unidad,e.nombre empresa,c.tipo_costeo,c.costo_actual,
                               c.costo_promedio,c.costo_fifo,c.costo_lifo,c.precio_ultima_compra
                        FROM costos_articulos c JOIN articulos a ON a.id=c.articulo
                        JOIN empresas e ON e.id=c.empresa WHERE c.id=%s""", item)
        audit = {}
    elif section == "movimientos_stock":
        record = one("""SELECT a.nombre articulo,d.nombre deposito,a.unidad,m.cantidad,m.concepto,m.fecha,u.usuario,
                        m.linea_documento,m.linea_conteo,m.documento_stock FROM movimientos_stock m JOIN articulos a ON a.id=m.articulo
                        JOIN depositos d ON d.id=m.deposito JOIN usuarios u ON u.id=m.usuario WHERE m.id=%s""", item)
        audit = {"Versión": 1,"Fecha de creación": record["fecha"],"Usuario de creación": record["usuario"]} if record else {}
    else:
        abort(404)
    if not record:
        abort(404)
    return render_template("inventory_view.html",section=section,title=READ[section],record=record,audit=audit)


def payment_schedule(condition, term_id, issue_date, total, places):
    if condition == "Contado":
        return []
    term = required(one("SELECT * FROM terminos_pago WHERE id=%s AND activo AND tipo=%s FOR SHARE",
                        term_id,condition), "Seleccioná un término activo compatible con la condición.")
    days = term_offsets(term)
    return [(index,issue_date+timedelta(days=offset),
             rounded(total*index/len(days),places)-rounded(total*(index-1)/len(days),places))
            for index,offset in enumerate(days,1)]


def term_offsets(term):
    if term["tipo"] == "Crédito":
        days = [term["plazo_dias"]]
    else:
        detail = rows("SELECT numero_cuota,dias_vencimiento FROM termino_cuotas WHERE termino=%s ORDER BY numero_cuota",
                      term["id"])
        if not detail and term["plazo_dias"] is not None:
            days = [term["plazo_dias"]] * term["cantidad_cuotas"]
        else:
            if [row["numero_cuota"] for row in detail] != list(range(1,term["cantidad_cuotas"]+1)):
                raise ValueError("Cargá un plazo común o completá el detalle de todas las cuotas.")
            days = [row["dias_vencimiento"] for row in detail]
            if days != sorted(set(days)):
                raise ValueError("Los días de vencimiento del detalle deben ser crecientes.")
    return days


def purchase_installments(schedule, total, places):
    dates = request.form.getlist("cuota_fecha")
    amounts = request.form.getlist("cuota_importe")
    if not dates and not amounts:
        return schedule
    if len(dates) != len(schedule) or len(amounts) != len(schedule):
        raise ValueError("La cantidad de cuotas debe coincidir con el término de pago.")
    result = [(i, date.fromisoformat(d), money(a, places)) for i, (d, a) in enumerate(zip(dates, amounts), 1)]
    if sum(a for _, _, a in result) != total:
        raise ValueError("La suma de las cuotas debe coincidir con el total de la compra.")
    return result


@app.cli.command("actualizar-tasas-facturas")
def update_invoice_exchange_rates():
    """Instala las cotizaciones de factura."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_tasas_facturas.sql").read_text(encoding="utf-8"))
    click.echo("Tasas de facturas instaladas.")


def normalized_invoice_rate(rate, conversion):
    if not rate:
        return None
    return rounded(Decimal(1) / rate, 8) if conversion == "Dividir" else rate


def invoice_exchange_rates(company, principal, kind, issued):
    rate_column = "tasa_venta" if kind == "Compra" else "tasa_compra"
    latest = rows(f"""SELECT DISTINCT ON (t.moneda) t.moneda,t.id,t.{rate_column} AS tasa,m.para_convertir
        FROM tasas_cambio t JOIN monedas m ON m.id=t.moneda
        WHERE t.empresa=%s AND t.moneda_local=%s AND t.activo AND (NOT %s OR t.fecha=%s)
        ORDER BY t.moneda,t.fecha DESC,t.id DESC""", company, principal, daily_exchange_required(company), issued)
    return {row["moneda"]: row for row in latest}


def invoice_rate_context(kind, invoice, issued=None):
    company = one("SELECT id,moneda_local,moneda_secundaria FROM empresas WHERE id=%s", g.user["empresa"])
    principal = company["moneda_local"]
    secondary = company["moneda_secundaria"]
    quotes = invoice_exchange_rates(company["id"], principal, kind, issued or (invoice or {}).get("emision") or date.today())
    rates = {str(key): str(normalized_invoice_rate(quote["tasa"], quote["para_convertir"])) for key,quote in quotes.items()}
    rates[str(principal)] = "1"
    saved = None
    if invoice:
        saved = {
            "currency": str(invoice["moneda"]),
            "origin": str(normalized_invoice_rate(invoice["tasa_aplicada"], invoice["conversion"]) or ""),
            "secondary": str(invoice.get("tasa_secundaria") or ""),
            "preserve": bool(invoice.get("tasa_secundaria") and invoice["moneda_local"] == principal
                             and invoice.get("moneda_secundaria") == secondary),
        }
    return {"rates": rates, "secondary": str(secondary), "saved": saved}


@app.get("/documentos/<section>/cotizaciones")
def invoice_rate_preview(section):
    kinds = {"compras": "Compra", "ventas": "Venta"}
    if section not in kinds or not g.get("invoice_exchange_rates"):
        abort(404)
    if not can_list(section):
        abort(403)
    if section == "compras":
        administrator()
    try:
        issued = date.fromisoformat(request.args["fecha"]) if request.args.get("fecha") else date.today()
    except ValueError:
        abort(400)
    response = make_response(invoice_rate_context(kinds[section], None, issued))
    response.headers["Cache-Control"] = "no-store"
    return response


def document_rate(kind, depot, currency, issue_date, original, total, quotes=None):
    if original:
        local_id = original["moneda_local"]
        rate_id = original["tasa_cambio"]
        rate = original["tasa_aplicada"]
        conversion = original["conversion"]
    else:
        local_id = depot["moneda_local"]
        rate_id, rate, conversion = None, Decimal(1), "Multiplicar"
        if currency["id"] != local_id:
            if quotes is None:
                exchange = required(one("""SELECT * FROM tasas_cambio
                    WHERE empresa=%s AND moneda=%s AND moneda_local=%s AND activo AND (NOT %s OR fecha=%s)
                    ORDER BY fecha DESC,id DESC LIMIT 1""",
                    depot["empresa_id"],currency["id"],local_id,daily_exchange_required(depot["empresa_id"]),issue_date),
                    f"Falta la tasa activa para {currency['codigo']} del {issue_date:%d/%m/%Y}.")
                rate = exchange["tasa_compra"] if kind=="Compra" else exchange["tasa_venta"]
            else:
                exchange = required(quotes.get(currency["id"]), f"Falta una tasa activa para {currency['codigo']}.")
                rate = exchange["tasa"]
            rate_id = exchange["id"]
            conversion = currency["para_convertir"]
    local_total = None
    if rate and local_id:
        local = one("SELECT codigo,decimales FROM monedas WHERE id=%s",local_id)
        if local:
            local_total = rounded(total*rate if conversion=="Multiplicar" else total/rate,
                                  local["decimales"])
    return local_id,rate_id,rate,conversion,local_total


def company_sale_options(lock=False, branch=None):
    # Lock the company row before reading the options so concurrent saves serialize.
    if lock:
        one("SELECT id FROM empresas WHERE id=%s FOR UPDATE", g.user["empresa"])
    if not g.company_parameters:
        if not g.multi_company:
            return one("""SELECT e.moneda_local,e.moneda_venta,e.condicion_venta,e.lista_precio
                          FROM empresas e JOIN sucursales s ON s.empresa=e.id WHERE s.id=%s""", branch)
        return one("SELECT moneda_local,moneda_venta,condicion_venta,lista_precio FROM empresas WHERE id=%s",
                   g.user["empresa"])
    return one("""SELECT e.moneda_local,e.moneda_secundaria,COALESCE(o.moneda_venta,e.moneda_local) moneda_venta,
                         COALESCE(o.condicion_venta,'Contado') condicion_venta,o.lista_precio,
                         COALESCE(o.tipo_costeo,'PROMEDIO PONDERADO') tipo_costeo
                  FROM empresas e LEFT JOIN opciones o ON o.empresa_id=e.id WHERE e.id=%s""", g.user["empresa"])


def sale_price_list(branch, client_id, submitted_list, prefer_submitted=False):
    return required(one("""SELECT l.id,l.moneda FROM sucursales s JOIN empresas e ON e.id=s.empresa
        LEFT JOIN clientes c ON c.id=%s::bigint
        CROSS JOIN LATERAL unnest(
            CASE WHEN %s THEN ARRAY[%s::bigint] ELSE ARRAY[c.lista_precio,s.lista_precio,%s::bigint,%s::bigint] END
        ) WITH ORDINALITY AS candidate(id,priority)
        JOIN listas_precios l ON l.id=candidate.id AND l.activo
        JOIN monedas m ON m.id=l.moneda AND m.activo
        WHERE s.id=%s AND m.id=ANY(%s::bigint[]) ORDER BY candidate.priority LIMIT 1 FOR SHARE OF l""",
        client_id,prefer_submitted,submitted_list,company_sale_options(branch=branch)["lista_precio"],submitted_list,branch,enabled_currency_ids()),
        "Seleccioná una lista de precios activa para la venta.")


@app.cli.command("actualizar-saldo-nota-credito")
def update_credit_note_balance():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_saldo_nota_credito.sql").read_text(encoding="utf-8"))
    click.echo("Aplicación de notas de crédito al saldo habilitada.")


def sale_balance(invoice):
    applied = one("""SELECT
        coalesce((SELECT sum(importe) FROM documento_pagos WHERE documento=%s AND movimiento='Cobro'),0) +
        coalesce((SELECT sum(aplicado_saldo_nc) FROM documentos WHERE origen=%s
                  AND tipo='Nota de crédito' AND aprobado AND NOT anulado),0) total""", invoice["id"], invoice["id"])
    received = receipt_applied(invoice["id"]) if sales_receipts_installed() else Decimal(0)
    return max(Decimal(0), invoice["total"] - applied["total"] - received)


def has_credit_note(invoice_id, except_id=None):
    return bool(one("""SELECT 1 FROM documentos WHERE tipo='Nota de crédito' AND origen=%s
                       AND id IS DISTINCT FROM %s LIMIT 1""", invoice_id, except_id))


def credit_invoice_source(invoice_id, lock=False, except_id=None):
    invoice = required(one("""SELECT * FROM documentos WHERE id=%s AND tipo='Venta'"""
                           + (" FOR UPDATE" if lock else ""), invoice_id), "Factura de venta inexistente.")
    if not invoice["aprobado"] or invoice["anulado"]:
        raise ValueError("La factura de origen debe estar aprobada y no anulada.")
    if not invoice["numero_legal"]:
        raise ValueError("La factura de origen debe tener número legal.")
    if has_credit_note(invoice_id, except_id):
        raise ValueError("Esta factura ya tiene una nota de crédito que la referencia.")
    if invoice["sucursal"] != g.box["sucursal"]:
        raise ValueError("Asigná una caja de la sucursal de la factura para emitir la nota de crédito.")
    return invoice


@app.get("/ventas/facturas-para-acreditar")
def credit_invoice_choices():
    administrator()
    if not g.box:
        abort(403)
    client = request.args.get("cliente", type=int)
    query = request.args.get("q", "").strip()[:32]
    invoices = rows("""SELECT d.id,d.numero_legal FROM documentos d WHERE d.tipo='Venta'
        AND d.cliente IS NOT DISTINCT FROM %s AND d.sucursal=%s AND d.aprobado AND NOT d.anulado AND d.numero_legal IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM documentos nc WHERE nc.tipo='Nota de crédito' AND nc.origen=d.id)
        AND (strpos(d.numero_legal,%s)>0 OR strpos(d.id::text,%s)>0 OR %s='')
        ORDER BY d.emision DESC,d.id DESC LIMIT 50""", client, g.box["sucursal"], query, query, query)
    return {"facturas": [{"id": row["id"], "numero": row["numero_legal"],
                          "url": url_for("document_new", source=row["id"], cliente=client)}
                         for row in invoices]}


@app.post("/pos/clientes")
def pos_customers():
    if not g.box:
        abort(403)
    document, name = field("documento"), field("nombre")
    if document and len(document) <= 80:
        ruc = normalize_ruc(document)[0] if re.fullmatch(r"[0-9]+",document) else document
        result = rows("""SELECT id,nombre,documento,tipo_documento,exento,lista_precio FROM clientes
                         WHERE activo AND documento IN (%s,%s) ORDER BY nombre,id""",document,ruc)
    elif field("parcial") and len(field("parcial")) <= 100:
        text = field("parcial").replace("!", "!!").replace("%", "!%").replace("_", "!_")
        pattern = "%"+text+"%"
        result = rows("""SELECT id,nombre,documento,tipo_documento,exento,lista_precio FROM clientes
                         WHERE activo AND (documento ILIKE %s ESCAPE '!' OR nombre ILIKE %s ESCAPE '!')
                         ORDER BY nombre,id LIMIT 30""",pattern,pattern)
    elif name and 3 <= len(name) <= 100:
        text = name.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        result = rows("""SELECT id,nombre,documento,tipo_documento,exento,lista_precio FROM clientes
                         WHERE activo AND nombre ILIKE %s ESCAPE '!' ORDER BY nombre,id LIMIT 30""","%"+text+"%")
    else:
        return {"clientes":[]},400
    response = make_response({"clientes":result})
    response.headers["Cache-Control"] = "no-store"
    return response


def pos_customer_create_defaults():
    """Lista desde Opciones/Ventas; grupo desde el cliente ocasional de esas opciones."""
    sale_options = company_sale_options(branch=(g.box or {}).get("sucursal"))
    lista_id = sale_options.get("lista_precio") if sale_options else None
    lista = one("SELECT id,nombre FROM listas_precios WHERE id=%s AND activo", lista_id) if lista_id else None
    grupo = None
    occasional_id = occasional_sale_customer()
    if occasional_id and g.get("article_options"):
        grupo = one("""SELECT g.id, g.codigo, g.descripcion
                       FROM clientes c JOIN grupos_clientes g
                         ON g.id=c.grupo AND (g.empresa_id IS NOT DISTINCT FROM c.empresa_id)
                       WHERE c.id=%s AND g.activo""", occasional_id)
    return {
        "lista_id": lista["id"] if lista else None,
        "lista_nombre": lista["nombre"] if lista else None,
        "grupo_id": grupo["id"] if grupo else None,
        "grupo_nombre": (f"{grupo['codigo']} · {grupo['descripcion']}" if grupo else None),
    }


@app.post("/pos/clientes/crear")
def pos_create_customer():
    if not g.box:
        abort(403)
    g.inline_save = True
    defaults = pos_customer_create_defaults()
    doc_type = field("tipo_documento")
    document = field("documento")
    name = field("nombre")
    if doc_type not in CHOICES["tipo_documento"] or not document or not name:
        raise ValueError("Completá tipo de documento, documento y nombre.")
    if len(name) > 120 or len(document) > 80:
        raise ValueError("Revisá la longitud del nombre o del documento.")
    corrected_ruc = False
    if doc_type == "RUC":
        document, corrected_ruc = normalize_ruc(document)
    address = (field("direccion") or "")[:200] or None
    email = (field("correo") or "")[:120] or None
    phone = (field("telefono") or "")[:40] or None
    if email and "@" not in email:
        raise ValueError("Ingresá un correo electrónico válido.")
    lista_id = defaults["lista_id"]
    grupo_id = defaults["grupo_id"]
    if lista_id and not one("SELECT 1 FROM listas_precios WHERE id=%s AND activo", lista_id):
        raise ValueError("Configurá una lista de precios activa en Opciones → Ventas.")
    if g.get("article_options") and grupo_id and not one(
        "SELECT 1 FROM grupos_clientes WHERE id=%s AND activo", grupo_id
    ):
        raise ValueError("El grupo del cliente ocasional de Opciones → Ventas no está activo.")
    if one("SELECT 1 FROM clientes WHERE empresa_id=%s AND documento=%s", g.user["empresa"], document):
        raise ValueError("Ya existe un cliente con ese documento.")
    created = one("""INSERT INTO clientes(nombre,tipo_documento,documento,direccion,telefono,correo,
                         lista_precio,grupo,activo,creado_en,creado_por)
                     VALUES(%s,%s,%s,%s,%s,%s,%s,%s,true,now(),%s)
                     RETURNING id,nombre,documento,tipo_documento,exento,lista_precio""",
                  name, doc_type, document, address, phone, email,
                  lista_id, grupo_id if g.get("article_options") else None, g.user["usuario"])
    g.db.commit()
    payload = dict(created)
    if corrected_ruc:
        payload["aviso"] = f"Se corrigió el dígito verificador: {document}."
    response = make_response({"cliente": payload})
    response.headers["Cache-Control"] = "no-store"
    return response


def discount_pending_orders():
    if not g.article_options:
        return False
    option = one("SELECT venta_descuento_orden_pendiente FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return bool(option and option["venta_descuento_orden_pendiente"])


def active_discounts(ids, day=None, starts_after=None):
    if not ids:
        return {}
    matches = rows("""SELECT DISTINCT ON (a.id) a.id articulo,d.id,
                       CASE WHEN d.tipo='Lista' THEN x.porcentaje ELSE d.porcentaje END porcentaje
                      FROM articulos a CROSS JOIN descuentos d
                      LEFT JOIN descuento_articulos x ON x.descuento=d.id AND x.articulo=a.id
                      WHERE a.id=ANY(%s) AND d.activo AND coalesce(%s::date,current_date) BETWEEN d.desde AND d.hasta
                        AND (%s::date IS NULL OR d.desde>%s::date)
                        AND ((d.tipo='Lista' AND x.articulo IS NOT NULL) OR
                             (d.tipo='Filtro'
                              AND (d.grupo IS NULL OR d.grupo=(to_jsonb(a)->>'grupo')::bigint)
                              AND (d.area IS NULL OR d.area=(to_jsonb(a)->>'clasificacion_area')::bigint)
                              AND (d.rubro IS NULL OR d.rubro=(to_jsonb(a)->>'clasificacion_rubro')::bigint)
                              AND (d.subrubro IS NULL OR d.subrubro=(to_jsonb(a)->>'clasificacion_subrubro')::bigint)))
                      ORDER BY a.id,porcentaje DESC,d.id""", ids, day, starts_after, starts_after)
    return {rule["articulo"]: rule for rule in matches if rule["porcentaje"] > 0}


def sale_discounts(ids, day, order=None):
    if not order:
        return active_discounts(ids, day)
    saved = rows("""SELECT DISTINCT ON (l.articulo) l.articulo,l.descuento_regla id,l.descuento_porcentaje porcentaje
                    FROM orden_venta_articulos l WHERE l.orden=%s AND l.articulo=ANY(%s)
                    ORDER BY l.articulo,l.id""", order["id"], ids)
    rules = {line["articulo"]: line for line in saved if line["porcentaje"] > 0}
    if discount_pending_orders():
        missing = [line["articulo"] for line in saved if line["articulo"] not in rules]
        rules.update(active_discounts(missing, day, starts_after=order["fecha"]))
    return rules


@app.get("/ventas/descuentos-vigentes")
def sale_discount_preview():
    if not can_list("ventas"):
        abort(403)
    day = date.fromisoformat(request.args["fecha"]) if request.args.get("fecha") else None
    ids = request.args.getlist("articulo", type=int)
    if len(ids) > 200:
        abort(400)
    order_id = request.args.get("orden", type=int)
    order = sale_order_for_invoice(order_id) if order_id is not None else None
    return {"porcentajes": {article: str(rule["porcentaje"]) for article, rule in sale_discounts(ids, day, order).items()}}


def article_prices(ids):
    if not ids:
        return []
    rules = active_discounts(ids)
    records = rows("""SELECT p.lista,p.articulo,p.precio::text,a.iva::text
                      FROM precios p JOIN articulos a ON a.id=p.articulo
                      WHERE p.activo AND p.articulo=ANY(%s)""", ids)
    for price in records:
        price["porcentaje"] = str(rules.get(price["articulo"], {}).get("porcentaje", 0))
    return records


@app.get("/articulos/buscar")
def article_search():
    scope = request.args.get("scope")
    if scope not in ("ventas", "compras", "stock", "notas"):
        abort(404)
    if not can_list(scope):
        abort(403)
    if scope == "notas":
        administrator()
    value = request.args.get("q", "").strip()
    exact = request.args.get("exacto") == "1"
    if not value or len(value) > 120:
        return {"articulos": [], "precios": []}
    scale = None
    found = []
    query = """SELECT id,codigo,nombre,barras,unidad,iva,grupo,
                      (SELECT decimales FROM unidades_medida u
                        WHERE u.codigo=articulos.unidad AND u.empresa_id=articulos.empresa_id) decimales_cantidad
               FROM articulos
               WHERE activo AND CASE %s WHEN 'stock' THEN controla_stock WHEN 'notas' THEN NOT controla_stock ELSE true END AND """
    if exact and scope == "ventas" and scale_barcode_type_installed() and looks_like_scale_barcode(value):
        scale = parse_scale_barcode(value)
        if scale:
            found = find_scale_articles(scope, scale["plu"])
            if found:
                article = dict(found[0])
                article["balanza_tipo"] = scale["tipo"]
                article["balanza_plu"] = scale["plu"]
                article["balanza_codigo"] = scale["codigo"]
                if scale["cantidad"] is not None:
                    article["balanza_cantidad"] = format(scale["cantidad"], "f")
                if scale["importe"] is not None:
                    article["balanza_importe"] = format(scale["importe"], "f")
                found = [article]
    if exact and not found:
        found = rows(query + "(barras=%s OR codigo=%s) ORDER BY (barras=%s) DESC NULLS LAST,id LIMIT 1",
                     scope, value, value, value)
        if not found:
            found = rows(query + "lower(codigo)=lower(%s) ORDER BY id LIMIT 1", scope, value)
    elif not exact:
        pattern = "%" + value.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
        found = rows(query + """(codigo ILIKE %s ESCAPE '!' OR nombre ILIKE %s ESCAPE '!' OR barras ILIKE %s ESCAPE '!')
                               ORDER BY CASE WHEN codigo=%s OR barras=%s THEN 0 ELSE 1 END,nombre,id LIMIT 30""",
                     scope, pattern, pattern, pattern, value, value)
    if found and scope in ("compras", "stock"):
        costs = {cost["articulo"]: cost for cost in rows(
            """SELECT c.articulo,c.costo_actual::text,
                      CASE WHEN c.ultima_compra IS NOT NULL THEN c.precio_ultima_compra::text END precio_ultima_compra
               FROM costos_articulos c JOIN articulos a ON (a.id,a.unidad)=(c.articulo,c.unidad)
               WHERE c.articulo=ANY(%s) AND c.empresa=coalesce(
                   (SELECT s.empresa FROM depositos d JOIN sucursales s ON s.id=d.sucursal WHERE d.id=%s),
                   (SELECT s.empresa FROM sucursales s WHERE s.id=%s),
                   (SELECT min(id) FROM empresas HAVING count(*)=1))""",
            [article["id"] for article in found], request.args.get("deposito", type=int), g.user.get("sucursal"))}
        for article in found:
            cost = costs.get(article["id"], {})
            article["costo_actual"] = cost.get("costo_actual")
            article["precio_ultima_compra"] = cost.get("precio_ultima_compra")
    if scope == "notas":
        for article in found:
            article["iva"] = str(article["iva"])
    if scope == "ventas" and found:
        grupo_vales = sale_options_for_vales()["grupo_vales"]
        tagged = []
        for article in found:
            item = dict(article)
            item["vale_grupo"] = grupo_vales
            is_vale = article_matches_vale_group(item.get("grupo"), grupo_vales)
            item["vale_compras"] = bool(is_vale)
            if is_vale:
                item["decimales_cantidad"] = 0
            tagged.append(item)
        found = tagged
    response = make_response({"articulos": found, "precios": article_prices([a["id"] for a in found])
                              if scope == "ventas" else []})
    response.headers["Cache-Control"] = "no-store"
    return response


def quick_depot():
    configured = g.user["deposito_venta"]
    found = rows("""SELECT id,nombre FROM depositos WHERE sucursal=%s AND activo
                    AND (%s::bigint IS NULL OR id=%s) ORDER BY id LIMIT 2""",g.box["sucursal"],configured,configured)
    return found[0] if len(found) == 1 else None


def purchase_audit(doc):
    stages = {"editado": "actualización", "aprobado": "aprobación",
              "desaprobado": "desaprobación", "anulado": "anulación"}
    actors = [doc["usuario"]] + [doc[f"compra_{key}_por"] for key in stages]
    users = {u["id"]: u["usuario"] for u in rows("SELECT id,usuario FROM usuarios WHERE id=ANY(%s)", actors)}
    result = {"Versión": doc["version_compra"], "Fecha de creación": doc["fecha"],
              "Usuario de creación": users[doc["usuario"]]}
    for key, label in stages.items():
        result[f"Fecha de {label}"] = doc[f"compra_{key}_en"]
        result[f"Usuario de {label}"] = users.get(doc[f"compra_{key}_por"])
    return result


@app.route("/compras/<int:item>/editar", methods=["GET", "POST"])
def purchase_edit(item):
    return document_new("compras", purchase_id=item)


@app.cli.command("actualizar-ordenes-venta")
def update_sale_orders():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_ordenes_venta.sql").read_text(encoding="utf-8"))
    click.echo("Órdenes de venta instaladas.")


@app.route("/ventas/ordenes/nueva", defaults={"item": None}, methods=["GET", "POST"])
@app.route("/ventas/ordenes/<int:item>", methods=["GET", "POST"])
def sale_order(item):
    administrator()
    order, lines, invoices = {}, [], []
    if item is not None:
        order = one("""SELECT o.*,d.sucursal,m.codigo moneda_codigo,coalesce(c.nombre,'Consumidor final') cliente_nombre
                       FROM ordenes_venta o JOIN monedas m ON m.id=o.moneda
                       JOIN depositos d ON d.id=o.deposito LEFT JOIN clientes c ON c.id=o.cliente WHERE o.id=%s"""
                    + (" FOR UPDATE OF o" if request.method == "POST" else ""), item)
        if not order:
            abort(404)
        lines = rows("""SELECT v.*,l.descuento_porcentaje,l.descuento_monto FROM orden_venta_avance v
                        JOIN orden_venta_articulos l ON l.id=v.id WHERE v.orden=%s ORDER BY v.id""", item)
        invoices = rows("SELECT id,numero_legal,emision,aprobado,anulado FROM documentos WHERE orden_venta=%s ORDER BY id", item)
    if request.method == "POST":
        if item is not None and (invoices or order["anulado"] or request.form.get("version", type=int) != order["version"]):
            raise ValueError("La orden cambió, está anulada o ya tiene una factura vinculada.")
        action = field("accion") or "guardar"
        if action != "guardar":
            if action in ("desaprobar", "anular", "borrar") and item and one(
                "SELECT 1 FROM documentos_stock WHERE orden_venta=%s AND NOT anulado LIMIT 1", item
            ):
                raise ValueError("La Orden de Venta tiene Salidas de Stock vinculadas.")
            if item is None:
                abort(400)
            actor = g.user["id"]
            if action == "aprobar" and not order["aprobado"] and lines:
                sql("""UPDATE ordenes_venta SET aprobado=true,aprobado_en=now(),aprobado_por=%s,
                       version=version+1 WHERE id=%s""", actor, item)
                flash("Registro aprobado correctamente.", "success")
            elif action == "desaprobar" and order["aprobado"]:
                sql("""UPDATE ordenes_venta SET aprobado=false,aprobado_en=NULL,aprobado_por=NULL,
                       modificado_en=now(),modificado_por=%s,version=version+1 WHERE id=%s""", actor, item)
            elif action == "anular" and order["aprobado"]:
                sql("""UPDATE ordenes_venta SET anulado=true,anulado_en=now(),anulado_por=%s,
                       version=version+1 WHERE id=%s""", actor, item)
            elif action == "borrar" and not order["aprobado"]:
                sql("DELETE FROM ordenes_venta WHERE id=%s", item)
                g.db.commit()
                return redirect(url_for("listing", section="ordenes_venta"), code=303)
            else:
                raise ValueError("El estado de la orden no permite esta acción.")
            g.db.commit()
            return redirect(url_for("sale_order", item=item, refrescar_listado="ordenes_venta"), code=303)
        if order.get("aprobado"):
            raise ValueError("Solo se pueden editar órdenes en borrador.")
        depot = required(one("""SELECT d.id,d.sucursal,s.empresa FROM depositos d
                               JOIN sucursales s ON s.id=d.sucursal WHERE d.id=%s AND d.activo""", field("deposito")),
                         "Seleccioná un depósito activo.")
        client_id = field("cliente") or occasional_sale_customer()
        if client_id:
            required(one("SELECT id FROM clientes WHERE id=%s AND activo", client_id), "Seleccioná un cliente activo.")
        price_list = sale_price_list(depot["sucursal"], client_id, field("lista"), prefer_submitted=True)
        currency = one("SELECT decimales FROM monedas WHERE id=%s", price_list["moneda"])
        places = currency["decimales"]
        condition = field("condicion")
        if condition not in ("Contado", "Crédito", "Cuotas"):
            raise ValueError("Seleccioná una condición de pago.")
        term = field("termino_pago") if condition != "Contado" else None
        if condition != "Contado":
            if not client_id:
                raise ValueError("Seleccioná un cliente para una orden con saldo pendiente.")
            required(one("SELECT id FROM terminos_pago WHERE id=%s AND activo AND tipo=%s", term, condition),
                     "Seleccioná un término compatible.")
        day = date.fromisoformat(required(field("fecha"), "Ingresá la fecha."))
        rules = active_discounts(request.form.getlist("articulo", type=int), day)
        new_lines = []
        for article, quantity in line_sets("articulo", "cantidad"):
            if not (article or quantity):
                continue
            product = required(one("""SELECT a.id,a.codigo,a.nombre,a.unidad,p.precio
                      FROM articulos a JOIN precios p ON p.articulo=a.id
                      WHERE a.id=%s AND a.activo AND p.lista=%s AND p.activo""", article, price_list["id"]),
                      "El artículo no tiene precio activo en la lista de la orden.")
            qty = money(quantity, unit_places(product["unidad"]))
            if qty <= 0:
                raise ValueError("La cantidad debe ser mayor que cero.")
            price = rounded(product["precio"], places)
            gross = rounded(qty * price, places)
            rule = rules.get(product["id"], {})
            percent = rule.get("porcentaje", Decimal(0))
            discount = rounded(gross * percent / 100, places)
            new_lines.append((product["id"], product["codigo"], product["nombre"], product["unidad"],
                              qty, price, rule.get("id"), percent, discount, gross - discount))
        if not new_lines:
            raise ValueError("Agregá al menos un artículo.")
        values = (day, client_id, depot["id"], price_list["id"], price_list["moneda"], condition, term,
                  sum(line[-1] for line in new_lines), g.user["id"])
        if item is None:
            item = one("""INSERT INTO ordenes_venta(empresa_id,fecha,cliente,deposito,lista,moneda,condicion,
                          termino_pago,total,creado_por) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                       depot["empresa"], *values)["id"]
        else:
            sql("""UPDATE ordenes_venta SET fecha=%s,cliente=%s,deposito=%s,lista=%s,moneda=%s,condicion=%s,
                   termino_pago=%s,total=%s,modificado_por=%s,modificado_en=now(),version=version+1 WHERE id=%s""",
                *values, item)
            sql("DELETE FROM orden_venta_articulos WHERE orden=%s", item)
        for line in new_lines:
            sql("""INSERT INTO orden_venta_articulos(empresa_id,orden,articulo,codigo,nombre,unidad,cantidad,costo,
                                                      descuento_regla,descuento_porcentaje,descuento_monto,total)
                   VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""", depot["empresa"], item, *line)
        g.db.commit()
        return redirect(url_for("sale_order", item=item, refrescar_listado="ordenes_venta"), code=303)
    if item is not None and request.args.get("estado") == "1":
        status = ("Anulada" if order["anulado"] else "Borrador" if not order["aprobado"]
                  else "Totalmente facturada" if lines and all(not line["pendiente"] for line in lines)
                  else "Parcialmente facturada" if any(line["facturado"] for line in lines)
                  else "Pendiente")
        return render_template("purchase_order_status.html", item=item, order=order, status=status,
                               lines=lines, invoices=invoices, sales_order=True)
    if item is None and (copy_from := request.args.get("copiar", type=int)) is not None:
        order = one("""SELECT cliente,deposito,lista,moneda,condicion,termino_pago
                       FROM ordenes_venta WHERE id=%s""", copy_from)
        if not order:
            abort(404)
        lines = rows("SELECT * FROM orden_venta_articulos WHERE orden=%s ORDER BY id", copy_from)
    if not order:
        order = {"cliente": occasional_sale_customer()}
    editing = item is None or (request.args.get("editar") == "1" and not invoices and not order["aprobado"] and not order["anulado"])
    audit = {}
    for key, label in (("creado","Creación"),("modificado","Modificación"),("aprobado","Aprobación"),("anulado","Anulación")):
        audit[label] = order.get(key + "_en")
        user_id = order.get(key + "_por")
        if user_id:
            user = one("SELECT usuario FROM usuarios WHERE id=%s", user_id)
            audit["Usuario de " + label.lower()] = user["usuario"] if user else None
    return render_template("sale_order.html", order=order, lines=lines, item=item, editing=editing,
                           invoices=invoices, audit=audit, today=date.today(), depots=option_rows("depositos"),
                           can_dispatch=bool(item and order["aprobado"] and not order["anulado"]
                                             and can_list("salidas_stock")
                                             and sales_dispatch_lines(order["sucursal"], item)),
                           clients=rows("SELECT id,nombre FROM clientes WHERE activo OR id=%s ORDER BY nombre,id", order.get("cliente")),
                           terms=rows("SELECT id,nombre,tipo FROM terminos_pago WHERE activo OR id=%s ORDER BY nombre", order.get("termino_pago")),
                           lists=rows("""SELECT l.id,l.nombre,m.id moneda,m.codigo,m.decimales FROM listas_precios l JOIN monedas m ON m.id=l.moneda
                                         WHERE (l.activo AND m.activo AND m.id=ANY(%s::bigint[])) OR l.id=%s ORDER BY l.nombre,l.id""",
                                      enabled_currency_ids(), order.get("lista")),
                           catalog=article_prices([line["articulo"] for line in lines]) if editing and lines else [])


def sale_order_for_invoice(item, lock=False):
    order = required(one("""SELECT o.*,d.sucursal FROM ordenes_venta o
                           JOIN depositos d ON d.id=o.deposito WHERE o.id=%s"""
                        + (" FOR UPDATE OF o" if lock else ""), item), "Orden de venta inexistente.")
    if not order["aprobado"] or order["anulado"]:
        raise ValueError("La orden de venta debe estar aprobada y vigente.")
    return order


def validate_sale_order_quantities(item, invoice_lines):
    available = {(line["articulo"], line["unidad"]): line for line in rows("""
        SELECT articulo,unidad,min(codigo) codigo,sum(pendiente) pendiente
        FROM orden_venta_avance WHERE orden=%s GROUP BY articulo,unidad""", item)}
    used = {}
    for article, unit, quantity in invoice_lines:
        key = (article, unit)
        line = available.get(key)
        if line is None:
            raise ValueError("La factura contiene un artículo o unidad que no figura en la orden de venta.")
        used[key] = used.get(key, 0) + quantity
        if used[key] > line["pendiente"]:
            raise ValueError(f"La cantidad del artículo {line['codigo']} supera el saldo pendiente de la orden de venta.")


@app.route("/compras/ordenes/nueva", defaults={"item": None}, methods=["GET", "POST"])
@app.route("/compras/ordenes/<int:item>", methods=["GET", "POST"])
def purchase_order(item):
    administrator()
    show_status = item is not None and request.method == "GET" and request.args.get("estado") == "1"
    order = {}
    invoices, lines, receipts = [], [], []
    can_receive = False
    if item is not None:
        order = one("""SELECT o.*,m.codigo moneda_codigo,u.usuario autor,e.usuario editor,p.nombre proveedor_nombre
                      FROM ordenes_compra o JOIN monedas m ON m.id=o.moneda
                      JOIN proveedores p ON p.id=o.proveedor
                      JOIN usuarios u ON u.id=o.creado_por LEFT JOIN usuarios e ON e.id=o.modificado_por
                      WHERE o.id=%s""" + (" FOR UPDATE OF o" if request.method == "POST" else ""), item)
        if not order:
            abort(404)
        invoices = rows("""SELECT id,numero_legal,emision,aprobado,anulado,
                                 (tipo='Compra' AND tipo_compra='Factura' AND actualiza_stock) recibe_stock
                          FROM documentos WHERE orden_compra=%s ORDER BY id DESC""", item)
        receipts = rows("""SELECT e.id,coalesce(e.numero_tipo,e.id) numero,e.fecha,e.aprobado,e.anulado,e.factura_compra,
                                  coalesce(f.numero_legal,f.numero,f.id::text) factura_numero
                           FROM documentos_stock e LEFT JOIN documentos f ON f.id=e.factura_compra
                           WHERE e.tipo='Entrada'
                             AND ((e.factura_compra IS NULL AND e.orden_compra=%s)
                               OR (f.tipo='Compra' AND f.tipo_compra='Factura' AND f.orden_compra=%s))
                           ORDER BY e.id DESC""", item, item)
        invoice_stock = any(i["recibe_stock"] and i["aprobado"] and not i["anulado"] for i in invoices)
        can_receive = order["aprobado"] and not order["anulado"] and not invoice_stock and can_list("entradas_stock") and bool(
            one("""SELECT 1 FROM orden_compra_recepcion r JOIN articulos a ON a.id=r.articulo
                   WHERE r.orden=%s AND r.pendiente>0 AND a.activo AND a.controla_stock AND a.unidad=r.unidad LIMIT 1""", item))
        show_receipts = show_status and (bool(receipts) or any(invoice["recibe_stock"] for invoice in invoices))
        if show_receipts:
            lines = rows("""WITH avance AS (
                               SELECT l.*,least(l.cantidad,greatest(0,coalesce(r.recibido,0) -
                                   coalesce(sum(l.cantidad) OVER (
                                       PARTITION BY l.articulo,l.unidad ORDER BY l.id
                                       ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) +
                                   coalesce(f.cantidad,0) recibido
                               FROM orden_compra_avance l
                               LEFT JOIN orden_compra_recepcion r USING (orden,articulo,unidad)
                               LEFT JOIN LATERAL (
                                   SELECT sum(a.cantidad) cantidad
                                   FROM documento_articulos a JOIN documentos d ON d.id=a.documento
                                   WHERE a.orden_compra_linea=l.id AND d.orden_compra=l.orden
                                     AND d.tipo='Compra' AND d.tipo_compra='Factura'
                                     AND d.actualiza_stock AND d.aprobado AND NOT d.anulado AND a.repone
                               ) f ON true
                               WHERE l.orden=%s
                           )
                           SELECT *,cantidad-recibido pendiente_recibir FROM avance ORDER BY id""", item)
        else:
            lines = rows("""SELECT * FROM orden_compra_avance WHERE orden=%s ORDER BY id""", item)
    if request.method == "POST":
        if invoices or receipts or (item and request.form.get("version", type=int) != order["version"]):
            raise ValueError("La orden cambió o ya tiene facturas o entradas vinculadas.")
        action = field("accion") or "guardar"
        if action != "guardar":
            if not item or order["anulado"]:
                raise ValueError("La orden no admite esta acción.")
            if action == "aprobar" and not order["aprobado"] and lines:
                sql("""UPDATE ordenes_compra SET aprobado=true,aprobado_en=now(),aprobado_por=%s,
                       version=version+1 WHERE id=%s""",g.user["id"],item)
            elif action == "desaprobar" and order["aprobado"]:
                sql("""UPDATE ordenes_compra SET aprobado=false,modificado_en=now(),modificado_por=%s,
                       version=version+1 WHERE id=%s""",g.user["id"],item)
            elif action == "anular" and order["aprobado"]:
                sql("""UPDATE ordenes_compra SET anulado=true,anulado_en=now(),anulado_por=%s,
                       version=version+1 WHERE id=%s""",g.user["id"],item)
            elif action == "borrar" and not order["aprobado"]:
                sql("DELETE FROM ordenes_compra WHERE id=%s",item)
                g.db.commit()
                return redirect(url_for("listing",section="ordenes_compra"))
            else:
                raise ValueError("El estado de la orden no permite esta acción.")
            g.db.commit()
            if action == "aprobar":
                flash("Registro aprobado correctamente.", "success")
            return redirect(url_for("purchase_order", item=item, refrescar_listado="ordenes_compra"), code=303)
        if order.get("aprobado") or order.get("anulado"):
            raise ValueError("Solo se pueden editar órdenes en borrador.")
        day = date.fromisoformat(required(field("fecha"),"Ingresá la fecha."))
        supplier = required(field("proveedor"),"Seleccioná el proveedor.")
        depot = required(field("deposito"),"Seleccioná el depósito.")
        currency = required(one("SELECT id,decimales FROM monedas WHERE id=%s AND (id=ANY(%s::bigint[]) OR id=%s)",
                                field("moneda"), enabled_currency_ids(), order.get("moneda") if item else None),
                            "Seleccioná una moneda habilitada para la empresa.")
        condition = field("condicion")
        if condition not in ("Contado", "Crédito", "Cuotas"):
            raise ValueError("Seleccioná una condición de pago.")
        term = field("termino_pago") if condition != "Contado" else None
        if condition != "Contado":
            required(one("SELECT id FROM terminos_pago WHERE id=%s AND activo AND tipo=%s",term,condition),
                     "Seleccioná un término compatible.")
        new_lines = []
        for article, quantity, cost in line_sets("articulo","cantidad","costo"):
            if not (article or quantity or cost):
                continue
            a = required(one("SELECT id,codigo,nombre,unidad FROM articulos WHERE id=%s AND activo",article),
                         "Seleccioná un artículo activo.")
            qty = money(quantity,unit_places(a["unidad"]))
            if not qty:
                raise ValueError("La cantidad debe ser mayor que cero.")
            price = money(cost,currency["decimales"])
            new_lines.append((a["id"],a["codigo"],a["nombre"],a["unidad"],qty,price,rounded(qty*price,currency["decimales"])))
        if not new_lines:
            raise ValueError("Agregá al menos un artículo.")
        values = (day,supplier,depot,currency["id"],condition,term,sum(r[-1] for r in new_lines),g.user["id"])
        if item:
            sql("""UPDATE ordenes_compra SET fecha=%s,proveedor=%s,deposito=%s,moneda=%s,condicion=%s,
                   termino_pago=%s,total=%s,modificado_por=%s,modificado_en=now(),version=version+1 WHERE id=%s""", *values,item)
            sql("DELETE FROM orden_compra_articulos WHERE orden=%s",item)
        else:
            item = one("""INSERT INTO ordenes_compra(fecha,proveedor,deposito,moneda,condicion,termino_pago,total,creado_por)
                          VALUES(%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",*values)["id"]
        for line in new_lines:
            sql("""INSERT INTO orden_compra_articulos(orden,articulo,codigo,nombre,unidad,cantidad,costo,total)
                   VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",item,*line)
        g.db.commit()
        return redirect(url_for("purchase_order", item=item, refrescar_listado="ordenes_compra"), code=303)
    copy_from = request.args.get("copiar", type=int) if item is None else None
    if copy_from is not None:
        order = one("""SELECT proveedor,deposito,moneda,condicion,termino_pago
                       FROM ordenes_compra WHERE id=%s""", copy_from)
        if not order:
            abort(404)
        lines = rows("""SELECT articulo,codigo,nombre,unidad,cantidad,costo,0 facturado,cantidad pendiente
                        FROM orden_compra_articulos WHERE orden=%s ORDER BY id""", copy_from)
    editing = item is None or (request.args.get("editar") == "1" and not invoices and not receipts and not order["aprobado"] and not order["anulado"])
    status = ("Anulada" if order.get("anulado") else "Borrador" if not order.get("aprobado")
              else "Totalmente facturada" if lines and all(not r["pendiente"] for r in lines)
              else "Parcialmente facturada" if any(r["facturado"] for r in lines) else "Pendiente")
    if show_status:
        return render_template("purchase_order_status.html", item=item, order=order,
                               status=status, lines=lines, invoices=invoices, receipts=receipts, show_receipts=show_receipts)
    audit = {"Creado por":order.get("autor"),"Fecha de creación":order.get("creado_en"),
             "Modificado por":order.get("editor"),"Fecha de modificación":order.get("modificado_en")}
    for prefix,label in (("aprobado","aprobación"),("anulado","anulación")):
        user_id = order.get(prefix+"_por")
        user = one("SELECT usuario FROM usuarios WHERE id=%s",user_id) if user_id else None
        audit["Fecha de "+label] = order.get(prefix+"_en")
        audit["Usuario de "+label] = user["usuario"] if user else None
    audit.update({"Transacción de origen": order.get("transaccion_origen") or "OC",
                  "Número de origen": order.get("numero_transaccion_origen") or 0})
    return render_template("purchase_order.html",order=order,item=item,copy_from=copy_from,invoices=invoices,receipts=receipts,can_receive=can_receive,lines=lines,editing=editing,
                           status=status,audit=audit,suppliers=option_rows("proveedores"),depots=option_rows("depositos"),
                           currencies=rows("SELECT id,codigo,descripcion,decimales FROM monedas WHERE id=ANY(%s::bigint[]) OR id=%s ORDER BY local DESC,codigo",enabled_currency_ids(),order.get("moneda")),
                           terms=rows("SELECT id,nombre,tipo FROM terminos_pago WHERE activo OR id=%s ORDER BY nombre",order.get("termino_pago")),
                           today=date.today())


def has_purchase_followup(item):
    return one("SELECT 1 FROM documentos WHERE origen=%s LIMIT 1", item) is not None


def delete_draft_invoice(item):
    sql("DELETE FROM documento_vencimientos WHERE documento=%s", item)
    sql("DELETE FROM documento_pagos WHERE documento=%s", item)
    sql("DELETE FROM documento_articulos WHERE documento=%s", item)
    sql("DELETE FROM documentos WHERE id=%s", item)


def validate_purchase_fiscal_number(number, stamp, reference=False):
    label = " de la factura referenciada" if reference else " del comprobante"
    if not re.fullmatch(r"[0-9]{3}-[0-9]{3}-[0-9]{7,8}", number or ""):
        raise ValueError(f"Ingresá un número legal válido{label}.")
    if not re.fullmatch(r"[0-9]{8}", stamp or "") or stamp == "00000000":
        raise ValueError(f"Ingresá un timbrado válido de ocho dígitos{label}.")


@app.post("/compras/<int:item>/estado")
def purchase_state(item):
    administrator()
    if g.get("supplier_credits"):
        sql("SELECT pg_advisory_xact_lock(%s,%s)", 29132219, g.user["empresa"])
    doc = one("SELECT * FROM documentos WHERE id=%s AND tipo='Compra' FOR UPDATE", item)
    if doc is None:
        abort(404)
    action = field("accion")
    if action not in ("aprobar", "desaprobar", "anular", "borrar"):
        abort(400)
    if request.form.get("version", type=int) != doc["version_compra"]:
        raise ValueError("La compra cambió. Volvé a abrirla antes de continuar.")
    if action == "borrar":
        if doc["aprobado"] or doc["anulado"]:
            raise ValueError("Solo se pueden borrar compras pendientes.")
        if one("""SELECT 1 FROM movimientos_caja m JOIN documento_pagos p ON p.id=m.pago
                  WHERE p.documento=%s LIMIT 1""", item):
            raise ValueError("La compra tiene pagos registrados en caja y debe conservarse.")
        sql("""UPDATE movimientos_stock SET compra=NULL,concepto=concepto || ' · Compra borrada #' || %s::text
               WHERE compra=%s""", item, item)
        if g.get("purchase_accounting"):
            delete_pending_purchase_journal("FC" if doc["tipo_compra"]=="Factura" else "NCC", item)
        delete_draft_invoice(item)
        g.db.commit()
        return redirect(url_for("listing",section="compras"))
    if doc["anulado"] or doc["aprobado"] != (action != "aprobar"):
        raise ValueError("El estado actual de la compra no permite esta acción.")
    if action in ("desaprobar", "anular") and one(
        "SELECT 1 FROM documentos_stock WHERE factura_compra=%s AND NOT anulado", item
    ):
        raise ValueError("Anulá o borrá primero el movimiento de stock vinculado al documento de compra.")
    if action in ("desaprobar", "anular") and supplier_payments_installed() and one(
        f"SELECT {supplier_paid_expression()} AS pagado FROM documentos d WHERE d.id=%s", item
    )["pagado"]:
        raise ValueError("Desaprobá o anulá primero los pagos a proveedor aplicados a la factura.")
    if action == "desaprobar" and has_purchase_followup(item):
        raise ValueError("La compra tiene documentos posteriores vinculados.")
    if action == "aprobar":
        validate_purchase_fiscal_number(doc["numero_legal"] or doc["numero"], doc["timbrado"])
        if doc["total"] <= 0:
            raise ValueError("El total del comprobante debe ser mayor que cero.")
    invoice = None
    if action == "aprobar" and doc["tipo_compra"] == "Nota de crédito":
        if not doc["origen"]:
            raise ValueError("Seleccioná una única Factura de Compra de origen.")
        invoice = one("""SELECT * FROM documentos
                         WHERE id=%s AND tipo='Compra' AND tipo_compra='Factura' FOR SHARE""", doc["origen"])
        if not invoice or not invoice["aprobado"] or invoice["anulado"]:
            raise ValueError("La factura de origen debe estar aprobada y vigente.")
        validate_purchase_fiscal_number(invoice["numero_legal"] or invoice["numero"], invoice["timbrado"], reference=True)
        if any(doc[key] != invoice[key] for key in ("proveedor", "sucursal", "moneda")):
            raise ValueError("La nota debe conservar el proveedor, la sucursal y la moneda de la factura de origen.")
    if action == "anular" and doc["tipo_compra"] == "Factura" and one("""
        SELECT 1 FROM documentos WHERE origen=%s AND tipo='Compra' AND tipo_compra='Nota de crédito'
          AND aprobado AND NOT anulado LIMIT 1""", item):
        raise ValueError("Desaprobá o anulá primero las notas de crédito aprobadas vinculadas a la factura.")
    sql("SELECT set_config('pos.usuario_stock',%s,true)", str(g.user["id"]))
    if g.get("purchase_accounting") and doc["tipo_compra"]=="Factura":
        post_purchase_invoice(doc,action)
    if g.get("supplier_credits") and doc["tipo_compra"]=="Nota de crédito":
        post_supplier_credit(doc,invoice,action)
    sql("UPDATE documentos SET aprobado=%s,anulado=%s WHERE id=%s", action != "desaprobar", action == "anular", item)
    g.db.commit()
    if action == "aprobar":
        flash("Registro aprobado correctamente.", "success")
    return redirect(url_for("document_view", item=item, refrescar_listado="compras"), code=303)


@app.route("/pos", methods=["GET","POST"])
def quick_sale():
    return document_new("ventas",quick=True)


def sale_serial_preview(issue_date, number=None):
    return one("""SELECT r.id,r.timbrado,r.fecha_inicio,r.fecha_fin,
            r.numero_actual, r.prefijo || '-' || lpad(coalesce(%s,r.numero_actual::text),7,'0') AS numero_previo
            FROM rangos_seriales r JOIN cajas c ON c.id=r.caja
            JOIN sucursales s ON s.id=r.sucursal
            WHERE r.caja=%s AND r.sucursal=%s AND r.tipo_documento='Factura'
              AND r.activo AND %s BETWEEN r.fecha_inicio AND r.fecha_fin AND coalesce(%s::integer,r.numero_actual) BETWEEN r.numero_inicial AND r.numero_final
              AND s.codigo ~ '^[0-9]{1,3}$' AND c.punto_expedicion ~ '^[0-9]{1,3}$'
              AND r.prefijo=lpad(s.codigo,3,'0')||'-'||lpad(c.punto_expedicion,3,'0')""",
            number, g.box["id"], g.box["sucursal"], issue_date, number)

@app.route("/nuevo/<section>", methods=["GET","POST"])
@app.route("/nuevo/notas/<int:source>", methods=["GET","POST"], defaults={"section":"notas"})
def document_new(section,source=None,quick=False,purchase_id=None,viewing=False,sale_id=None,credit_id=None):
    if section not in TYPES:
        abort(404)
    kind = TYPES[section]
    if request.method == "POST" and section in ("ventas", "notas"):
        # POS y factura tradicional: errores JSON para no perder la carga en pantalla.
        g.inline_sale_save = request.headers.get("Accept") == "application/json"

    def saved_document(item):
        refresh_sections = ["ventas", "notas"] if section == "notas" else section
        if kind == "Venta" and quick:
            target = url_for("quick_sale", guardada=item)
        elif kind == "Venta":
            target = sale_after_save_url(item, refresh=refresh_sections)
        else:
            target = url_for("document_view", item=item, refrescar_listado=refresh_sections)
        if g.get("inline_sale_save"):
            if kind == "Venta" and quick:
                saved = one("SELECT id,numero_legal,numero FROM documentos WHERE id=%s", item) or {"id": item}
                return {
                    "url": url_for("quick_sale"),
                    "pos_guardada": {
                        "id": saved["id"],
                        "numero": saved.get("numero_legal") or saved.get("numero") or saved["id"],
                    },
                }
            return {"url": target}
        return redirect(target)

    if kind == "Venta" and not g.box:
        return redirect(url_for("configure_box")) if request.method == "GET" else abort(403)
    if kind != "Venta":
        administrator()
    if kind == "Nota de crédito" and source is None:
        flash("Abrí la factura de venta que querés acreditar.")
        return redirect(url_for("listing",section="ventas"))
    original = None
    credit = None
    prior = []
    if source:
        if not g.box:
            raise ValueError("Asigná una caja para emitir la nota de crédito.")
        original = credit_invoice_source(source, lock=request.method == "POST", except_id=credit_id)
        if credit_id is not None:
            credit = load_credit_note(credit_id, lock=request.method == "POST")
            if not can_edit_credit_note(credit):
                abort(403)
        original["saldo_para_nc"] = sale_balance(original)
        if request.method == "GET":
            original.update(one("""SELECT current_date fecha_nc, s.nombre sucursal_nombre,
                       b.nombre deposito_nombre, t.nombre termino_nombre, lp.nombre lista_nombre,
                       m.codigo moneda_codigo FROM documentos d JOIN sucursales s ON s.id=d.sucursal
                       JOIN depositos b ON b.id=d.deposito JOIN monedas m ON m.id=d.moneda
                       LEFT JOIN terminos_pago t ON t.id=d.termino_pago
                       LEFT JOIN listas_precios lp ON lp.id=d.lista WHERE d.id=%s""", source))
        client = request.args.get("cliente", type=int)
        if client is not None and client != original["cliente"]:
            raise ValueError("La factura debe corresponder al mismo cliente.")
        prior = rows("""SELECT l.*, a.controla_stock, l.cantidad-coalesce((SELECT sum(cantidad)
                      FROM documento_articulos WHERE origen=l.id AND documento IS DISTINCT FROM %s),0) disponible
                      FROM documento_articulos l JOIN articulos a ON a.id=l.articulo
                      WHERE l.documento=%s ORDER BY l.id""",credit_id,source)
    purchase = None
    if purchase_id is not None:
        lock = " FOR UPDATE" if request.method == "POST" else ""
        purchase = one(f"""SELECT d.*, {purchase_balance_expression()} AS saldo_compra_visible
                            FROM documentos d WHERE d.tipo='Compra' AND d.id=%s""" + lock, purchase_id)
        if purchase is None:
            abort(404)
        if not viewing and (purchase["aprobado"] or purchase["anulado"]):
            abort(403)
    sale = None
    if sale_id is not None:
        lock = " FOR UPDATE" if request.method == "POST" else ""
        sale = one("SELECT * FROM documentos WHERE tipo='Venta' AND id=%s" + lock, sale_id)
        if sale is None:
            abort(404)
        if not can_edit_sale(sale):
            abort(403)
        if sale["caja_emision"] != g.box["id"]:
            raise ValueError("Usá la caja de emisión de la factura para editarla.")
    selling_order = None
    if kind == "Venta" and not quick:
        order_id = sale.get("orden_venta") if sale else request.args.get("desde_orden_venta", type=int)
        if order_id is not None:
            if not sale:
                administrator()
            selling_order = sale_order_for_invoice(order_id, lock=request.method == "POST")
            if selling_order["sucursal"] != g.box["sucursal"]:
                raise ValueError("Asigná una caja de la sucursal del depósito de la orden.")
    edited = purchase or sale or credit
    purchase_source = None
    if kind == "Compra" and not purchase:
        source_id = request.form.get("compra_origen", type=int) if request.method == "POST" else request.args.get("desde_factura", type=int)
        if source_id is not None:
            purchase_source = required(one("""SELECT * FROM documentos WHERE id=%s AND tipo='Compra'
                                             AND tipo_compra='Factura'""" + (" FOR SHARE" if request.method == "POST" else ""), source_id), "Factura de origen inexistente.")
    nc_origin = purchase_source
    request_options = []
    if purchase and purchase["tipo_compra"] == "Nota de crédito" and purchase["origen"]:
        nc_origin = one("SELECT * FROM documentos WHERE id=%s AND tipo='Compra' AND tipo_compra='Factura'",purchase["origen"])
    if nc_origin and g.get("supplier_return_requests"):
        request_options = rows("""SELECT id,motivo FROM solicitudes_nc_proveedor
            WHERE proveedor=%s AND (rechazo IS NULL OR id=%s) ORDER BY id DESC""",
            nc_origin["proveedor"],purchase.get("solicitud_nc_proveedor") if purchase else None)
    nc_origin_lines = rows("SELECT * FROM documento_articulos WHERE documento=%s ORDER BY id",nc_origin["id"]) if (
        g.get("supplier_credits") and nc_origin) else []
    order = None
    if kind == "Compra" and not purchase_source:
        order_id = purchase["orden_compra"] if purchase else (
            request.form.get("orden_compra", type=int) if request.method=="POST" else request.args.get("desde_orden", type=int))
        if order_id is not None:
            order = required(one("SELECT * FROM ordenes_compra WHERE id=%s" +
                (" FOR UPDATE" if request.method=="POST" else ""),order_id), "Orden de compra inexistente.")
    if order and not viewing and (not order["aprobado"] or order["anulado"]):
        raise ValueError("La orden debe estar aprobada y vigente para generar una factura.")
    pos_depot = quick_depot() if quick else None
    if request.method == "POST":
        sql("SELECT set_config('pos.usuario_stock',%s,true)", str(g.user["id"]))
        updates_stock = kind in ("Compra", "Venta") and (
            sale_stock_default() if quick else "actualiza_stock" in request.form
        )
        pos_stock_split = None
        purchase_kind = field("tipo_compra") or (purchase["tipo_compra"] if purchase else "Factura")
        if purchase_source:
            purchase_kind = "Nota de crédito"
        supplier_note = g.get("supplier_credits") and kind == "Compra" and purchase_kind == "Nota de crédito"
        supplier_request = request.form.get("solicitud_nc_proveedor",type=int) if supplier_note and g.get("supplier_return_requests") else None
        if supplier_request:
            if not nc_origin or not one("""SELECT 1 FROM solicitudes_nc_proveedor
                WHERE id=%s AND proveedor=%s AND rechazo IS NULL FOR SHARE""",supplier_request,nc_origin["proveedor"]):
                raise ValueError("Seleccioná una solicitud vigente del proveedor de la factura.")
            updates_stock = False
        if supplier_note:
            if not nc_origin or not nc_origin["aprobado"] or nc_origin["anulado"]:
                raise ValueError("Generá la nota desde una Factura de Compra aprobada y vigente.")
            if updates_stock and not nc_origin["actualiza_stock"]:
                raise ValueError("La factura original no actualizó stock.")
        if kind == "Compra":
            if purchase_kind not in ("Factura", "Nota de crédito"):
                raise ValueError("Seleccioná un tipo de documento válido.")
            if purchase and purchase["origen"] and purchase_kind != "Nota de crédito":
                raise ValueError("Una nota de crédito referenciada debe conservar su tipo.")
            if purchase and purchase_kind != purchase["tipo_compra"] and one("SELECT 1 FROM documentos WHERE origen=%s LIMIT 1", purchase["id"]):
                raise ValueError("El documento tiene notas de crédito vinculadas y debe conservar su tipo.")
        if order and (purchase_kind != "Factura" or
                      (field("proveedor"),field("deposito"),field("moneda")) !=
                      (str(order["proveedor"]),str(order["deposito"]),str(order["moneda"]))):
            raise ValueError("La factura debe conservar el proveedor, depósito y moneda de la orden.")
        if edited:
            if request.form.get("version", type=int) != edited["version_compra"]:
                raise ValueError("El documento cambió. Volvé a abrirlo antes de guardar.")
        else:
            nonce = uuid.UUID(field("solicitud") or "")
            existing = one("SELECT id FROM documentos WHERE solicitud=%s AND usuario=%s",nonce,g.user["id"])
            if existing:
                return saved_document(existing["id"])
        if kind == "Venta" and field("tipo_venta") == "Nota de crédito":
            raise ValueError("Seleccioná la factura de venta relacionada antes de guardar la nota de crédito.")
        if quick and not pos_depot:
            raise ValueError("Asigná un depósito de venta válido al usuario para operar el POS.")
        depot_id = pos_depot["id"] if quick else field("deposito")
        if original and not depot_id:
            depot_id = original["deposito"]
        depot = required(one("""SELECT d.*, s.nombre local,s.direccion direccion_local,s.ciudad,
                     e.nombre empresa,e.comercial,e.ruc,e.telefono,e.id empresa_id,e.moneda_local
                     FROM depositos d JOIN sucursales s ON s.id=d.sucursal JOIN empresas e ON e.id=s.empresa
                     WHERE d.id=%s""",depot_id),"Seleccioná un depósito.")
        if original and depot["sucursal"] != original["sucursal"]:
            raise ValueError("El depósito debe pertenecer a la sucursal de la factura de origen.")
        shift_id = (purchase["sesion"] if purchase else None) if kind == "Compra" else field("sesion")
        if kind == "Venta":
            turn = required(one("SELECT id FROM sesiones WHERE caja=%s AND cierre IS NULL",require_box()["id"]),
                            "Abrí el turno de la caja asignada antes de vender.")
            shift_id = turn["id"]
        fixed_cash = purchase and purchase["sesion"]
        if fixed_cash:
            shift_id = purchase["sesion"]
            if purchase["sucursal"] != depot["sucursal"]:
                raise ValueError("La compra con pago registrado en caja debe conservar su sucursal.")
        shift_info = lock_session(shift_id) if shift_id and not fixed_cash else None
        if kind == "Venta" and not shift_info:
            raise ValueError("Abrí y seleccioná una caja para vender.")
        if shift_info and shift_info["sucursal"] != depot["sucursal"]:
            raise ValueError("La caja y el depósito deben pertenecer a la misma sucursal.")
        client_id = original["cliente"] if original else field("cliente") if kind == "Venta" else None
        occasional_id = occasional_sale_customer() if kind == "Venta" else None
        if not sale and not selling_order and not client_id and occasional_id:
            client_id = str(occasional_id)
        if occasional_id and str(occasional_id) == client_id:
            customer = one("SELECT documento,tipo_documento FROM clientes WHERE id=%s AND activo", occasional_id)
            if not valid_occasional_customer(customer):
                raise ValueError("El cliente ocasional debe estar activo y tener un RUC válido.")
        if selling_order and (
            str(selling_order["deposito"]) != str(depot_id)
            or str(selling_order["cliente"] or "") != str(client_id or "")
        ):
            raise ValueError("La factura debe conservar el cliente y el depósito de la orden.")
        currency_id = original["moneda"] if original else field("moneda")
        if supplier_note and (str(nc_origin["proveedor"]),str(nc_origin["moneda"]),nc_origin["sucursal"]) != (
                field("proveedor"),str(currency_id),depot["sucursal"]):
            raise ValueError("La nota debe conservar el proveedor, la moneda y la sucursal de origen.")
        sale_list = None
        if kind == "Venta":
            sale_list = sale_price_list(depot["sucursal"],client_id,field("lista"),prefer_submitted=not quick)
            if field("lista") != str(sale_list["id"]) or currency_id != str(sale_list["moneda"]):
                raise ValueError("La lista de precios o la moneda de esta venta cambió. Recargá la factura antes de guardar.")
        currency = required(one("SELECT id,codigo,para_convertir,decimales FROM monedas WHERE (id=%s OR (%s::bigint IS NULL AND codigo='PYG')) AND (id=ANY(%s::bigint[]) OR %s OR id=%s)",
                                currency_id,currency_id,enabled_currency_ids(),bool(original),
                                purchase["moneda"] if purchase else None), "Seleccioná una moneda habilitada para la empresa.")
        places = currency["decimales"]
        condition = original["condicion"] if original else "Contado" if supplier_note else field("condicion")
        if condition not in ("Contado","Crédito","Cuotas"):
            raise ValueError("Seleccioná una condición de pago.")
        issue_date = one("SELECT current_date hoy")["hoy"]
        if kind == "Compra":
            if not (field("numero") and field("proveedor") and field("emision")):
                raise ValueError("Ingresá proveedor, número y fecha del comprobante.")
            issue_date = date.fromisoformat(field("emision"))
        if (kind == "Venta" and not quick) or original:
            issue_date = date.fromisoformat(required(field("emision"), "Ingresá la fecha de emisión."))
        term_id = original["termino_pago"] if original else field("termino_pago") if condition != "Contado" else None
        if original and not field("motivo"):
            raise ValueError("Ingresá el motivo de la nota de crédito.")
        client = original["copia_ticket"].get("cliente") if original else (
            one("SELECT nombre,documento,tipo_documento,exento FROM clientes WHERE id=%s AND (activo OR NOT %s)", client_id,quick)
            if client_id else None
        )
        if quick and client_id and not client:
            raise ValueError("El cliente seleccionado ya no está activo.")
        if kind == "Venta" and condition != "Contado" and not client:
            raise ValueError("Seleccioná un cliente para una venta con saldo pendiente.")
        exempt = kind == "Venta" and bool(client and client["exento"])
        sale_order_units = []
        previous_units = {}
        unit_source = purchase or purchase_source or sale
        previous_sale_costs = {}
        if sale:
            previous_sale_costs = {(line["articulo"], line["unidad"]): line["costo_unitario_pyg"]
                                   for line in rows("""
                SELECT DISTINCT ON (articulo,unidad) articulo,unidad,costo_unitario_pyg
                FROM documento_articulos WHERE documento=%s AND costo_unitario_pyg IS NOT NULL
                ORDER BY articulo,unidad,id
            """, sale["id"])}
        if unit_source:
            previous_units = {row["articulo"]: row["unidad"] for row in rows(
                "SELECT DISTINCT ON (articulo) articulo,unidad FROM documento_articulos WHERE documento=%s ORDER BY articulo,id", unit_source["id"])}
        previous_barcodes = {}
        if edited:
            previous_barcodes = {line["articulo"]: line["barras"] for line in rows(
                """SELECT DISTINCT ON (articulo) articulo,barras FROM documento_articulos
                   WHERE documento=%s ORDER BY articulo,id""", edited["id"])}
        barcodes = {}
        discount_percentages = []
        rules = sale_discounts(request.form.getlist("articulo", type=int), issue_date, selling_order) if kind == "Venta" else {}
        prepared = []
        prepared_vale_beneficiaries = []
        order_lines = {r["id"]: r for r in rows("SELECT * FROM orden_compra_avance WHERE orden=%s", order["id"])} if order else {}
        linked_lines = request.form.getlist("orden_compra_linea") if order else []
        claimed = {}
        line_references = []
        if order and len(linked_lines) != len(request.form.getlist("articulo")):
            raise ValueError("Falta la referencia a una línea de la orden.")
        if original:
            for l in prior:
                qty = money(field(f"cantidad_{l['id']}") or "0",precision_for("unidades_medida", l["unidad"], 3))
                if qty > l["disponible"]:
                    raise ValueError("La cantidad supera el saldo disponible de la línea original.")
                if qty:
                    barcodes[(True, l["id"])] = l["barras"]
                    discount_percentages.append(l["descuento_porcentaje"])
                    line_references.append((None, l["unidad"]))
                    previous = l["cantidad"]-l["disponible"]
                    def proportional(value):
                        return rounded(value*(previous+qty)/l["cantidad"],places)-rounded(value*previous/l["cantidad"],places)
                    prepared.append((l["articulo"],l["id"],l["codigo"],l["descripcion"],qty,l["precio"],
                                     proportional(l["descuento"]),l["regla"],l["iva"],proportional(l["importe_iva"]),
                                     proportional(l["total"]),bool(field(f"repone_{l['id']}")) and l["controla_stock"]))
            for article, quantity, price in line_sets("articulo", "cantidad", "costo"):
                if not article and not quantity and not price:
                    continue
                service = required(one("""SELECT * FROM articulos WHERE id=%s AND NOT controla_stock
                                            AND (activo OR EXISTS (SELECT 1 FROM documento_articulos
                                                WHERE documento=%s AND articulo=articulos.id))""", article, credit_id),
                                   "Seleccioná un artículo que no actualice stock.")
                qty = money(quantity, unit_places(service["unidad"]))
                unit_price = money(price, places)
                net = rounded(qty * unit_price, places)
                if qty <= 0 or net <= 0:
                    raise ValueError("Ingresá cantidad e importe mayores que cero para el artículo de servicio.")
                tax_rate = Decimal(0) if client and client.get("exento") else service["iva"]
                tax = rounded(net * tax_rate / (100 + tax_rate), places)
                prepared.append((service["id"], None, service["codigo"], service["nombre"], qty, unit_price,
                                 Decimal(0), None, tax_rate, tax, net, False))
                line_references.append((None, service["unidad"]))
                discount_percentages.append(Decimal(0))
                barcodes[(False, service["id"])] = service["barras"]
            updates_stock = any(line[-1] for line in prepared)
        else:
            purchase_line_accounts = []
            nc_lines = {str(line["id"]):line for line in nc_origin_lines}
            nc_references = request.form.getlist("renglon_factura_origen") if supplier_note else []
            nc_modes = request.form.getlist("tipo_renglon_nc") if supplier_note else []
            nc_details = []
            if supplier_note and not len(nc_references)==len(nc_modes)==len(request.form.getlist("articulo")):
                raise ValueError("Volvé a abrir la nota para cargar sus renglones de origen.")
            purchase_centers = request.form.getlist("centro_costo_compra") if kind=="Compra" and g.get("purchase_accounting") else None
            purchase_tax_rates = request.form.getlist("iva_compra") if purchase_centers is not None else None
            if purchase_centers is not None and not len(purchase_centers)==len(purchase_tax_rates)==len(request.form.getlist("articulo")):
                raise ValueError("Volvé a abrir la factura para cargar el detalle contable.")
            vale_opts = sale_options_for_vales() if kind == "Venta" else {"grupo_vales": None}
            vale_beneficiaries = request.form.getlist("vale_beneficiario") if kind == "Venta" else []
            for idx,(article,quantity,cost) in enumerate(line_sets("articulo","cantidad","costo")):
                if not article and not quantity and not cost:
                    continue
                a = required(one("SELECT * FROM articulos WHERE id=%s AND (activo OR NOT %s)",article,quick),"Seleccioná un artículo.")
                barcodes[(False, a["id"])] = previous_barcodes.get(a["id"], a["barras"])
                is_vale_line = bool(
                    kind == "Venta" and article_matches_vale_group(a.get("grupo"), vale_opts["grupo_vales"])
                )
                if is_vale_line:
                    occasional_id = occasional_sale_customer()
                    if not client_id or (occasional_id and str(client_id) == str(occasional_id)):
                        raise ValueError(
                            "No se pueden vender vales de compras a Consumidor final. "
                            "Seleccioná un cliente identificado."
                        )
                    beneficiary = (
                        vale_beneficiaries[idx].strip()
                        if idx < len(vale_beneficiaries) and vale_beneficiaries[idx]
                        else VALE_BENEFICIARIO_DEFAULT
                    )
                    if not beneficiary:
                        raise ValueError("Ingresá el beneficiario del vale.")
                    prepared_vale_beneficiaries.append(beneficiary)
                else:
                    prepared_vale_beneficiaries.append(None)
                order_line = order_lines.get(int(linked_lines[idx] or 0)) if order else None
                if order and (not order_line or order_line["articulo"] != a["id"]):
                    raise ValueError("La línea debe corresponder al artículo de la orden.")
                nc_line = nc_lines.get(nc_references[idx]) if supplier_note else None
                commercial = bool(supplier_note and nc_modes[idx]=="descuento")
                if supplier_note and nc_modes[idx] not in ("original","descuento","devolucion"):
                    raise ValueError("Seleccioná el tipo de renglón de la nota.")
                if commercial and a["controla_stock"]:
                    raise ValueError("Usá un artículo sin control de stock para el descuento comercial.")
                if supplier_note and (not nc_line or (not commercial and nc_line["articulo"] != a["id"])):
                    raise ValueError("Seleccioná el renglón correspondiente de la factura original en la pestaña Fiscal.")
                physical = bool(supplier_note and nc_modes[idx]=="devolucion")
                if physical and (not supplier_request or not nc_line["repone"] or not a["controla_stock"]):
                    raise ValueError("La devolución física requiere una solicitud y un artículo de stock de la factura.")
                unit = a["unidad"] if commercial else nc_line["unidad"] if nc_line else order_line["unidad"] if order_line else previous_units.get(a["id"], a["unidad"])
                if supplier_note:
                    nc_details.append((unit,commercial))
                if selling_order:
                    sale_order_units.append(unit)
                qty = money(quantity,unit_places(unit))
                if is_vale_line and qty != qty.to_integral_value():
                    raise ValueError(
                        f"{a['nombre']}: los artículos de vales de compras solo admiten cantidades enteras."
                    )
                if order_line:
                    key = order_line["id"]
                    claimed[key] = claimed.get(key,0) + qty
                    if claimed[key] > order_line["pendiente"]:
                        raise ValueError("La cantidad supera el saldo pendiente de una línea de la orden.")
                if not qty:
                    raise ValueError("La cantidad debe ser mayor que cero.")
                rule = None
                if kind == "Venta":
                    price = required(one("SELECT precio FROM precios WHERE lista=%s AND articulo=%s AND activo",
                                         sale_list["id"],a["id"]),f"{a['nombre']} no tiene precio activo en la lista de la venta.")["precio"]
                    rule = rules.get(a["id"])
                else:
                    price = money(cost,places)
                rate = a["iva"]
                if purchase_centers is not None:
                    selected_rate = purchase_tax_rates[idx]
                    if selected_rate not in ("", "0", "5", "10"):
                        raise ValueError("Seleccioná Exento, IVA 5 % o IVA 10 %.")
                    if selected_rate:
                        rate = Decimal(selected_rate)
                if nc_line:
                    rate = nc_line["iva"]
                if exempt:
                    price = rounded(price * 100 / (100 + rate),places)
                    rate = Decimal(0)
                gross = rounded(qty*price,places)
                percent = rule["porcentaje"] if rule else Decimal(0)
                discount_percentages.append(percent)
                discount = rounded(gross*percent/100,places)
                net = gross-discount
                tax = rounded(net*rate/(100+rate),places)
                prepared.append((a["id"],nc_line["id"] if nc_line else None,a["codigo"],a["nombre"],qty,price,discount,rule["id"] if rule else None,
                                 rate,tax,net,(physical if supplier_request else not commercial and nc_line["repone"]) if nc_line else a["controla_stock"] and (kind != "Venta" or updates_stock)))
                if purchase_centers is not None:
                    center = nc_line["centro_costo_compra"] if nc_line else purchase_centers[idx] or None
                    if not nc_line:
                        validate_purchase_cost_center(center,depot["sucursal"])
                    purchase_line_accounts.append(center)
                if order_line:
                    line_references.append((order_line["id"],unit))
        if selling_order:
            validate_sale_order_quantities(selling_order["id"], (
                (line[0], unit, line[4]) for line, unit in zip(prepared, sale_order_units)
            ))
        if not prepared:
            raise ValueError("Ingresá al menos una línea con cantidad.")
        if quick and kind == "Venta" and updates_stock:
            available_stock, shortage_stock = split_pos_stock_quantities(depot["id"], prepared)
            if shortage_stock:
                updates_stock = False
                pos_stock_split = (available_stock, shortage_stock)
                prepared = [(*line[:-1], False) for line in prepared]
        total = sum(l[10] for l in prepared)
        payment_rows = list(line_sets("tipo_pago", "importe", "referencia"))
        metodos = request.form.getlist("metodo_tarjeta")
        cuotas_list = request.form.getlist("cuotas_tarjeta")
        tarjetas = request.form.getlist("tarjeta_ultimos")
        cupones = request.form.getlist("cupon_tarjeta")
        while len(metodos) < len(payment_rows):
            metodos.append("")
            cuotas_list.append("0")
            tarjetas.append("")
            cupones.append("")
        payments = []
        for index, (medio, amount, ref) in enumerate(payment_rows):
            if not (medio or amount or ref):
                continue
            payments.append((
                medio, money(amount, places), ref,
                (metodos[index] or "").strip(),
                (cuotas_list[index] or "0").strip(),
                (tarjetas[index] or "").strip(),
                (cupones[index] or "").strip(),
            ))
        if fixed_cash:
            recorded = rows("SELECT tipo_pago,importe,referencia FROM documento_pagos WHERE documento=%s ORDER BY id", purchase["id"])
            if [(p[0], p[1], p[2]) for p in payments] != [(str(p["tipo_pago"]),p["importe"],p["referencia"]) for p in recorded] or currency["id"] != purchase["moneda"]:
                raise ValueError("La compra con pago registrado en caja debe conservar sus pagos y moneda.")
        paid = sum(p[1] for p in payments)
        apply_credit = request.form.get("credito_proveedor_aplicado",type=int) if (
            g.get("supplier_credits") and kind == "Compra" and purchase_kind == "Factura") else None
        credit_amount = money(field("importe_credito_proveedor") or "0",places) if (
            g.get("supplier_credits") and kind == "Compra" and purchase_kind == "Factura") else 0
        if bool(apply_credit) != (credit_amount > 0) or credit_amount < 0 or paid + credit_amount > total:
            raise ValueError("Revisá el importe de saldo a favor aplicado a la factura.")
        if supplier_note:
            if paid > total:
                raise PaymentValidationError("El reintegro supera el total de la nota.")
        elif original:
            if total <= 0 or total > original["total"]:
                raise ValueError("El total de la nota debe ser mayor que cero y no puede superar el de la factura.")
            if paid > credit_refund_due(original, total, original["saldo_para_nc"]):
                raise PaymentValidationError("El reintegro excede el importe que corresponde devolver.")
        elif condition == "Contado" and total != paid + credit_amount:
            raise PaymentValidationError("Los pagos o reintegros deben sumar el importe del documento: "+currency["codigo"]+" "+format(total,f".{places}f"))
        if not original and not supplier_note and condition != "Contado" and paid:
            raise PaymentValidationError("Los pagos de esta operación se registran al cancelar el saldo.")
        schedule = [] if original or supplier_note else payment_schedule(condition,term_id,issue_date,total,places)
        if kind == "Compra" and not supplier_note and condition == "Cuotas":
            schedule = purchase_installments(schedule,total,places)
        purchase_balance = total if kind == "Compra" and condition != "Contado" else 0
        due = schedule[0][1] if schedule else issue_date if kind == "Venta" and condition == "Contado" else None
        emission_type = None
        if kind == "Compra":
            if condition == "Contado":
                due = issue_date
            emission_type = field("tipo_emision_comprobante")
            if emission_type and emission_type not in ("Manual","Virtual","Electrónico"):
                raise ValueError("Seleccioná un tipo de emisión válido.")
            if not emission_type:
                emission_type = (purchase or purchase_source or {}).get("tipo_emision_comprobante")
                if not purchase and not emission_type:
                    emission_type = "Manual"
        capture_rates = g.get("invoice_exchange_rates") and (
            kind == "Venta" or (kind == "Compra" and purchase_kind == "Factura"))
        rate_source = original
        secondary_id = secondary_rate = quotes = None
        if capture_rates:
            secondary_id = one("SELECT moneda_secundaria FROM empresas WHERE id=%s", depot["empresa_id"])["moneda_secundaria"]
            if not secondary_id or secondary_id == depot["moneda_local"]:
                raise ValueError("Configurá una moneda secundaria distinta de la principal en Empresa.")
            if (edited and field("recotizar_moneda") != "1" and edited["moneda"] == currency["id"]
                    and edited["moneda_local"] == depot["moneda_local"]
                    and edited.get("moneda_secundaria") == secondary_id and edited.get("tasa_secundaria")):
                rate_source = edited
                secondary_rate = edited["tasa_secundaria"]
            else:
                quotes = invoice_exchange_rates(depot["empresa_id"], depot["moneda_local"], kind, issue_date)
                secondary_quote = required(quotes.get(secondary_id), "Falta una tasa activa para la moneda secundaria.")
                secondary_rate = normalized_invoice_rate(secondary_quote["tasa"], secondary_quote["para_convertir"])
                if not secondary_rate:
                    raise ValueError("La tasa de la moneda secundaria no se puede expresar con ocho decimales.")
        local_id,rate_id,rate,conversion,local_total = document_rate(kind,depot,currency,issue_date,rate_source,total,quotes)
        if capture_rates and not normalized_invoice_rate(rate, conversion):
            raise ValueError("La tasa de la moneda de la factura no se puede expresar con ocho decimales.")
        if original and paid and not shift_id:
            raise ValueError("Seleccioná la caja que realiza el reintegro.")
        issue_box = require_box() if kind != "Compra" else None
        if issue_box and issue_box["sucursal"] != depot["sucursal"]:
            raise ValueError("La caja de emisión debe pertenecer a la sucursal del documento.")
        legal_number = field("numero") if kind == "Compra" else None
        if legal_number and re.fullmatch(r"[0-9]{1,3}-[0-9]{1,3}-[0-9]{1,7}", legal_number):
            legal_number = "-".join(part.zfill(width) for part,width in zip(legal_number.split("-"), (3,3,7)))
        if kind == "Compra":
            validate_purchase_fiscal_number(legal_number, field("timbrado"))
            if total <= 0:
                raise ValueError("El total del comprobante debe ser mayor que cero.")
            if purchase_kind == "Nota de crédito":
                if not nc_origin:
                    raise ValueError("Generá la nota desde la factura de compra referenciada.")
                validate_purchase_fiscal_number(nc_origin["numero_legal"] or nc_origin["numero"], nc_origin["timbrado"], reference=True)
        start_stamp = field("inicio_timbrado") if kind == "Compra" else None
        end_stamp = field("fin_timbrado") if kind == "Compra" else None
        if start_stamp or end_stamp:
            if not (start_stamp and end_stamp and date.fromisoformat(start_stamp)<=issue_date<=date.fromisoformat(end_stamp)):
                raise ValueError("Completá ambas fechas de timbrado y verificá que la emisión esté dentro de su vigencia.")
        snapshot = {k:depot[k] for k in ("empresa","comercial","ruc","telefono","local","direccion_local","ciudad")}
        snapshot.update(cliente=client, papel=purchase["copia_ticket"].get("papel",80) if fixed_cash else shift_info["papel"] if shift_info else 80,
                        caja=purchase["copia_ticket"].get("caja") if fixed_cash else shift_info["codigo"] if shift_info else None)
        if kind in ("Venta", "Nota de crédito"):
            if computer_print_model_installed():
                model = None
                if fixed_cash:
                    model = purchase["copia_ticket"].get("modelo_documento")
                elif shift_info:
                    model = shift_info.get("modelo_documento")
                if not model and g.box:
                    model = one("""SELECT t.modelo_documento FROM cajas c
                                   JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])
                    model = model["modelo_documento"] if model else None
                if model in MODEL_DOCUMENTO_LABELS:
                    snapshot["modelo_documento"] = model
                    snapshot["papel"] = PAPER_WIDTH_BY_MODEL[model]
                print_mode = None
                if fixed_cash:
                    print_mode = purchase["copia_ticket"].get("modo_impresion")
                elif shift_info:
                    print_mode = shift_info.get("modo_impresion")
                if not print_mode and g.box:
                    box_mode = one("""SELECT t.modo_impresion FROM cajas c
                                      JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])
                    print_mode = box_mode["modo_impresion"] if box_mode else None
                if print_mode in MODO_IMPRESION_LABELS:
                    snapshot["modo_impresion"] = print_mode
                if computer_show_receipt_installed():
                    show_receipt = None
                    if fixed_cash:
                        show_receipt = purchase["copia_ticket"].get("mostrar_comprobante")
                    elif shift_info:
                        show_receipt = shift_info.get("mostrar_comprobante")
                    if not show_receipt and g.box:
                        box_show = one("""SELECT t.mostrar_comprobante FROM cajas c
                                          JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])
                        show_receipt = box_show["mostrar_comprobante"] if box_show else None
                    if show_receipt in MOSTRAR_COMPROBANTE_LABELS:
                        snapshot["mostrar_comprobante"] = show_receipt
                printer_name = None
                if fixed_cash:
                    printer_name = purchase["copia_ticket"].get("impresora")
                elif shift_info:
                    printer_name = shift_info.get("impresora")
                if not printer_name and g.box:
                    box_printer = one("""SELECT t.impresora FROM cajas c
                                         JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])
                    printer_name = box_printer["impresora"] if box_printer else None
                if (printer_name or "").strip():
                    snapshot["impresora"] = printer_name.strip()
                if computer_ticket_codepage_installed():
                    codepage = None
                    if fixed_cash:
                        codepage = purchase["copia_ticket"].get("pagina_codigo_ticket")
                    elif shift_info:
                        codepage = shift_info.get("pagina_codigo_ticket")
                    if not codepage and g.box:
                        box_cp = one("""SELECT t.pagina_codigo_ticket FROM cajas c
                                        JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])
                        codepage = box_cp["pagina_codigo_ticket"] if box_cp else None
                    if codepage in PAGINA_CODIGO_TICKET:
                        snapshot["pagina_codigo_ticket"] = codepage
            snapshot["datos_fiscales"] = {key: value for key, value in sale_print_options().items() if value and key not in ("venta_genera_cdc", "venta_tipo_contribuyente", "venta_copias", "venta_papel", "venta_imprime_actividades")}
        if credit:
            if credit["numero_legal"] and issue_date != credit["emision"]:
                raise ValueError("Conservá la fecha de emisión asociada al número legal de la Nota de Crédito.")
            doc = credit["id"]
            sql("""UPDATE documentos SET deposito=%s,sesion=%s,emision=%s,motivo=%s,total=%s,copia_ticket=%s,
                       total_local=%s,caja_emision=CASE WHEN numero_legal IS NULL THEN %s ELSE caja_emision END,
                       actualiza_stock=%s,version_compra=version_compra+1,
                       compra_editado_en=now(),compra_editado_por=%s WHERE id=%s""",
                depot["id"],shift_id,issue_date,field("motivo"),total,Jsonb(snapshot),
                local_total,issue_box["id"],updates_stock,g.user["id"],doc)
            sql("DELETE FROM documento_pagos WHERE documento=%s",doc)
            sql("DELETE FROM documento_articulos WHERE documento=%s",doc)
        elif purchase:
            doc = purchase["id"]
            sql("""UPDATE documentos SET sucursal=%s,deposito=%s,proveedor=%s,sesion=%s,emision=%s,
                       numero=%s,timbrado=%s,condicion=%s,vencimiento=%s,total=%s,copia_ticket=%s,moneda=%s,
                       termino_pago=%s,moneda_local=%s,tasa_cambio=%s,tasa_aplicada=%s,conversion=%s,total_local=%s,
                       numero_legal=%s,inicio_timbrado=%s,fin_timbrado=%s,actualiza_stock=%s,tipo_compra=%s,saldo_compra=%s,tipo_emision_comprobante=%s WHERE id=%s""",
                depot["sucursal"],depot["id"],field("proveedor"),shift_id,issue_date,legal_number,field("timbrado"),
                condition,due,total,Jsonb(snapshot),currency["id"],term_id,local_id,rate_id,rate,conversion,
                local_total,legal_number,start_stamp,end_stamp,updates_stock,purchase_kind,purchase_balance,emission_type,doc)
            sql("DELETE FROM documento_vencimientos WHERE documento=%s",doc)
            if not fixed_cash:
                sql("DELETE FROM documento_pagos WHERE documento=%s",doc)
            sql("DELETE FROM documento_articulos WHERE documento=%s",doc)
        elif sale:
            doc = sale["id"]
            serial_id, number = sale["rango_serial"], sale["numero"]
            stamp, stamp_start, stamp_end = sale["timbrado"], sale["inicio_timbrado"], sale["fin_timbrado"]
            if sale["numero_legal"] and issue_date != sale["emision"]:
                raise ValueError("La fecha de una factura con número legal asignado debe conservarse.")
            if issue_date != sale["emision"]:
                serial = sale_serial_preview(issue_date, number) if stamp_start and stamp_end and stamp_start <= issue_date <= stamp_end else None
                if not serial or serial["id"] != serial_id:
                    serial = required(sale_serial_preview(issue_date),
                                      "No hay un rango vigente de Factura para esta fecha y caja.")
                    number = str(serial["numero_actual"])
                serial_id = serial["id"]
                stamp, stamp_start, stamp_end = serial["timbrado"], serial["fecha_inicio"], serial["fecha_fin"]
            sql("""UPDATE documentos SET deposito=%s,cliente=%s,sesion=%s,lista=%s,emision=%s,
                       condicion=%s,vencimiento=%s,total=%s,copia_ticket=%s,moneda=%s,termino_pago=%s,
                       moneda_local=%s,tasa_cambio=%s,tasa_aplicada=%s,conversion=%s,total_local=%s,
                       rango_serial=%s,numero=%s,timbrado=%s,inicio_timbrado=%s,fin_timbrado=%s,
                       actualiza_stock=%s,version_compra=version_compra+1,compra_editado_en=now(),compra_editado_por=%s WHERE id=%s""",
                depot["id"],client_id,shift_id,sale_list["id"],issue_date,condition,due,total,Jsonb(snapshot),
                currency["id"],term_id,local_id,rate_id,rate,conversion,local_total,
                serial_id,number,stamp,stamp_start,stamp_end,updates_stock,g.user["id"],doc)
            sql("DELETE FROM documento_vencimientos WHERE documento=%s",doc)
            sql("DELETE FROM documento_pagos WHERE documento=%s",doc)
            sql("DELETE FROM documento_articulos WHERE documento=%s",doc)
        else:
            result = one("""INSERT INTO documentos(tipo,sucursal,deposito,cliente,proveedor,origen,sesion,usuario,
                         lista,emision,numero,timbrado,condicion,vencimiento,motivo,total,copia_ticket,solicitud,moneda,termino_pago,moneda_local,tasa_cambio,tasa_aplicada,conversion,total_local,caja_emision,numero_legal,inicio_timbrado,fin_timbrado,actualiza_stock,tipo_compra,saldo_compra,numero_legal_origen,orden_compra,tipo_emision_comprobante)
                         VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,coalesce(%s::date,current_date),%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                         ON CONFLICT(solicitud) DO NOTHING RETURNING id""",
                         kind,depot["sucursal"],depot["id"],client_id,field("proveedor") if kind=="Compra" else None,
                         purchase_source["id"] if purchase_source else source,shift_id,g.user["id"],sale_list["id"] if sale_list else original["lista"] if original else None,issue_date,
                         legal_number,field("timbrado") if kind=="Compra" else None,
                         condition,due,field("motivo"),total,Jsonb(snapshot),nonce,currency["id"],term_id,local_id,rate_id,rate,conversion,local_total,issue_box["id"] if issue_box else None,legal_number,start_stamp,end_stamp,updates_stock,purchase_kind,purchase_balance,
                         (purchase_source["numero_legal"] or purchase_source["numero"]) if purchase_source else original["numero_legal"] if original else None,
                         order["id"] if order else None,emission_type)
            if not result:
                existing = required(one("SELECT id FROM documentos WHERE solicitud=%s AND usuario=%s",nonce,g.user["id"]),
                                    "Solicitud duplicada.")
                return saved_document(existing["id"])
            doc = result["id"]
        if g.get("supplier_credits") and kind == "Compra":
            sql("UPDATE documentos SET credito_proveedor_aplicado=%s,importe_credito_proveedor=%s WHERE id=%s",
                apply_credit,credit_amount,doc)
        if supplier_note and g.get("supplier_return_requests"):
            sql("UPDATE documentos SET solicitud_nc_proveedor=%s WHERE id=%s",supplier_request,doc)
        if capture_rates:
            sql("UPDATE documentos SET moneda_secundaria=%s,tasa_secundaria=%s WHERE id=%s", secondary_id,secondary_rate,doc)
        if selling_order and not sale:
            sql("UPDATE documentos SET orden_venta=%s WHERE id=%s", selling_order["id"], doc)
        draft_sale = not quick and kind in ("Venta", "Nota de crédito")
        for number, deadline, amount in schedule:
            sql("INSERT INTO documento_vencimientos(documento,numero_cuota,vencimiento,importe) VALUES(%s,%s,%s,%s)",
                doc,number,deadline,amount)
        stock_changes = []
        for index, l in enumerate(prepared):
            linked_id, linked_unit = line_references[index] if order or original else (
                None, nc_details[index][0] if supplier_note else sale_order_units[index] if selling_order else previous_units.get(l[0])
            )
            line = one("""INSERT INTO documento_articulos(documento,articulo,origen,codigo,descripcion,cantidad,
                        precio,descuento,regla,iva,importe_iva,total,repone,unidad,orden_compra_linea,barras,costo_unitario_pyg,descuento_porcentaje)
                        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        doc,*l[:-1],l[-1] if kind in ("Nota de crédito","Compra") or draft_sale else False,
                        linked_unit,linked_id,barcodes[(True, l[1]) if original and l[1] is not None else (False, l[0])],
                        previous_sale_costs.get((l[0], linked_unit)),discount_percentages[index])
            if kind=="Compra" and g.get("purchase_accounting"):
                sql("UPDATE documento_articulos SET centro_costo_compra=%s WHERE id=%s",
                    purchase_line_accounts[index],line["id"])
            if supplier_note and nc_details[index][1]:
                sql("UPDATE documento_articulos SET descuento_comercial_nc=true WHERE id=%s",line["id"])
            if kind == "Venta" and index < len(prepared_vale_beneficiaries) and prepared_vale_beneficiaries[index]:
                sql(
                    "UPDATE documento_articulos SET vale_beneficiario=%s WHERE id=%s",
                    prepared_vale_beneficiaries[index],
                    line["id"],
                )
            if l[-1] and kind != "Compra" and not draft_sale:
                stock_changes.append((l[0], line["id"], l[4], index + 1, l[2], l[3]))
        for article, line_id, quantity, number, code, name in sorted(stock_changes):
            change_stock(depot["id"], article, -quantity if kind == "Venta" else quantity,
                         kind, doc=line_id, invoice_line=(number, code, name))
        for payment_type, amount, ref, metodo_tarjeta, cuotas_tarjeta, tarjeta_ultimos, cupon_tarjeta in (
                [] if fixed_cash else payments):
            if not payment_type or not amount:
                raise PaymentValidationError("Cada pago debe tener un medio e importe mayor que cero.")
            payment = required(one("""SELECT t.medio,m.nombre AS medio_nombre,t.mostrar_en_pos
                                       FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
                                       WHERE t.id=%s AND t.moneda=%s AND t.activo AND m.activo FOR SHARE OF t""",
                                   payment_type,currency["id"]), "El tipo de pago debe estar activo y usar la moneda del documento.")
            if quick and not payment["mostrar_en_pos"]:
                raise PaymentValidationError("Ese tipo de pago no está habilitado para la factura POS.")
            cuotas_value = 0
            metodo_value = None
            tarjeta_value = None
            cupon_value = None
            if payment["medio_nombre"] in ("Tarjeta de crédito", "Tarjeta de débito"):
                metodo_value = (metodo_tarjeta or "Manual").strip()
                if metodo_value not in ("Bancard", "Dinelco", "Manual"):
                    raise PaymentValidationError("Seleccioná el método de cobro con tarjeta (Bancard, Dinelco o Manual).")
                if payment["medio_nombre"] == "Tarjeta de crédito":
                    try:
                        cuotas_value = int(cuotas_tarjeta or 0)
                    except (TypeError, ValueError):
                        raise PaymentValidationError("Revisá la cantidad de cuotas del pago con tarjeta.") from None
                    if cuotas_value == 1 or cuotas_value < 0:
                        raise PaymentValidationError("Las cuotas deben ser 0 (sin cuotas) o al menos 2.")
                else:
                    cuotas_value = 0
                tarjeta_value = (tarjeta_ultimos or "").strip()
                cupon_value = (cupon_tarjeta or ref or "").strip()
                if metodo_value == "Manual":
                    if not re.fullmatch(r"\d{4}", tarjeta_value or ""):
                        raise PaymentValidationError("Ingresá los 4 últimos números de la tarjeta.")
                    if not cupon_value:
                        raise PaymentValidationError("Ingresá el número de cupón del voucher.")
                    if len(cupon_value) > 10:
                        raise PaymentValidationError("El número de cupón admite hasta 10 dígitos.")
                ref = cupon_value or ref
            if payment["medio_nombre"] == "Transferencia":
                ref = (ref or "").strip()
                if not ref:
                    raise PaymentValidationError("Ingresá el número de transacción bancaria en Referencia.")
            cash = payment_count_for_shift(shift_id,payment_type,currency["id"]) if shift_id and not draft_sale else None
            operation = "Reintegro" if supplier_note else {"Venta":"Cobro","Compra":"Pago","Nota de crédito":"Reintegro"}[kind]
            cheque = None
            vale = None
            if kind == "Venta" and condition == "Contado" and payment["medio_nombre"] == "Cheque" and can_list("cheques_clientes") and sale_cheques_installed():
                occasional_id = occasional_sale_customer()
                if not client_id or (occasional_id and int(client_id) == int(occasional_id)):
                    raise PaymentValidationError("No se permiten pagos con cheque para Consumidor final.")
                if not ref or not ref.startswith("CHQ:") or not ref[4:].isascii() or not ref[4:].isdecimal():
                    raise PaymentValidationError("Seleccioná un cheque de cliente para el pago.")
                cheque = required(one("""SELECT id,numero_cheque FROM cheques_clientes
                    WHERE id=%s AND moneda=%s AND monto=%s AND cliente=%s
                      AND estado='Registrado' FOR UPDATE""",
                    ref[4:],currency["id"],amount,client_id),
                    "Seleccioná un cheque disponible del cliente, con la misma moneda e importe.")
                if receipt_multi_installed() and one("SELECT 1 FROM recibos_cheques WHERE cheque=%s",cheque["id"]):
                    raise PaymentValidationError("Ese cheque ya está vinculado a un recibo.")
                if one("SELECT id FROM documento_pagos WHERE cheque_cliente=%s",cheque["id"]):
                    raise PaymentValidationError("Ese cheque ya está vinculado a otro pago.")
                if finance_cheques_installed() and one("SELECT 1 FROM movimiento_financiero_pagos WHERE cheque_cliente=%s",cheque["id"]):
                    raise PaymentValidationError("Ese cheque ya está vinculado a un movimiento financiero.")
                ref = f'Cheque Nro. {cheque["numero_cheque"]}'
            if kind == "Venta" and condition == "Contado" and payment["medio_nombre"] == "Vale":
                if not vales_schema_installed():
                    raise PaymentValidationError("Instalá vales de compras antes de canjear.")
                occasional_id = occasional_sale_customer()
                if not client_id or (occasional_id and int(client_id) == int(occasional_id)):
                    raise PaymentValidationError(
                        "No se permiten pagos con vale para Consumidor final. Cambiá el cliente."
                    )
                if not ref or not ref.startswith("VALE:") or not ref[5:].isascii() or not ref[5:].isdecimal():
                    raise PaymentValidationError("Seleccioná o escaneá un vale de compras para el pago.")
                try:
                    locked = required(
                        one(
                            """SELECT numero FROM vales WHERE id=%s AND empresa_id=%s""",
                            int(ref[5:]),
                            g.user["empresa"],
                        ),
                        "El vale ya no está disponible para canje.",
                    )
                    vale = lookup_vale_for_redemption(
                        locked["numero"],
                        currency_id=currency["id"],
                        as_of=issue_date,
                        for_update=True,
                    )
                except ValueError as error:
                    raise PaymentValidationError(str(error)) from error
                if int(vale["id"]) != int(ref[5:]):
                    raise PaymentValidationError("El vale seleccionado no coincide con el cobro.")
                if Decimal(str(vale["monto"])) != Decimal(str(amount)):
                    raise PaymentValidationError(
                        f"El importe del pago debe ser exactamente el del vale N.º {vale['numero']}."
                    )
                ref = f"Vale Nro. {vale['numero']}"
            if card_payment_detail_installed() and payment["medio_nombre"] in ("Tarjeta de crédito", "Tarjeta de débito"):
                p = one("""INSERT INTO documento_pagos(documento,medio,importe,referencia,movimiento,tipo_pago,
                            metodo_tarjeta,cuotas_tarjeta,tarjeta_ultimos,nro_cupon)
                           VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        doc, payment["medio"], amount, ref, operation, payment_type,
                        metodo_value, cuotas_value, tarjeta_value or None, cupon_value or None)
            else:
                p = one("""INSERT INTO documento_pagos(documento,medio,importe,referencia,movimiento,tipo_pago)
                           VALUES(%s,%s,%s,%s,%s,%s) RETURNING id""",doc,payment["medio"],amount,ref,operation,payment_type)
            if cheque:
                sql("UPDATE documento_pagos SET cheque_cliente=%s WHERE id=%s",cheque["id"],p["id"])
            if vale:
                sql("UPDATE documento_pagos SET vale=%s WHERE id=%s", vale["id"], p["id"])
            if cash and not draft_sale:
                sql("INSERT INTO movimientos_caja(arqueo,pago,usuario,concepto,importe) VALUES(%s,%s,%s,%s,%s)",
                    cash["id"],p["id"],g.user["id"],operation,amount if kind=="Venta" else -amount)
        if kind == "Venta" and customer_posting_installed():
            if sale and str(sale.get("cliente") or "") != str(client_id or ""):
                sql("UPDATE documentos SET cuenta_cobrar_ventas=NULL,cuenta_anticipo_clientes=NULL WHERE id=%s",doc)
            snapshot_sale_customer_accounts(doc)
        if kind == "Venta" and sales_channels_installed():
            sale_record = one("SELECT sucursal,canal_venta FROM documentos WHERE id=%s", doc)
            channel = request.form.get("canal_venta", type=int) if not quick else None
            if channel:
                validate_sales_channel(channel)
            else:
                channel = sale_record["canal_venta"] or default_sales_channel(sale_record["sucursal"])
            branch = sale_record["sucursal"]
            if (sale and sale.get("ceco_costo_ventas") is not None
                    and sale["sucursal"] == branch and sale.get("canal_venta") == channel):
                center = sale["ceco_costo_ventas"]
            else:
                center = resolve_sale_cost_center(branch, channel)
            sql("UPDATE documentos SET canal_venta=%s,ceco_costo_ventas=%s WHERE id=%s",
                channel, center, doc)
            if sale_benefit_installed():
                benefit = sale.get("cebe_costo_ventas") if sale and sale.get("ceco_costo_ventas") == center else None
                chosen = request.form.get("cebe_costo_ventas")
                if not quick and chosen:
                    if not any(str(row["id"]) == chosen for row in sale_benefit_options(branch)):
                        raise ValueError("Seleccioná un centro de beneficio activo e imputable para la sucursal.")
                    benefit = int(chosen)
                sql("UPDATE documentos SET cebe_costo_ventas=%s WHERE id=%s",
                    benefit or sale_benefit_from_center(center), doc)
        # POS (quick) no guarda borrador: al confirmar se aprueba en el mismo POST.
        if kind != "Compra" and not draft_sale:
            approve_issued_document(doc, from_pos=quick)
        if pos_stock_split:
            available_stock, shortage_stock = pos_stock_split
            create_pos_shortage_stock_outbounds(
                doc, depot["sucursal"], depot["id"], issue_date, available_stock, shortage_stock)
        g.db.commit()
        if kind == "Venta" and not draft_sale:
            if quick:
                print_pos_sale_ticket(doc)
            else:
                maybe_silent_print_after_sale(doc)
        return saved_document(doc)
    copy_id = purchase_source["id"] if purchase_source else request.args.get("copiar", type=int)
    copied = {}
    copy_lines = []
    copy_payments = []
    if edited:
        copy_id = edited["id"]
    if (kind == "Compra" or sale or credit) and copy_id is not None and not (g.get("supplier_credits") and purchase_source):
        copy_payments = rows("""SELECT tipo_pago,importe::text,
                    CASE WHEN %s AND to_jsonb(p)->>'cheque_cliente' IS NOT NULL
                         THEN 'CHQ:' || (to_jsonb(p)->>'cheque_cliente') ELSE referencia END AS referencia
                    FROM documento_pagos p WHERE documento=%s ORDER BY id""", bool(sale), copy_id)
    if copy_id is not None and not credit:
        copied = required(one("SELECT * FROM documentos WHERE id=%s AND tipo=%s",copy_id,kind),
                          "Documento a copiar inexistente.")
        if original and copied["origen"] != source:
            abort(404)
        copy_lines = rows("""SELECT l.id,l.articulo,l.cantidad::text,l.precio::text costo,l.origen,l.repone,l.orden_compra_linea,a.codigo,a.nombre,
                                    CASE WHEN %s THEN l.barras ELSE a.barras END barras,
                                    chosen.unidad, coalesce(u.decimales,3) decimales_cantidad
                             FROM documento_articulos l JOIN articulos a ON a.id=l.articulo
                             CROSS JOIN LATERAL (SELECT CASE WHEN %s THEN l.unidad ELSE a.unidad END unidad) chosen
                             LEFT JOIN unidades_medida u ON u.codigo=chosen.unidad AND u.empresa_id=a.empresa_id
                             WHERE l.documento=%s ORDER BY l.id""", bool(edited), bool(purchase or purchase_source), copy_id)
    if kind=="Compra" and g.get("purchase_accounting") and copy_id is not None:
        accounting_lines=rows("""SELECT centro_costo_compra,iva::text FROM documento_articulos
                                WHERE documento=%s ORDER BY id""",copy_id)
        for line,accounting in zip(copy_lines,accounting_lines):
            line.update(accounting)
        if g.get("supplier_credits") and purchase and purchase["tipo_compra"]=="Nota de crédito":
            modes = rows("SELECT id,descuento_comercial_nc FROM documento_articulos WHERE documento=%s",copy_id)
            by_id = {row["id"]:row["descuento_comercial_nc"] for row in modes}
            for line in copy_lines:
                line["descuento_comercial_nc"] = by_id.get(line["id"],False)
    if nc_origin_lines:
        for line in copy_lines:
            line["renglon_factura_origen"] = line["origen"] if purchase else line["id"]
            line["devolucion_fisica"] = bool(purchase and purchase.get("solicitud_nc_proveedor") and line["repone"])
    if credit:
        saved_lines = rows("""SELECT l.*,l.cantidad::text cantidad_texto,l.precio::text costo,l.iva::text tasa,
                              coalesce(u.decimales,3) decimales_cantidad FROM documento_articulos l
                              LEFT JOIN unidades_medida u ON u.codigo=l.unidad
                                AND u.empresa_id=(SELECT empresa_id FROM documentos WHERE id=%s)
                              WHERE l.documento=%s ORDER BY l.id""", credit_id, credit_id)
        prior_by_id = {line["id"]:line for line in prior}
        for line in saved_lines:
            if line["origen"] in prior_by_id:
                prior_by_id[line["origen"]].update(nc_cantidad=line["cantidad"], nc_repone=line["repone"])
            elif line["origen"] is None:
                copy_lines.append(dict(line, cantidad=line["cantidad_texto"], codigo=line["codigo"],
                                       nombre=line["descripcion"], iva=line["tasa"]))
    if order and not purchase:
        copied = dict(order, actualiza_stock=False)
        copy_lines = rows("""SELECT l.id orden_compra_linea,l.articulo,l.codigo,l.nombre,l.unidad,l.costo::text,
                                    l.pendiente::text cantidad,a.barras,a.iva::text,coalesce(u.decimales,3) decimales_cantidad
                             FROM orden_compra_avance l JOIN articulos a ON a.id=l.articulo
                             LEFT JOIN unidades_medida u ON u.codigo=l.unidad AND u.empresa_id=a.empresa_id
                             WHERE l.orden=%s AND l.pendiente>0 ORDER BY l.id""",order["id"])
        if not copy_lines:
            raise ValueError("La orden ya está totalmente facturada.")
    if selling_order and not sale:
        copied = selling_order
        copy_lines = rows("""SELECT l.articulo,l.codigo,l.nombre,l.unidad,l.pendiente::text cantidad,
                                     l.costo::text,a.barras,coalesce(u.decimales,3) decimales_cantidad
                              FROM orden_venta_avance l JOIN articulos a ON a.id=l.articulo
                              LEFT JOIN unidades_medida u ON u.codigo=l.unidad AND u.empresa_id=a.empresa_id
                              WHERE l.orden=%s AND l.pendiente>0 ORDER BY l.id""", selling_order["id"])
        if not copy_lines:
            raise ValueError("La orden de venta ya está totalmente facturada.")
    options = {t:option_rows(t) for t in ("depositos","clientes","proveedores","sesiones")}
    defaults = {}
    if original:
        options["depositos"] = rows("""SELECT id,nombre FROM depositos WHERE sucursal=%s
                                       AND (activo OR id=%s) ORDER BY nombre,id""",
                                    original["sucursal"], credit["deposito"] if credit else original["deposito"])
    if kind == "Venta":
        options["depositos"] = rows("SELECT id,nombre FROM depositos WHERE sucursal=%s AND activo ORDER BY nombre,id",g.box["sucursal"])
        sale_options = company_sale_options(branch=g.box["sucursal"])
        defaults = one("""SELECT s.lista_precio lista_sucursal,s.deposito_venta deposito_sucursal,e.logo_url,e.logo_imagen IS NOT NULL tiene_logo,e.id empresa_id,e.nombre empresa
                          FROM sucursales s JOIN empresas e ON s.empresa=e.id WHERE s.id=%s""",
                       g.box["sucursal"])
        defaults.update(moneda=sale_options["moneda_venta"], condicion=sale_options["condicion_venta"],
                        lista_empresa=sale_options["lista_precio"])
        defaults["cliente_ocasional"] = occasional_sale_customer()
        defaults["cliente"] = defaults["cliente_ocasional"]
        defaults["grupo_vales_compras"] = sale_options_for_vales()["grupo_vales"]
        if any(depot["id"] == defaults["deposito_sucursal"] for depot in options["depositos"]):
            defaults["deposito"] = defaults["deposito_sucursal"]
        elif len(options["depositos"]) == 1:
            defaults["deposito"] = options["depositos"][0]["id"]
    options["terminos_pago"] = rows("SELECT id,nombre,tipo FROM terminos_pago WHERE activo OR id=%s ORDER BY nombre",
                                     purchase["termino_pago"] if purchase else None)
    options["monedas"] = rows("SELECT id,codigo,descripcion,decimales FROM monedas WHERE id=ANY(%s::bigint[]) OR id=%s ORDER BY local DESC,codigo",
                             enabled_currency_ids(), original["moneda"] if original else (purchase or order or {}).get("moneda"))
    options["listas_precios"] = rows("""SELECT l.id,l.nombre,l.moneda FROM listas_precios l JOIN monedas m ON m.id=l.moneda
                                          WHERE l.activo AND m.id=ANY(%s::bigint[]) ORDER BY l.nombre""", enabled_currency_ids())
    options["tipos_pago"] = rows("""SELECT t.id,t.descripcion nombre,t.moneda,t.medio,
                                           m.nombre IN ('Tarjeta de crédito','Tarjeta de débito') AS requiere_cupon,
                                           m.nombre = 'Transferencia' AS requiere_transaccion
                                    FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
                                    WHERE ((t.activo AND m.activo AND t.moneda=ANY(%s::bigint[])
                                            AND (NOT %s OR t.mostrar_en_pos)) OR t.id=ANY(%s))
                                    AND (NOT %s OR EXISTS(SELECT 1 FROM arqueos a WHERE a.tipo_pago=t.id AND a.sesion=%s))
                                    ORDER BY t.descripcion,t.id""",
                                 enabled_currency_ids(), quick, [p["tipo_pago"] for p in copy_payments],
                                 quick, options["sesiones"][0]["id"] if quick and options["sesiones"] else None)
    if quick:
        options["catalogo_tipos_pago"] = rows("""SELECT t.id,t.descripcion,t.medio,t.moneda,c.codigo moneda_codigo,
            m.nombre AS medio_nombre,
            m.nombre IN ('Tarjeta de crédito','Tarjeta de débito') AS requiere_cupon,
            m.nombre = 'Tarjeta de crédito' AS requiere_tarjeta,
            m.nombre = 'Transferencia' AS requiere_transaccion,
            m.nombre = 'Cheque' AS requiere_cheque,
            m.nombre = 'Vale' AS requiere_vale
            FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio JOIN monedas c ON c.id=t.moneda
            WHERE t.activo AND m.activo AND t.mostrar_en_pos AND c.id=ANY(%s::bigint[])
            ORDER BY t.descripcion,t.id""", enabled_currency_ids())
        options["medios_pago"] = rows("""SELECT m.id,m.nombre FROM medios_pago m
            WHERE m.activo AND EXISTS (
                SELECT 1 FROM tipos_pago t
                WHERE t.medio=m.id AND t.activo AND t.mostrar_en_pos AND t.moneda=ANY(%s::bigint[])
            ) ORDER BY m.id""", enabled_currency_ids())
        options["clientes"] = rows("""SELECT id,nombre,documento,tipo_documento,exento,lista_precio FROM clientes
                                      WHERE activo AND id=%s""",(copied.get("cliente") or defaults["cliente_ocasional"]) if copied else defaults["cliente"])
    else:
        options["clientes"] = rows("SELECT id,nombre,exento,lista_precio,documento,tipo_documento FROM clientes ORDER BY nombre,id")
    if kind == "Venta":
        available_lists = {price_list["id"]:price_list for price_list in options["listas_precios"]}
        defaults["lista"] = next((price_list for price_list in (defaults["lista_sucursal"],defaults["lista_empresa"])
                                  if price_list in available_lists), None)
        selected_client = (copied.get("cliente") or defaults["cliente_ocasional"]) if copied and not sale else sale["cliente"] if sale else defaults["cliente"]
        customer_list = next((customer["lista_precio"] for customer in options["clientes"]
                              if customer["id"] == selected_client), None)
        initial_list = next((price_list for price_list in ((sale["lista"],customer_list,defaults["lista"]) if sale else (copied.get("lista"),customer_list,defaults["lista"]) if selling_order else (customer_list,defaults["lista"],copied.get("lista")))
                             if price_list in available_lists), None)
        defaults["lista_inicial"] = initial_list
        defaults["moneda_inicial"] = available_lists[initial_list]["moneda"] if initial_list else (
            copied.get("moneda") if copied else defaults["moneda"]
        )
    catalog = article_prices([line["articulo"] for line in copy_lines]) if kind == "Venta" else []
    schedule = rows("SELECT numero_cuota,vencimiento::text,importe::text FROM documento_vencimientos WHERE documento=%s ORDER BY numero_cuota", copy_id) if kind == "Compra" and copied else []
    if viewing and purchase and schedule:
        pending = Decimal(0) if purchase["anulado"] else purchase["saldo_compra_visible"]
        applied = max(Decimal(0), sum(Decimal(row["importe"]) for row in schedule)-pending)
        for quota in sorted(schedule, key=lambda row: (row["vencimiento"], row["numero_cuota"])):
            amount = Decimal(quota["importe"])
            offset = min(applied,amount)
            quota["saldo"] = str(amount-offset)
            applied -= offset
    purchase_terms = {}
    if kind == "Compra" or (kind == "Venta" and not quick):
        for term in rows("SELECT * FROM terminos_pago WHERE activo AND tipo IN ('Crédito','Cuotas') ORDER BY id"):
            try:
                purchase_terms[term["id"]] = term_offsets(term)
            except ValueError:
                continue
    sale_issue_date = sale["emision"] if sale else one("SELECT current_date hoy")["hoy"] if kind == "Venta" and not quick else None
    sale_serial = None
    if sale_issue_date and g.box:
        sale_serial = sale_serial_preview(sale_issue_date, sale["numero"] if sale else None)
    audit = purchase_audit(edited) if edited else {}
    origin_link = None
    if sale:
        audit["Turno de caja"] = sale["sesion"] or "Sin turno asociado"
    elif sale_issue_date or (original and not credit):
        audit = {"Versión": None, "Fecha de creación": None, "Usuario de creación": None}
        for stage in ("actualización", "aprobación", "desaprobación", "anulación"):
            audit[f"Fecha de {stage}"] = None
            audit[f"Usuario de {stage}"] = None
        audit["Turno de caja"] = options["sesiones"][0]["id"] if options["sesiones"] else "Sin turno asociado"
    if credit:
        audit["Turno de caja"] = credit["sesion"] or "Sin turno asociado"
    if original:
        audit.update({"Transacción de origen": "FV", "Número de origen": original["id"],
                      "Número legal de la factura de origen": original["numero_legal"]})
    if kind == "Compra":
        audit["Turno de caja"] = purchase["sesion"] if purchase and purchase["sesion"] else "Sin turno asociado"
        if order:
            code, number = "OC", order["id"]
        elif purchase_source or (purchase and purchase["origen"]):
            code, number = "FC", purchase_source["id"] if purchase_source else purchase["origen"]
        else:
            code = "NCC" if (purchase or copied).get("tipo_compra") == "Nota de crédito" else "FC"
            number = 0
        if purchase:
            code = purchase.get("transaccion_origen") or code
            number = purchase.get("numero_transaccion_origen") or number
        audit.update({"Transacción de origen": code, "Número de origen": number})
        origin_link = origin_url(code, number)
    local_code = one("SELECT codigo FROM monedas WHERE id=%s", purchase["moneda_local"]) if purchase and purchase["tasa_cambio"] else None
    cash_link = purchase and one("""SELECT 1 FROM movimientos_caja m JOIN documento_pagos p ON p.id=m.pago
                                     WHERE p.documento=%s LIMIT 1""",purchase_id)
    linked_receipt = None
    can_generate_receipt = False
    if viewing and purchase and purchase["tipo_compra"] == "Factura" and purchase["aprobado"] and not purchase["anulado"] and not purchase["actualiza_stock"] and can_list("entradas_stock"):
        linked_receipt = one("SELECT id FROM documentos_stock WHERE factura_compra=%s AND NOT anulado", purchase_id)
        can_generate_receipt = not linked_receipt and bool(purchase_receipt_lines(
            purchase_id, precision_for("monedas", "PYG", 0), purchase["orden_compra"]
        ))
    supplier_return = None
    can_generate_supplier_return = False
    if (not g.get("supplier_credits") or g.get("supplier_return_requests")) and viewing and purchase and purchase["tipo_compra"] == "Nota de crédito" and can_list("salidas_stock"):
        supplier_return = one("""SELECT id FROM documentos_stock WHERE factura_compra=%s
                                  AND tipo='Salida' AND NOT anulado""", purchase_id)
        if not supplier_return and purchase["aprobado"] and not purchase["anulado"] and not purchase["actualiza_stock"]:
            can_generate_supplier_return = (not g.get("supplier_credits") or bool(purchase.get("solicitud_nc_proveedor"))) and bool(
                supplier_return_lines(purchase_id,purchase["sucursal"],purchase))
    purchase_updates_stock = False
    if kind == "Compra":
        if purchase:
            purchase_updates_stock = purchase["actualiza_stock"]
        elif purchase_source or copied.get("tipo_compra") == "Nota de crédito":
            purchase_updates_stock = bool(copied.get("actualiza_stock", True))
        else:
            already_received = order and one("""SELECT 1 FROM documentos_stock
                      WHERE orden_compra=%s AND aprobado AND NOT anulado LIMIT 1""", order["id"])
            purchase_updates_stock = not already_received and purchase_stock_default()
    if g.get("supplier_credits") and nc_origin and not viewing:
        purchase_updates_stock = bool(purchase and purchase_updates_stock and nc_origin["actualiza_stock"])
    purchase_accounting = kind=="Compra" and g.get("purchase_accounting")
    purchase_journal = one("SELECT id FROM asientos_contables WHERE transaccion_origen=%s AND numero_origen=%s",
                           "FC" if purchase["tipo_compra"]=="Factura" else "NCC",purchase_id) if purchase_accounting and purchase and viewing else None
    rates_context = invoice_rate_context(kind, purchase or sale) if (
        g.get("invoice_exchange_rates") and not quick and kind in ("Compra", "Venta")) else None
    available_credits = []
    if g.get("supplier_credits") and kind == "Compra" and not nc_origin and not (purchase and purchase["tipo_compra"]=="Nota de crédito"):
        candidates = rows("""SELECT id FROM documentos WHERE tipo='Compra' AND tipo_compra='Nota de crédito'
            AND aprobado AND NOT anulado AND cuenta_saldo_proveedor_aplicada IS NOT NULL ORDER BY emision,id""")
        current = purchase.get("credito_proveedor_aplicado") if purchase else None
        for candidate in candidates:
            note = supplier_credit(candidate["id"])
            if note and (note["disponible"] or note["id"] == current):
                available_credits.append(note)
    benefit_installed = kind == "Venta" and sales_channels_installed() and sale_benefit_installed()
    benefit_choices, benefit_default = [], None
    if benefit_installed:
        branch = (sale or {}).get("sucursal") or (g.box or {}).get("sucursal") or g.user["sucursal"]
        channel = (sale or {}).get("canal_venta") or default_sales_channel(branch)
        center = (sale or {}).get("ceco_costo_ventas") or resolve_sale_cost_center(branch, channel)
        benefit_choices = sale_benefit_options(branch)
        benefit_default = (sale or {}).get("cebe_costo_ventas")
    pos_saved = None
    if quick and request.method == "GET" and (saved_id := request.args.get("guardada", type=int)):
        branch = (g.box or {}).get("sucursal") or g.user["sucursal"]
        pos_saved = one("""SELECT id,numero_legal,numero,total,aprobado FROM documentos
                           WHERE id=%s AND tipo='Venta' AND sucursal=%s AND aprobado AND NOT anulado""",
                        saved_id, branch)
    pos_customer_defaults = pos_customer_create_defaults() if quick else {}
    pos_cheques = bool(quick and sale_cheques_installed() and can_list("cheques_clientes"))
    pos_cheque_banks = rows("SELECT id,nombre FROM bancos WHERE activo ORDER BY nombre,id") if pos_cheques else []
    return render_template("document_form.html", benefit_installed=benefit_installed, benefit_choices=benefit_choices, benefit_default=benefit_default, cheque_medium=(one("SELECT id FROM medios_pago WHERE nombre='Cheque'") or {}).get("id"), sale_cheques=kind == "Venta" and not quick and not viewing and sale_cheques_installed() and can_list("cheques_clientes"), pos_cheques=pos_cheques, pos_cheque_banks=pos_cheque_banks, sales_channels=sales_channel_options() if kind == "Venta" else [],
                           sales_channel_default=(sale or {}).get("canal_venta") or default_sales_channel((sale or {}).get("sucursal") or (g.box or {}).get("sucursal") or g.user["sucursal"])
                           if kind == "Venta" and sales_channels_installed() else None,
                           request_options=request_options,nc_origin=nc_origin if g.get("supplier_credits") else None,
                           nc_origin_lines=nc_origin_lines,available_credits=available_credits,
                           supplier_credits=g.get("supplier_credits") and kind=="Compra",purchase_accounting=purchase_accounting,purchase_journal=purchase_journal,
                           rates_context=rates_context,
                           purchase_centers=purchase_cost_centers() if purchase_accounting else [],
                           purchase_center_scope=center_settings()["alcance_costos"] if purchase_accounting else None,
                           purchase_deposit_branches={str(r["id"]):r["sucursal"] for r in rows("SELECT id,sucursal FROM depositos")}
                           if purchase_accounting else {},
                           schedule=schedule,local_code=local_code,cash_link=cash_link,kind=kind,section=section,original=original,prior=prior,opt=options,
                           nonce=uuid.uuid4(),catalog=catalog,copied=copied,copy_lines=copy_lines,defaults=defaults,quick=quick,pos_depot=pos_depot,
                           pos_saved=pos_saved,pos_customer_defaults=pos_customer_defaults,
                           pos_terminal=box_pos_terminal() if quick else None,
                           purchase=purchase,viewing=viewing,linked_receipt=linked_receipt,
                           supplier_return=supplier_return,can_generate_supplier_return=can_generate_supplier_return,can_generate_receipt=can_generate_receipt,copy_payments=copy_payments,audit=audit,
                           can_disapprove=bool(viewing and purchase and purchase["aprobado"] and not purchase["anulado"] and not has_purchase_followup(purchase["id"])),
                           purchase_source=purchase_source,purchase_updates_stock=purchase_updates_stock,purchase_terms=purchase_terms,order=order,origin_link=origin_link,
                           sale=sale,credit=credit,selling_order=selling_order,sale_issue_date=sale_issue_date,sale_serial=sale_serial,
                           sale_updates_stock=(sale["actualiza_stock"] if sale else sale_stock_default())
                           if kind == "Venta" and not quick else False)


def sale_can_disapprove_sifen(doc):
    state = (doc.get("sifen_estado") or "").strip().casefold()
    return state in {"pendiente", "error"} or (not state and not doc.get("sifen_cdc"))


def can_edit_sale(doc):
    return (can_list("ventas") and not doc["aprobado"] and not doc["anulado"]
            and (doc["numero_legal"] is None or
                 (doc.get("compra_desaprobado_en") and sale_can_disapprove_sifen(doc)))
            and (is_admin() or (doc["usuario"] == g.user["id"] and doc["sucursal"] == g.user["sucursal"])))


@app.route("/ventas/<int:item>/editar", methods=["GET", "POST"])
def sale_edit(item):
    return document_new("ventas", sale_id=item)


@app.post("/ventas/<int:item>/borrar")
def delete_sale(item):
    doc = one("SELECT * FROM documentos WHERE id=%s AND tipo='Venta' FOR UPDATE", item)
    if doc is None:
        abort(404)
    if doc["numero_legal"] or not can_edit_sale(doc):
        abort(403)
    if request.form.get("version", type=int) != doc["version_compra"]:
        raise ValueError("La factura cambió. Volvé a abrirla antes de borrar.")
    delete_draft_invoice(item)
    g.db.commit()
    return redirect(url_for("listing", section="ventas"), code=303)


@app.post("/ventas/<int:item>/aprobar")
def approve_sale(item):
    doc = required(one("""SELECT * FROM documentos WHERE id=%s AND tipo='Venta' FOR UPDATE""", item),
                   "Factura de venta inexistente.")
    if not is_admin() and (doc["sucursal"] != g.user["sucursal"] or doc["usuario"] != g.user["id"]):
        abort(403)
    if doc["anulado"]:
        raise ValueError("La factura está anulada.")
    if doc["aprobado"]:
        return redirect(url_for("document_view", item=item), code=303)
    if doc.get("orden_venta"):
        sale_order_for_invoice(doc["orden_venta"], lock=True)
        order_lines = rows("SELECT articulo,unidad,cantidad,repone FROM documento_articulos WHERE documento=%s", item)
        if any(line["repone"] for line in order_lines):
            pending = sales_dispatch_balance(doc["orden_venta"])
            quantities = {}
            for line in order_lines:
                if line["repone"]:
                    key = (line["articulo"], line["unidad"])
                    quantities[key] = quantities.get(key, 0) + line["cantidad"]
            if any(quantity > pending.get(key, 0) for key, quantity in quantities.items()):
                raise ValueError("La Factura de Venta supera el saldo pendiente de entregar de la orden. Revisá las Salidas de Stock y la opción Actualiza stock.")
        validate_sale_order_quantities(doc["orden_venta"], (
            (line["articulo"], line["unidad"], line["cantidad"]) for line in order_lines
        ))
    payments = rows("SELECT id,tipo_pago,importe FROM documento_pagos WHERE documento=%s ORDER BY id", item)
    if payments:
        lock_session(doc["sesion"])
    sql("SELECT set_config('pos.usuario_stock',%s,true)", str(g.user["id"]))
    approve_issued_document(item)
    for line in rows("""SELECT * FROM (
                            SELECT id,articulo,cantidad,codigo,descripcion,repone,
                                   row_number() OVER (ORDER BY id) AS fila
                            FROM documento_articulos WHERE documento=%s
                        ) detalle WHERE repone ORDER BY articulo,id""", item):
        change_stock(doc["deposito"], line["articulo"], -line["cantidad"], "Venta", doc=line["id"],
                     invoice_line=(line["fila"], line["codigo"], line["descripcion"]))
    for payment in payments:
        cash = payment_count_for_shift(doc["sesion"],payment["tipo_pago"],doc["moneda"])
        sql("""INSERT INTO movimientos_caja(arqueo,pago,usuario,concepto,importe)
               VALUES(%s,%s,%s,'Cobro',%s)""", cash["id"], payment["id"], g.user["id"], payment["importe"])
    g.db.commit()
    flash("Registro aprobado correctamente.", "success")
    maybe_silent_print_after_sale(item)
    return redirect(sale_after_save_url(item, refresh="ventas"), code=303)


def load_credit_note(item, lock=False):
    doc = one("SELECT * FROM documentos WHERE id=%s AND tipo='Nota de crédito'"
              + (" FOR UPDATE" if lock else ""), item)
    if doc is None:
        abort(404)
    return doc


def can_edit_credit_note(doc):
    return (is_admin() and can_list("notas") and not doc["aprobado"]
            and not doc["anulado"])


def credit_refund_due(invoice, total, balance):
    if balance or invoice["condicion"] == "Contado":
        return total - min(total, balance)
    return Decimal(0)


@app.route("/notas/<int:item>/editar", methods=["GET", "POST"])
def credit_edit(item):
    administrator()
    note = load_credit_note(item)
    if not can_edit_credit_note(note):
        abort(403)
    return document_new("notas", source=note["origen"], credit_id=item)


@app.post("/notas/<int:item>/borrar")
def delete_credit(item):
    administrator()
    note = load_credit_note(item, lock=True)
    if not can_edit_credit_note(note):
        abort(403)
    if request.form.get("version", type=int) != note["version_compra"]:
        raise ValueError("La Nota de Crédito cambió. Volvé a abrirla antes de borrar.")
    if note["numero_legal"]:
        raise ValueError("La Nota de Crédito tiene número legal. Usá Anular para conservarlo en el historial.")
    delete_draft_invoice(item)
    g.db.commit()
    flash("Nota de Crédito borrada correctamente.", "success")
    return redirect(url_for("listing", section="ventas", refrescar_listado=["ventas", "notas"]), code=303)


@app.post("/notas/<int:item>/aprobar")
def approve_credit(item):
    administrator()
    note = load_credit_note(item)
    if note["aprobado"]:
        return redirect(url_for("document_view", item=item), code=303)
    require_box()
    invoice = credit_invoice_source(note["origen"], lock=True, except_id=item)
    note = load_credit_note(item, lock=True)
    if note["aprobado"]:
        return redirect(url_for("document_view", item=item), code=303)
    if not can_edit_credit_note(note):
        abort(403)
    if request.form.get("version", type=int) != note["version_compra"]:
        raise ValueError("La Nota de Crédito cambió. Volvé a abrirla antes de aprobar.")
    if not 0 < note["total"] <= invoice["total"]:
        raise ValueError("El total de la nota debe ser mayor que cero y no puede superar el de la factura.")
    balance = sale_balance(invoice)
    payments = rows("SELECT id,tipo_pago,importe FROM documento_pagos WHERE documento=%s ORDER BY id", item)
    refund = credit_refund_due(invoice, note["total"], balance)
    if sum(p["importe"] for p in payments) != refund:
        raise PaymentValidationError(f"El reintegro debe sumar {refund}. Revisá los importes en Reintegros.")
    if payments:
        lock_session(note["sesion"])
    stock_lines = rows("""SELECT l.*,a.controla_stock FROM documento_articulos l
                         JOIN articulos a ON a.id=l.articulo WHERE l.documento=%s AND l.repone
                         ORDER BY l.articulo,l.id FOR SHARE OF a""", item)
    if any(not line["controla_stock"] for line in stock_lines):
        raise ValueError("Un artículo marcado para reingreso ya no controla stock. Revisá el detalle.")
    sql("SELECT set_config('pos.usuario_stock',%s,true)", str(g.user["id"]))
    sql("UPDATE documentos SET aplicado_saldo_nc=%s WHERE id=%s", min(note["total"], balance), item)
    if note["numero_legal"]:
        sql("""UPDATE documentos SET compra_aprobado_en=now(),compra_aprobado_por=%s,
                   compra_editado_en=now(),compra_editado_por=%s,version_compra=version_compra+1 WHERE id=%s""",
            g.user["id"], g.user["id"], item)
    approve_issued_document(item)
    for line in stock_lines:
        change_stock(note["deposito"], line["articulo"], line["cantidad"], "Nota de crédito", doc=line["id"])
    for payment in payments:
        cash = payment_count_for_shift(note["sesion"],payment["tipo_pago"],note["moneda"])
        sql("""INSERT INTO movimientos_caja(arqueo,pago,usuario,concepto,importe)
               VALUES(%s,%s,%s,'Reintegro',%s)""", cash["id"], payment["id"], g.user["id"], -payment["importe"])
    g.db.commit()
    flash("Registro aprobado correctamente.", "success")
    return redirect(url_for("document_view", item=item, refrescar_listado=["ventas", "notas"]), code=303)


@app.post("/notas/<int:item>/estado")
def credit_state(item):
    administrator()
    action = field("accion")
    if action not in ("desaprobar", "anular"):
        abort(400)
    note = load_credit_note(item)
    if note["origen"]:
        one("SELECT id FROM documentos WHERE id=%s FOR UPDATE", note["origen"])
    note = load_credit_note(item, lock=True)
    if note["anulado"] or (action == "desaprobar" and not note["aprobado"]):
        raise ValueError("La Nota de Crédito ya cambió de estado.")
    require_approved_to_annul(action, note["aprobado"])
    if request.form.get("version", type=int) != note["version_compra"]:
        raise ValueError("La Nota de Crédito cambió. Volvé a abrirla antes de continuar.")
    label = f"Nota de crédito #{item} · {'Anulación' if action == 'anular' else 'Desaprobación'}"

    if note["aprobado"]:
        reverse_credit_movements(item, label)
    date_column, user_column = (
        ("compra_anulado_en", "compra_anulado_por") if action == "anular"
        else ("compra_desaprobado_en", "compra_desaprobado_por")
    )
    sql(f"""UPDATE documentos SET aprobado=false,anulado=%s,aplicado_saldo_nc=0,
                {date_column}=now(),{user_column}=%s,compra_editado_en=now(),
                compra_editado_por=%s,version_compra=version_compra+1 WHERE id=%s""",
        action == "anular", g.user["id"], g.user["id"], item)
    g.db.commit()
    flash("Nota de Crédito anulada correctamente." if action == "anular"
          else "Nota de Crédito desaprobada correctamente.", "success")
    return redirect(url_for("document_view", item=item, refrescar_listado=["ventas", "notas"]), code=303)


def reverse_credit_movements(item, label, document_label="Nota de crédito"):
    cash_movements = rows("""SELECT m.id,m.arqueo,m.importe,a.sesion,p.tipo_pago
                             FROM movimientos_caja m JOIN documento_pagos p ON p.id=m.pago
                             JOIN arqueos a ON a.id=m.arqueo WHERE p.documento=%s ORDER BY m.id""", item)
    if cash_movements:
        session = one("SELECT id,caja,cierre FROM sesiones WHERE id=%s FOR UPDATE", cash_movements[0]["sesion"])
        if session["cierre"]:
            reversal_session = required(one("""SELECT id FROM sesiones WHERE caja=%s AND cierre IS NULL
                                               ORDER BY id DESC LIMIT 1 FOR UPDATE""", session["caja"]),
                                       "Abrí un turno en la caja del reintegro para registrar su reversión.")
        else:
            reversal_session = session
        for movement in cash_movements:
            cash = required(one("SELECT id FROM arqueos WHERE sesion=%s AND tipo_pago=%s",
                                reversal_session["id"], movement["tipo_pago"]),
                            "El tipo de pago del reintegro debe estar habilitado en el turno de reversión.")
            sql("""UPDATE movimientos_caja SET pago=NULL,concepto=concepto || %s WHERE id=%s""",
                f" · {document_label} #{item}", movement["id"])
            sql("""INSERT INTO movimientos_caja(arqueo,usuario,concepto,importe) VALUES(%s,%s,%s,%s)""",
                cash["id"], g.user["id"], label, -movement["importe"])

    stock_movements = rows("""SELECT m.id,m.deposito,m.articulo,m.cantidad,(to_jsonb(m)->>'fecha_efectiva')::date AS fecha_efectiva,l.codigo,l.descripcion
                              FROM movimientos_stock m JOIN documento_articulos l ON l.id=m.linea_documento
                              WHERE l.documento=%s ORDER BY m.deposito,m.articulo,m.id""", item)
    for number, movement in enumerate(stock_movements, start=1):
        change_stock(movement["deposito"], movement["articulo"], -movement["cantidad"], label,
                     invoice_line=(number, movement["codigo"], movement["descripcion"]),
                     effective_date=movement["fecha_efectiva"])
        sql("""UPDATE movimientos_stock SET linea_documento=NULL,concepto=concepto || %s WHERE id=%s""",
            f" · {document_label} #{item}", movement["id"])


@app.get("/documento/<int:item>")
def document_view(item):
    return show_document(item)


@app.cli.command("actualizar-impresion-ventas")
def update_sale_printing():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_impresion_ventas.sql").read_text(encoding="utf-8"))
    click.echo("Impresión de facturas de venta instalada.")


@app.cli.command("actualizar-modelo-impresion-computadoras")
def update_computer_print_model():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_modelo_impresion_computadoras.sql").read_text(encoding="utf-8"))
    click.echo("Modelo de impresión por computadora instalado.")


def computer_print_model_installed():
    if "computer_print_model_installed" not in g:
        g.computer_print_model_installed = bool(one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='computadoras' AND column_name='modelo_documento'
        ) AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='computadoras' AND column_name='modo_impresion'
        ) AS ok""")["ok"])
    return g.computer_print_model_installed


def computer_show_receipt_installed():
    if "computer_show_receipt_installed" not in g:
        g.computer_show_receipt_installed = bool(computer_print_model_installed() and one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='computadoras' AND column_name='mostrar_comprobante'
        ) AS ok""")["ok"])
    return g.computer_show_receipt_installed


def computer_ticket_codepage_installed():
    if "computer_ticket_codepage_installed" not in g:
        g.computer_ticket_codepage_installed = bool(computer_print_model_installed() and one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='computadoras' AND column_name='pagina_codigo_ticket'
        ) AS ok""")["ok"])
    return g.computer_ticket_codepage_installed


def computer_pos_terminal_installed():
    if "computer_pos_terminal_installed" not in g:
        g.computer_pos_terminal_installed = bool(one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='computadoras' AND column_name='utiliza_pos'
        ) AS ok""")["ok"])
    return g.computer_pos_terminal_installed


def card_payment_detail_installed():
    if "card_payment_detail_installed" not in g:
        g.card_payment_detail_installed = bool(one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name='documento_pagos' AND column_name='metodo_tarjeta'
        ) AS ok""")["ok"])
    return g.card_payment_detail_installed


def box_pos_terminal():
    """Configuración POS de la computadora ligada a la caja del puesto."""
    if not g.box or not computer_pos_terminal_installed():
        return {
            "utiliza_pos": False, "utilizar_pos_bancard": False, "url_pos_bancard": "",
            "utilizar_pos_dinelco": False, "url_pos_dinelco": "",
        }
    row = one("""SELECT t.utiliza_pos,t.utilizar_pos_bancard,coalesce(t.url_pos_bancard,'') AS url_pos_bancard,
                        t.utilizar_pos_dinelco,coalesce(t.url_pos_dinelco,'') AS url_pos_dinelco
                 FROM cajas c JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])
    return row or {
        "utiliza_pos": False, "utilizar_pos_bancard": False, "url_pos_bancard": "",
        "utilizar_pos_dinelco": False, "url_pos_dinelco": "",
    }


@app.cli.command("actualizar-pos-tarjeta")
def update_pos_card_payments():
    """Campos POS en Computadoras y detalle de pagos con tarjeta."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_pos_tarjeta.sql").read_text(encoding="utf-8"))
    click.echo("POS tarjeta (computadoras + detalle de pagos) instalado.")


@app.cli.command("actualizar-preservar-costo-seed")
def preserve_seed_costs():
    """Evita que el recálculo de stock pise un costo ya cargado cuando no hay capas valuadas."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_preservar_costo_seed.sql").read_text(encoding="utf-8"))
    click.echo("Recálculo de costos preserva seed cuando no hay capas valuadas.")


@app.cli.command("actualizar-costo-solo-entradas")
def update_cost_recalc_entries_only():
    """Recalcula costo promedio/actual solo con entradas de stock; las salidas no recalculan."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_costo_solo_entradas.sql").read_text(encoding="utf-8"))
    click.echo("Costos: recálculo solo en entradas de stock.")


@app.cli.command("actualizar-config-balanza")
def update_scale_config_scope():
    """Opciones/Ventas y Sucursal: alcance y tipo de código de balanza (peso/importe)."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_config_balanza.sql").read_text(encoding="utf-8"))
    click.echo("Configuración de balanza instalada (alcance Empresa/Sucursal y tipo Por Peso/Por Importe).")


@app.cli.command("actualizar-unidades-por-empresa")
def update_units_per_company():
    """Pasa unidades de medida al módulo Stock, con catálogo propio por empresa."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_unidades_por_empresa.sql").read_text(encoding="utf-8"))
    click.echo("Unidades de medida por empresa instaladas (módulo Stock).")


def scale_config_scope_installed():
    if "scale_config_scope_installed" not in g:
        g.scale_config_scope_installed = bool(g.get("article_options") and one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='opciones' AND column_name='venta_config_balanza') AS listo""")["listo"])
    return g.scale_config_scope_installed


def scale_barcode_type_installed():
    if "scale_barcode_type_installed" not in g:
        g.scale_barcode_type_installed = bool(g.get("article_options") and one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='opciones' AND column_name='venta_tipo_codigo_balanza') AS listo""")["listo"]
            and one("""SELECT EXISTS (
            SELECT 1 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='sucursales' AND column_name='tipo_codigo_balanza') AS listo""")["listo"])
    return g.scale_barcode_type_installed


def sale_scale_config_scope():
    if not scale_config_scope_installed():
        return "empresa"
    row = one("SELECT venta_config_balanza FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return (row and row["venta_config_balanza"]) or "empresa"


def company_scale_barcode_type():
    if not scale_barcode_type_installed():
        return "peso"
    row = one("SELECT venta_tipo_codigo_balanza FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return (row and row["venta_tipo_codigo_balanza"]) or "peso"


def sale_scale_barcode_type(branch=None):
    """Tipo efectivo de código de balanza según alcance Empresa o Sucursal."""
    if not scale_barcode_type_installed():
        return "peso"
    if sale_scale_config_scope() == "sucursal":
        branch_id = branch if branch is not None else (
            (g.box or {}).get("sucursal") or (g.user or {}).get("sucursal"))
        if branch_id:
            row = one("SELECT tipo_codigo_balanza FROM sucursales WHERE id=%s", branch_id)
            if row and row["tipo_codigo_balanza"] in CHOICES["tipo_codigo_balanza"]:
                return row["tipo_codigo_balanza"]
        return "peso"
    return company_scale_barcode_type()


def ean13_check_digit(digits12):
    total = sum(int(digit) * (1 if index % 2 == 0 else 3) for index, digit in enumerate(digits12))
    return str((10 - total % 10) % 10)


def looks_like_scale_barcode(value):
    digits = re.sub(r"\D", "", value or "")
    return len(digits) == 13 and digits.startswith("2")


def parse_scale_barcode(value, barcode_type=None):
    """Decodifica EAN-13 de balanza según tipo Por Peso o Por Importe.

    Por Peso: prefijo 20/21/24-29 + PLU(5) + peso(5, milésimas de kg) + DV.
    Por Importe: prefijo 22/23 (o 2+PLU6 si no es prefijo de peso) + importe(5) + DV.
    """
    digits = re.sub(r"\D", "", value or "")
    if len(digits) != 13 or not digits.startswith("2"):
        return None
    if digits[12] != ean13_check_digit(digits[:12]):
        return None
    barcode_type = barcode_type or sale_scale_barcode_type()
    prefix = digits[:2]
    if barcode_type == "peso":
        if prefix not in SCALE_WEIGHT_PREFIXES:
            return None
        plu = digits[2:7]
        weight = (Decimal(digits[7:12]) / Decimal(1000)).quantize(Decimal("0.001"))
        if weight <= 0:
            return None
        return {"tipo": "peso", "plu": plu, "cantidad": weight, "importe": None,
                "codigo": digits}
    if barcode_type == "importe":
        if prefix in SCALE_AMOUNT_PREFIXES:
            plu = digits[2:7]
        elif prefix not in SCALE_WEIGHT_PREFIXES:
            # Prefijo 2 con PLU de 6 dígitos (misma trama que 22+PLU5).
            plu = digits[1:7]
        else:
            return None
        amount = Decimal(digits[7:12])
        if amount <= 0:
            return None
        return {"tipo": "importe", "plu": plu, "cantidad": None, "importe": amount,
                "codigo": digits}
    return None


def article_plu_candidates(plu):
    text = (plu or "").strip()
    if not text:
        return []
    variants = [text]
    stripped = text.lstrip("0") or "0"
    if stripped != text:
        variants.append(stripped)
    for width in (4, 5, 6):
        padded = stripped.zfill(width)
        if padded not in variants:
            variants.append(padded)
    return variants


def find_scale_articles(scope, plu):
    """Busca el PLU de balanza como código interno (codigo) o código de barras."""
    candidates = article_plu_candidates(plu)
    if not candidates:
        return []
    primary = candidates[0]
    lowered = [value.lower() for value in candidates]
    return rows("""SELECT id,codigo,nombre,barras,unidad,iva,grupo,
                          (SELECT decimales FROM unidades_medida u
                            WHERE u.codigo=articulos.unidad AND u.empresa_id=articulos.empresa_id) decimales_cantidad
                   FROM articulos
                   WHERE activo AND CASE %s WHEN 'stock' THEN controla_stock WHEN 'notas' THEN NOT controla_stock ELSE true END
                     AND (
                         barras = ANY(%s)
                         OR codigo = ANY(%s)
                         OR lower(codigo) = ANY(%s)
                     )
                   ORDER BY CASE
                       WHEN codigo = %s THEN 0
                       WHEN lower(codigo) = lower(%s) THEN 1
                       WHEN barras = %s THEN 2
                       WHEN codigo = ANY(%s) OR lower(codigo) = ANY(%s) THEN 3
                       WHEN barras = ANY(%s) THEN 4
                       ELSE 5 END, id LIMIT 5""",
                scope, candidates, candidates, lowered,
                primary, primary, primary, candidates, lowered, candidates)


@app.cli.command("cargar-costos-articulos-2000")
def load_article_costs_2000():
    """Asegura costo 2000 PYG: alta de faltantes y update de costos en 0/NULL."""
    with connection() as db:
        missing = db.execute("""SELECT count(*) AS n FROM articulos a
            WHERE NOT EXISTS (
                SELECT 1 FROM costos_articulos c
                WHERE c.empresa=a.empresa_id AND c.articulo=a.id AND c.unidad=a.unidad
            )""").fetchone()["n"]
        zero = db.execute("""SELECT count(*) AS n FROM costos_articulos
            WHERE coalesce(costo_actual,0)=0""").fetchone()["n"]
        db.execute(Path(__file__).with_name("carga_costos_articulos_2000.sql").read_text(encoding="utf-8"))
        missing_after = db.execute("""SELECT count(*) AS n FROM articulos a
            WHERE NOT EXISTS (
                SELECT 1 FROM costos_articulos c
                WHERE c.empresa=a.empresa_id AND c.articulo=a.id AND c.unidad=a.unidad
            )""").fetchone()["n"]
        zero_after = db.execute("""SELECT count(*) AS n FROM costos_articulos
            WHERE coalesce(costo_actual,0)=0""").fetchone()["n"]
    click.echo(
        f"Sin registro: {missing}→{missing_after}. "
        f"Costo 0/NULL: {zero}→{zero_after}."
    )


def computer_print_settings():
    if not computer_print_model_installed() or not g.box:
        return None
    extra = ""
    if computer_show_receipt_installed():
        extra += ",t.mostrar_comprobante"
    if computer_ticket_codepage_installed():
        extra += ",t.pagina_codigo_ticket"
    return one(f"""SELECT t.modelo_documento,t.modo_impresion,t.impresora{extra} FROM cajas c
                  JOIN computadoras t ON t.id=c.computadora WHERE c.id=%s""", g.box["id"])


def sale_document_paper_model(doc):
    """Prioridad: computadora del puesto actual, snapshot/caja de emisión, opción de empresa."""
    current = computer_print_settings()
    if current and current["modelo_documento"] in MODEL_DOCUMENTO_LABELS:
        return current["modelo_documento"]
    snapshot = doc.get("copia_ticket") or {}
    if snapshot.get("modelo_documento") in MODEL_DOCUMENTO_LABELS:
        return snapshot["modelo_documento"]
    if computer_print_model_installed() and doc.get("sesion"):
        issued = one("""SELECT t.modelo_documento FROM sesiones s JOIN cajas c ON c.id=s.caja
                        JOIN computadoras t ON t.id=c.computadora WHERE s.id=%s""", doc["sesion"])
        if issued and issued["modelo_documento"] in MODEL_DOCUMENTO_LABELS:
            return issued["modelo_documento"]
    company_model = sale_print_options().get("venta_papel")
    if company_model in MODEL_DOCUMENTO_LABELS:
        return company_model
    width = snapshot.get("papel")
    if width == 58:
        return "ticket58"
    if width == 80:
        return "ticket80"
    return None


def sale_document_print_mode(doc=None):
    doc = doc or {}
    current = computer_print_settings()
    if current and current["modo_impresion"] in MODO_IMPRESION_LABELS:
        return current["modo_impresion"]
    snapshot = doc.get("copia_ticket") or {}
    if snapshot.get("modo_impresion") in MODO_IMPRESION_LABELS:
        return snapshot["modo_impresion"]
    if computer_print_model_installed() and doc.get("sesion"):
        issued = one("""SELECT t.modo_impresion FROM sesiones s JOIN cajas c ON c.id=s.caja
                        JOIN computadoras t ON t.id=c.computadora WHERE s.id=%s""", doc["sesion"])
        if issued and issued["modo_impresion"] in MODO_IMPRESION_LABELS:
            return issued["modo_impresion"]
    return "vista_previa"


def sale_document_show_receipt(doc=None):
    """Si es False, en modo directo no se abre la pantalla del comprobante."""
    if not computer_show_receipt_installed():
        return True
    doc = doc or {}
    current = computer_print_settings()
    if current and current.get("mostrar_comprobante") in MOSTRAR_COMPROBANTE_LABELS:
        return current["mostrar_comprobante"] == "si"
    snapshot = doc.get("copia_ticket") or {}
    if snapshot.get("mostrar_comprobante") in MOSTRAR_COMPROBANTE_LABELS:
        return snapshot["mostrar_comprobante"] == "si"
    if doc.get("sesion"):
        issued = one("""SELECT t.mostrar_comprobante FROM sesiones s JOIN cajas c ON c.id=s.caja
                        JOIN computadoras t ON t.id=c.computadora WHERE s.id=%s""", doc["sesion"])
        if issued and issued.get("mostrar_comprobante") in MOSTRAR_COMPROBANTE_LABELS:
            return issued["mostrar_comprobante"] == "si"
    return True


def sale_after_save_url(item, *, refresh=None, force_receipt=False):
    """POS/directo abren el comprobante solo si el puesto tiene mostrar_comprobante=si."""
    kwargs = {"item": item}
    if refresh is not None:
        kwargs["refrescar_listado"] = refresh
    mode = sale_document_print_mode()
    show = sale_document_show_receipt()
    if mode == "directo" and not show:
        return url_for("document_view", **kwargs)
    if force_receipt or mode == "directo":
        return url_for("document_receipt", **kwargs)
    return url_for("document_view", **kwargs)


def sale_computer_printer_name(doc=None):
    current = computer_print_settings()
    if current and (current.get("impresora") or "").strip():
        return current["impresora"].strip()
    snapshot = (doc or {}).get("copia_ticket") or {}
    if (snapshot.get("impresora") or "").strip():
        return snapshot["impresora"].strip()
    if computer_print_model_installed() and (doc or {}).get("sesion"):
        issued = one("""SELECT t.impresora FROM sesiones s JOIN cajas c ON c.id=s.caja
                        JOIN computadoras t ON t.id=c.computadora WHERE s.id=%s""", doc["sesion"])
        if issued and (issued.get("impresora") or "").strip():
            return issued["impresora"].strip()
    return None


def sale_computer_ticket_codepage(doc=None):
    doc = doc or {}
    current = computer_print_settings()
    if current and current.get("pagina_codigo_ticket") in PAGINA_CODIGO_TICKET:
        return current["pagina_codigo_ticket"]
    snapshot = doc.get("copia_ticket") or {}
    if snapshot.get("pagina_codigo_ticket") in PAGINA_CODIGO_TICKET:
        return snapshot["pagina_codigo_ticket"]
    if computer_ticket_codepage_installed() and doc.get("sesion"):
        issued = one("""SELECT t.pagina_codigo_ticket FROM sesiones s JOIN cajas c ON c.id=s.caja
                        JOIN computadoras t ON t.id=c.computadora WHERE s.id=%s""", doc["sesion"])
        if issued and issued.get("pagina_codigo_ticket") in PAGINA_CODIGO_TICKET:
            return issued["pagina_codigo_ticket"]
    return "cp850"


def encode_ticket_text(text, codepage="cp850"):
    """Codifica el texto del ticket según la página elegida en la computadora."""
    spec = PAGINA_CODIGO_TICKET.get(codepage) or PAGINA_CODIGO_TICKET["cp850"]
    text = str(text or "").replace("\u00a0", " ")
    if spec.get("fold"):
        text = text.translate(TICKET_ACCENT_FOLD)
    try:
        return text.encode(spec["codec"], errors="strict")
    except UnicodeEncodeError:
        return text.translate(TICKET_ACCENT_FOLD).encode(spec["codec"], errors="replace")


def ticket_escpos_header(codepage="cp850"):
    header = b"\x1b\x40"  # ESC @ init
    esc_t = (PAGINA_CODIGO_TICKET.get(codepage) or {}).get("esc_t")
    if esc_t is not None:
        header += bytes((0x1B, 0x74, int(esc_t)))  # ESC t n
    return header


def _ticket_wrap(text, width):
    text = " ".join(str(text or "").split())
    if not text:
        return [""]
    lines = []
    while text:
        if len(text) <= width:
            lines.append(text)
            break
        cut = text.rfind(" ", 0, width + 1)
        if cut <= 0:
            cut = width
        lines.append(text[:cut].rstrip())
        text = text[cut:].lstrip()
    return lines


def _ticket_center(text, width):
    text = str(text or "")[:width]
    pad = max(0, width - len(text))
    return (" " * (pad // 2)) + text


def _ticket_row(left, right, width):
    left = str(left or "")
    right = str(right or "")
    space = width - len(left) - len(right)
    if space < 1:
        return (left[: max(0, width - len(right) - 1)] + " " + right)[:width]
    return left + (" " * space) + right


def build_sale_ticket_bytes(doc, lines, payments, subtotals, taxes, *, paper_width, credit_note=False,
                            referenced_invoice=None, ticket_branch=None, printed_activities="",
                            total_words="", copies=1, codepage=None):
    width = 32 if int(paper_width or 58) <= 58 else 42
    codepage = codepage or sale_computer_ticket_codepage(doc)
    issuer = doc.get("copia_ticket") or {}
    customer = issuer.get("cliente") or {}
    currency = doc.get("moneda_codigo") or ""
    # En 58 mm el título + número no caben en una sola fila (p. ej. NC).
    doc_kind = "Nota de Crédito" if credit_note else "Factura de Venta"
    doc_number = f"Nro. {doc.get('numero_legal') or doc['id']}"
    narrow_ticket = int(paper_width or 58) <= 58
    blocks = []
    for copy_index in range(max(1, int(copies or 1))):
        out = []
        commercial = issuer.get("comercial")
        company = issuer.get("empresa")
        if commercial and commercial != company:
            out.extend(_ticket_wrap(commercial, width))
        if company:
            out.extend(_ticket_wrap(company, width))
        out.extend(_ticket_wrap(f"RUC {issuer.get('ruc') or '-'}", width))
        if printed_activities:
            out.extend(_ticket_wrap(printed_activities, width))
        address = issuer.get("direccion_local") or ""
        if issuer.get("ciudad"):
            address = f"{address} · {issuer['ciudad']}" if address else issuer["ciudad"]
        out.extend(_ticket_wrap(address, width))
        if issuer.get("telefono"):
            out.extend(_ticket_wrap(f"Tel. {issuer['telefono']}", width))
        out.append("-" * width)
        out.extend(_ticket_wrap(
            f"Timbrado N. {doc.get('timbrado') or '-'}", width))
        if doc.get("inicio_timbrado") and doc.get("fin_timbrado"):
            out.extend(_ticket_wrap(
                f"Vigencia {doc['inicio_timbrado'].strftime('%d/%m/%Y')} al {doc['fin_timbrado'].strftime('%d/%m/%Y')}",
                width))
        if narrow_ticket:
            out.append(_ticket_center(doc_kind, width))
            out.append(_ticket_center(doc_number, width))
        else:
            out.append(_ticket_center(f"{doc_kind} {doc_number}", width))
        out.append("-" * width)
        out.append(f"Fecha {doc['emision'].strftime('%d/%m/%Y')}")
        approved = doc.get("compra_aprobado_en")
        if approved and getattr(approved, "date", lambda: None)() == doc["emision"]:
            out.append(f"Hora {approved.strftime('%H:%M:%S')}")
        out.extend(_ticket_wrap(
            f"{customer.get('tipo_documento') or 'RUC/CI'}: {customer.get('documento') or '-'}", width))
        out.extend(_ticket_wrap(f"Cliente · {customer.get('nombre') or 'Consumidor final'}", width))
        out.extend(_ticket_wrap(
            f"Condicion · {'Contado' if doc.get('condicion') == 'Contado' else 'Credito'} · Moneda {currency}",
            width))
        if credit_note and referenced_invoice:
            out.append("-" * width)
            out.extend(_ticket_wrap(
                f"Factura origen · {referenced_invoice.get('numero_legal') or '-'}", width))
        out.append("-" * width)
        for line in lines:
            barcode = (line.get("barras") or "").strip()
            name = (line.get("descripcion") or "").strip()
            out.extend(_ticket_wrap(barcode or "—", width))
            out.extend(_ticket_wrap(name or (line.get("codigo") or "—"), width))
            iva = line.get("iva")
            if iva is None:
                out.append("IVA —")
            else:
                out.append(f"IVA {format_decimal(iva, 0 if iva == int(iva) else 2)} %")
            qty_value = line["cantidad"]
            qty = format_decimal(qty_value, 0 if qty_value == int(qty_value) else 3)
            unit = (line.get("unidad") or "").strip()
            out.append(_ticket_row("Cant.", f"{qty} {unit}".strip(), width))
            out.append(_ticket_row(
                "P.unit.",
                format_decimal(line["precio"], 0 if line["precio"] == int(line["precio"]) else 2),
                width))
            out.append(_ticket_row(
                "Total",
                format_decimal(line["total"], 0 if line["total"] == int(line["total"]) else 2),
                width))
            if line.get("descuento"):
                discount = line["descuento"]
                out.append(_ticket_row("Descuento", format_decimal(discount, 0 if discount == int(discount) else 2), width))
        out.append("-" * width)
        total = doc["total"]
        out.append(_ticket_row("Total a pagar" if not credit_note else "Total acreditado",
                               f"{currency} {format_decimal(total, 0 if total == int(total) else 2)}", width))
        if total_words:
            out.extend(_ticket_wrap(str(total_words).upper(), width))
        if payments:
            out.append("-" * width)
            out.append("Forma de pago" if not credit_note else "Forma de reintegro")
            for payment in payments:
                amount = payment["importe"]
                out.append(_ticket_row(payment.get("nombre") or "Pago",
                                       f"{payment.get('moneda_codigo') or currency} "
                                       f"{format_decimal(amount, 0 if amount == int(amount) else 2)}",
                                       width))
        out.append("-" * width)

        def money(value):
            value = value or 0
            return format_decimal(value, 0 if value == int(value) else 2)

        out.append(_ticket_row("Exentas", money(subtotals.get(0, 0)), width))
        out.append(_ticket_row("Gravado 5 %", money(subtotals.get(5, 0)), width))
        out.append(_ticket_row("Gravado 10 %", money(subtotals.get(10, 0)), width))
        out.append("-" * width)
        out.append("Liquidacion del IVA")
        out.append(_ticket_row("IVA 5 %", money(taxes.get(5, 0)), width))
        out.append(_ticket_row("IVA 10 %", money(taxes.get(10, 0)), width))
        out.append(_ticket_row("Total IVA", money((taxes.get(5, 0) or 0) + (taxes.get(10, 0) or 0)), width))
        out.append("-" * width)
        out.extend(_ticket_wrap(f"Atendio: {doc.get('cajero_nombre') or doc.get('creado_por') or '-'}", width))
        if ticket_branch:
            branch = f"{ticket_branch.get('codigo') or ''} · {ticket_branch.get('nombre') or ''}".strip(" ·")
        else:
            branch = issuer.get("local") or "-"
        out.extend(_ticket_wrap(f"Sucursal: {branch}", width))
        out.extend(_ticket_wrap(f"Turno: {doc.get('sesion') or '-'}", width))
        now = datetime.now()
        out.append(f"Impreso: {now.strftime('%d/%m/%Y - %H:%M:%S')}")
        if copy_index or doc.get("impresiones"):
            mark = "Copia · Emisor" if copy_index else ""
            if doc.get("impresiones"):
                mark = f"{mark} · Reimpresion" if mark else "Reimpresion"
            if mark:
                out.append(mark)
        out.append("=" * width)
        out.append(_ticket_center("GRACIAS POR SU PREFERENCIA", width))
        out.append("")
        out.append("")
        blocks.append("\r\n".join(out))
    body = "\r\n".join(blocks)
    # ESC/POS: init + página de códigos del puesto + texto + corte
    return ticket_escpos_header(codepage) + encode_ticket_text(body, codepage) + b"\n\n\n\x1d\x56\x00"


def sale_ticket_print_job(doc, lines, payments, subtotals, taxes, **ticket_args):
    printer = sale_computer_printer_name(doc)
    payload = build_sale_ticket_bytes(doc, lines, payments, subtotals, taxes, **ticket_args)
    title = f"Factura {doc.get('numero_legal') or doc['id']}"
    return {
        "printer": printer,
        "title": title,
        "data_base64": b64encode(payload).decode("ascii"),
        "payload": payload,
    }


def print_sale_ticket_windows(doc, lines, payments, subtotals, taxes, **ticket_args):
    job = sale_ticket_print_job(doc, lines, payments, subtotals, taxes, **ticket_args)
    used = windows_printer.print_raw(job["payload"], printer_name=job["printer"], document_title=job["title"])
    return used


def silent_print_sale_ticket(item):
    """Imprime el ticket en Windows y registra la impresión, sin abrir la pantalla del comprobante."""
    doc = one("""SELECT d.*, m.codigo moneda_codigo, m.decimales moneda_decimales,
                        u.nombre cajero_nombre
                 FROM documentos d JOIN monedas m ON m.id=d.moneda
                 LEFT JOIN usuarios u ON u.id=d.usuario
                 WHERE d.id=%s AND d.tipo IN ('Venta','Nota de crédito')""", item)
    if not doc or not doc["aprobado"] or doc["anulado"]:
        raise windows_printer.WindowsPrintError("La factura debe estar aprobada y vigente.")
    settings = {**sale_print_options(), **(doc.get("copia_ticket") or {}).get("datos_fiscales", {})}
    problem = sale_print_problem(doc, settings)
    if problem:
        raise windows_printer.WindowsPrintError(problem)
    paper_model = sale_document_paper_model(doc)
    if paper_model == "a4" or (paper_model is None and settings.get("venta_modalidad_fiscal") == "sifen"):
        raise windows_printer.WindowsPrintError("La impresión sin pantalla aplica a tickets 58/80 mm.")
    paper_width = PAPER_WIDTH_BY_MODEL.get(paper_model, (doc.get("copia_ticket") or {}).get("papel") or 58)
    lines = rows("SELECT * FROM documento_articulos WHERE documento=%s ORDER BY id", item)
    payments = rows("""SELECT p.*,t.descripcion nombre,m.codigo moneda_codigo
                       FROM documento_pagos p JOIN tipos_pago t ON t.id=p.tipo_pago
                       JOIN monedas m ON m.id=t.moneda WHERE p.documento=%s ORDER BY p.id""", item)
    subtotals = {rate: sum(line["total"] for line in lines if line["iva"] == rate) for rate in (0, 5, 10)}
    taxes = {rate: sum(line["importe_iva"] for line in lines if line["iva"] == rate) for rate in (5, 10)}
    credit_note = doc["tipo"] == "Nota de crédito"
    referenced = one("""SELECT numero_legal,emision,timbrado FROM documentos
                        WHERE id=%s AND tipo='Venta'""", doc["origen"]) if credit_note and doc.get("origen") else None
    printer = print_sale_ticket_windows(
        doc, lines, payments, subtotals, taxes,
        paper_width=paper_width, credit_note=credit_note, referenced_invoice=referenced,
        ticket_branch=one("SELECT codigo,nombre FROM sucursales WHERE id=%s", doc["sucursal"]),
        printed_activities=invoice_activities_for_print(settings) or "",
        total_words=importe_en_letras(doc["total"], doc["moneda_codigo"], doc["moneda_decimales"]),
        copies=settings.get("venta_copias") or 1)
    if doc["tipo"] == "Venta":
        print_sale_vale_tickets(doc, paper_width=paper_width, printer_name=printer)
    sql("""UPDATE documentos SET impresiones=impresiones+1,impreso_en=now(),impreso_por=%s
           WHERE id=%s""", g.user["id"], item)
    g.db.commit()
    return printer


def print_sale_vale_tickets(doc, *, paper_width=58, printer_name=None):
    """Imprime un ticket por cada vale emitido desde la factura (barcode sin número en texto)."""
    vales = load_vales_for_sale(g.db, doc["id"])
    if not vales:
        return
    company = (doc.get("copia_ticket") or {}).get("empresa") or "NAWA"
    currency = doc.get("moneda_codigo") or ""
    codepage = sale_computer_ticket_codepage(doc)
    printer = printer_name or sale_computer_printer_name(doc)
    for vale in vales:
        payload = build_vale_ticket_bytes(
            vale,
            company_name=company,
            currency_code=currency,
            paper_width=paper_width,
            codepage=codepage,
        )
        windows_printer.print_raw(
            payload,
            printer_name=printer,
            document_title=f"Vale {vale['numero']}",
        )


def maybe_silent_print_after_sale(item):
    if sale_document_print_mode() != "directo" or sale_document_show_receipt():
        return
    try:
        printer = silent_print_sale_ticket(item)
        flash(f"Ticket enviado a {printer}.", "saved")
    except windows_printer.WindowsPrintError as error:
        flash(str(error), "error")


def print_pos_sale_ticket(item):
    """POS: imprime el ticket tras guardar y aprobar la factura."""
    try:
        printer = silent_print_sale_ticket(item)
        flash(f"Ticket enviado a {printer}.", "saved")
        for note in load_vale_redemption_credit_notes(item):
            try:
                silent_print_sale_ticket(note["id"])
                flash(
                    f"Ticket de nota de crédito {note.get('numero_legal') or note['id']} enviado a {printer}.",
                    "saved",
                )
            except windows_printer.WindowsPrintError as note_error:
                flash(
                    f"La nota de crédito del vale se generó, pero no se pudo imprimir: {note_error}",
                    "error",
                )
        return printer
    except windows_printer.WindowsPrintError as error:
        flash(f"La factura se guardó y aprobó, pero no se pudo imprimir el ticket: {error}", "error")
        return None


def sale_print_options():
    if not g.article_options:
        return {}
    if g.company_parameters:
        return one("""SELECT o.venta_modalidad_fiscal,o.venta_domicilio_fiscal,e.venta_actividad_economica,
                             o.venta_genera_cdc,e.venta_tipo_contribuyente,o.venta_copias,o.venta_papel,
                             o.venta_imprime_actividades
                      FROM empresas e LEFT JOIN opciones o ON o.empresa_id=e.id WHERE e.id=%s""",
                   g.user["empresa"]) or {}
    return one("""SELECT venta_modalidad_fiscal,venta_domicilio_fiscal,venta_actividad_economica,
                         venta_genera_cdc,venta_tipo_contribuyente,venta_copias,venta_papel,venta_imprime_actividades
                  FROM opciones WHERE empresa_id=%s""", g.user["empresa"]) or {}


def normalize_invoice_activities(value):
    activities = []
    principal = False
    for number, line in enumerate(value.splitlines(), start=1):
        if not line.strip():
            continue
        parts = [part.strip() for part in line.split("|", 2)]
        if len(parts) != 3 or not re.fullmatch(r"[0-9]+", parts[0]) or parts[1].upper() not in ("P", "S") or not parts[2]:
            raise ValueError(f"Revisá la actividad de la línea {number}. Usá Código | P o S | Descripción.")
        code, kind, description = parts
        kind = kind.upper()
        if kind == "P":
            if principal:
                raise ValueError("Marcá solo una actividad como principal (P).")
            principal = True
        activities.append(f"{code} | {kind} | {description}")
    return "\n".join(activities)


def invoice_activities_for_print(settings):
    mode = settings.get("venta_imprime_actividades") or "todas"
    if mode == "ninguna":
        return ""
    activities = []
    for line in (settings.get("venta_actividad_economica") or "").splitlines():
        parts = [part.strip() for part in line.split("|", 2)]
        if len(parts) == 3 and parts[1].upper() in ("P", "S"):
            if mode == "todas" or parts[1].upper() == "P":
                activities.append(parts[2])
        elif mode == "todas" and line.strip():
            legacy = line.split("|", 1)
            description = legacy[1] if len(legacy) == 2 and legacy[0].strip().isdigit() else line
            activities.append(description.strip())
    return "\n".join(activities)


def build_invoice_cdc(ruc, legal_number, issued_on, taxpayer_type, document_type="Venta"):
    issuer = re.fullmatch(r"([0-9]{1,8})\s*-\s*([0-9])", (ruc or "").strip())
    if not issuer or normalize_ruc(ruc.strip())[1]:
        raise ValueError("Configurá el RUC válido del emisor con su dígito verificador para generar el CDC.")
    if not re.fullmatch(r"[0-9]{3}-[0-9]{3}-[0-9]{7}", legal_number or ""):
        raise ValueError("El documento requiere número legal para generar el CDC.")
    if taxpayer_type not in (1, 2) or not issued_on:
        raise ValueError("Falta el tipo de contribuyente o la fecha de emisión para generar el CDC.")
    establishment, point, serial = legal_number.split("-")
    security = secrets.randbelow(999_999_999) + 1
    while security == int(serial):
        security = secrets.randbelow(999_999_999) + 1
    type_code = {"Venta": "01", "Nota de crédito": "05"}[document_type]
    base = (f"{type_code}{issuer[1]:0>8}{issuer[2]}{establishment}{point}{serial}"
            f"{taxpayer_type}{issued_on:%Y%m%d}1{security:09d}")
    remainder = sum(int(digit) * (position % 10 + 2)
                    for position, digit in enumerate(reversed(base))) % 11
    return base + str(11 - remainder if remainder > 1 else 0)


def post_direct_sale_cost(item, collect=False):
    if not g.get("stock_sales_accounting"):
        return
    sale = one("""SELECT * FROM documentos WHERE id=%s AND tipo='Venta'
                  AND EXISTS (SELECT 1 FROM documento_articulos WHERE documento=%s AND repone)""", item, item)
    if not sale or not sale["actualiza_stock"]:
        return
    company = g.user["empresa"]
    currency = required(journal_currencies(company, None), "Configurá las dos monedas contables.")
    if currency["principal"] != "PYG":
        raise ValueError("El costo de ventas requiere PYG como moneda principal.")
    exchange = sale.get("tasa_secundaria") or journal_exchange_rate(company, currency, sale["emision"])
    if not exchange:
        raise ValueError("Falta la tasa de cambio contable para el costo de ventas.")
    defaults = purchase_account_defaults()
    details = rows("""SELECT l.articulo,l.cantidad,l.descripcion,l.costo_unitario_pyg,
           a.cuenta_costo,a.cuenta_stock,g.cuenta_costo AS costo_grupo,g.cuenta_stock AS stock_grupo
        FROM documento_articulos l JOIN articulos a ON a.id=l.articulo
        LEFT JOIN grupos_articulos g ON g.id=a.grupo
        WHERE l.documento=%s AND l.repone ORDER BY l.id""", item)
    entries = []
    for line in details:
        label = line["descripcion"]
        cost = line["costo_unitario_pyg"]
        if cost is None:
            raise ValueError(f"Falta el costo de salida para {label}.")
        value = rounded(cost * line["cantidad"], currency["dec_principal"])
        if not value:
            continue
        expense = validate_purchase_account(line["cuenta_costo"] or line["costo_grupo"]
                                           or defaults.get("cuenta_costo"), f"costo de ventas de {label}")
        inventory = validate_purchase_account(line["cuenta_stock"] or line["stock_grupo"]
                                             or defaults.get("cuenta_stock"), f"inventario de {label}")
        if expense == inventory:
            raise ValueError(f"Configurá cuentas distintas para costo e inventario de {label}.")
        entries.extend((
            purchase_posting_line(expense, value, label, sale.get("ceco_costo_ventas"),
                                  benefit=sale.get("cebe_costo_ventas")),
            purchase_posting_line(inventory, -value, label, article=line["articulo"]),
        ))
    if collect:
        return entries
    if entries:
        apply_automatic_purchase_journal("CV" if sales_posting_installed() else "FV", item, "aprobar", sale["emision"], sale["sucursal"],
                                         currency["moneda_principal"], entries, currency, Decimal(1),
                                         exchange, description="Costo de venta")


def pos_defer_journals_installed():
    return bool(g.get("article_options") and one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='opciones' AND column_name='pos_diferir_asientos') AS listo""")["listo"])


def sale_journal_flag_installed():
    return bool(one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='documentos' AND column_name='asiento_generado') AS listo""")["listo"])


def defer_pos_sale_journals():
    """True si Opciones → Contabilidad pide diferir asientos de ventas del POS."""
    if not pos_defer_journals_installed():
        return False
    option = one("SELECT pos_diferir_asientos FROM opciones WHERE empresa_id=%s", g.user["empresa"])
    return bool(option and option["pos_diferir_asientos"])


def mark_sale_journal_generated(item, generated):
    if sale_journal_flag_installed():
        sql("UPDATE documentos SET asiento_generado=%s WHERE id=%s AND tipo='Venta'", generated, item)


def approve_issued_document(item, from_pos=False):
    if one("SELECT 1 FROM documentos WHERE id=%s AND tipo='Venta'", item):
        transition_sale_cheques(item, "Registrado", "En Cartera")
        transition_sale_vales(item, "Emitido", "Canjeado")
        if from_pos and defer_pos_sale_journals():
            mark_sale_journal_generated(item, False)
        else:
            if sales_posting_installed():
                post_commercial_sale(item)
            else:
                post_direct_sale_cost(item)
            mark_sale_journal_generated(item, True)
    doc = one("""UPDATE documentos SET aprobado=true WHERE id=%s
                 RETURNING id, tipo, numero, numero_legal, emision, copia_ticket, sifen_cdc, sifen_estado,
                           cliente, moneda, sucursal, caja_emision""", item)
    if doc["tipo"] == "Venta":
        existing = load_vales_for_sale(g.db, item)
        if not existing:
            lines = rows(
                "SELECT articulo, cantidad, precio, vale_beneficiario FROM documento_articulos "
                "WHERE documento=%s ORDER BY id",
                item,
            )
            emit_vales_compras_propios(g.db, doc, lines)
        # Canje POS: NC referenciando esta factura, con artículo de la factura que emitió el vale.
        create_vale_redemption_credit_notes(item)
    if doc["tipo"] not in ("Venta", "Nota de crédito"):
        return
    settings = sale_print_options()
    snapshot = doc["copia_ticket"]
    fiscal = snapshot.get("datos_fiscales", {})
    mode = fiscal.get("venta_modalidad_fiscal") or settings.get("venta_modalidad_fiscal")
    if mode != "sifen" or not settings.get("venta_genera_cdc"):
        return
    if doc["sifen_cdc"] and (doc["sifen_estado"] or "").strip().casefold() not in {"pendiente", "error"}:
        raise ValueError("El documento ya tiene un CDC en otro estado SIFEN. Revisá su estado antes de aprobar.")
    cdc = build_invoice_cdc(snapshot.get("ruc"), doc["numero_legal"], doc["emision"],
                            settings["venta_tipo_contribuyente"], doc["tipo"])
    sql("UPDATE documentos SET sifen_cdc=%s, sifen_estado='Pendiente', sifen_qr_url=NULL WHERE id=%s", cdc, item)


def sifen_print_data(doc):
    cdc = doc.get("sifen_cdc") or ""
    qr = doc.get("sifen_qr_url") or ""
    if len(qr) > 2048 or not re.fullmatch(r"[0-9]{44}", cdc):
        return None
    try:
        url = urlsplit(qr)
        params = parse_qs(url.query)
    except ValueError:
        return None
    if (url.scheme, url.netloc, url.path) != ("https", "ekuatia.set.gov.py", "/consultas/qr"):
        return None
    if params.get("Id") != [cdc] or not params.get("cHashQR"):
        return None
    return cdc, qr


def invoice_qr_image(value):
    from reportlab.graphics import renderSVG
    from reportlab.graphics.barcode.qr import QrCodeWidget
    from reportlab.graphics.shapes import Drawing

    qr = QrCodeWidget(value, barWidth=100, barHeight=100)
    drawing = Drawing(100, 100)
    drawing.add(qr)
    svg = renderSVG.drawToString(drawing)
    return "data:image/svg+xml;base64," + b64encode(svg.encode("utf-8")).decode("ascii")


def sale_print_problem(doc, settings):
    mode = settings.get("venta_modalidad_fiscal")
    if mode not in ("autoimpresor", "sifen"):
        return ("Configurá la modalidad fiscal en Opciones Generales → Ventas." if not mode
                else "El formato de impresión de esta modalidad fiscal todavía no está disponible.")
    if mode == "sifen" and doc["tipo"] == "Venta":
        if not re.fullmatch(r"[0-9]{44}", doc.get("sifen_cdc") or ""):
            return "Generá el CDC de la factura electrónica antes de imprimir."
    if not (doc["numero_legal"] and doc["timbrado"] and doc["fin_timbrado"]
            and doc["inicio_timbrado"] and doc["inicio_timbrado"] <= doc["emision"] <= doc["fin_timbrado"]):
        return "El documento debe tener número legal y timbrado vigente a la fecha de emisión."
    if not all(settings.get(key) for key in ("venta_domicilio_fiscal", "venta_actividad_economica")):
        return "Completá el domicilio fiscal y la actividad económica en Opciones Generales → Ventas."
    if not all(doc["copia_ticket"].get(key) for key in ("empresa", "ruc", "direccion_local")):
        return "El documento debe contener razón social, RUC y dirección del establecimiento."
    return None


@app.post("/documento/<int:item>/imprimir-directo")
def document_print_direct(item):
    """Prepara o envía el ticket RAW. El navegador usa el agente local; no abre diálogo de Chrome."""
    doc = one("""SELECT d.*, m.codigo moneda_codigo, m.decimales moneda_decimales,
                        u.nombre cajero_nombre
                 FROM documentos d JOIN monedas m ON m.id=d.moneda
                 LEFT JOIN usuarios u ON u.id=d.usuario
                 WHERE d.id=%s AND d.tipo IN ('Venta','Nota de crédito')""", item)
    if doc is None:
        abort(404)
    section = "notas" if doc["tipo"] == "Nota de crédito" else "ventas"
    if not can_list(section) or (not is_admin() and doc["sucursal"] != g.user["sucursal"]):
        abort(403)
    if not doc["aprobado"] or doc["anulado"]:
        return {"ok": False, "error": "La factura debe estar aprobada y vigente."}, 409
    settings = {**sale_print_options(), **(doc.get("copia_ticket") or {}).get("datos_fiscales", {})}
    problem = sale_print_problem(doc, settings)
    if problem:
        return {"ok": False, "error": problem}, 409
    paper_model = sale_document_paper_model(doc)
    paper_width = PAPER_WIDTH_BY_MODEL.get(paper_model, (doc.get("copia_ticket") or {}).get("papel") or 58)
    if paper_model == "a4" or (paper_model is None and settings.get("venta_modalidad_fiscal") == "sifen"):
        return {"ok": False,
                "error": "La impresión directa sin diálogo aplica a tickets 58/80 mm. Para A4 usá vista previa."}, 409
    lines = rows("SELECT * FROM documento_articulos WHERE documento=%s ORDER BY id", item)
    payments = rows("""SELECT p.*,t.descripcion nombre,m.codigo moneda_codigo
                       FROM documento_pagos p JOIN tipos_pago t ON t.id=p.tipo_pago
                       JOIN monedas m ON m.id=t.moneda WHERE p.documento=%s ORDER BY p.id""", item)
    subtotals = {rate: sum(line["total"] for line in lines if line["iva"] == rate) for rate in (0, 5, 10)}
    taxes = {rate: sum(line["importe_iva"] for line in lines if line["iva"] == rate) for rate in (5, 10)}
    credit_note = section == "notas"
    referenced = one("""SELECT numero_legal,emision,timbrado FROM documentos
                        WHERE id=%s AND tipo='Venta'""", doc["origen"]) if credit_note and doc.get("origen") else None
    ticket_branch = one("SELECT codigo,nombre FROM sucursales WHERE id=%s", doc["sucursal"])
    copies = settings.get("venta_copias") or 1
    job = sale_ticket_print_job(
        doc, lines, payments, subtotals, taxes,
        paper_width=paper_width, credit_note=credit_note, referenced_invoice=referenced,
        ticket_branch=ticket_branch,
        printed_activities=invoice_activities_for_print(settings) or "",
        total_words=importe_en_letras(doc["total"], doc["moneda_codigo"], doc["moneda_decimales"]),
        copies=copies)
    public_job = {
        "ok": True,
        "printed": False,
        "printer": job["printer"],
        "title": job["title"],
        "data_base64": job["data_base64"],
        "agent_url": "http://127.0.0.1:19158",
        "printers": windows_printer.list_printers() if windows_printer.available() else [],
    }
    action = (request.form.get("accion") or "servidor").strip().lower()
    if action == "preparar":
        return public_job
    try:
        used = windows_printer.print_raw(job["payload"], printer_name=job["printer"], document_title=job["title"])
    except windows_printer.WindowsPrintError as error:
        public_job.update(ok=False, error=str(error),
                          printers=windows_printer.list_printers() if windows_printer.available() else [])
        return public_job, 503
    public_job.update(ok=True, printed=True, printer=used)
    return public_job


@app.post("/ventas/<int:item>/confirmar-impresion", defaults={"section": "ventas"})
@app.post("/notas/<int:item>/confirmar-impresion", defaults={"section": "notas"})
def confirm_sale_print(item, section):
    doc = one("SELECT * FROM documentos WHERE id=%s AND tipo=%s FOR UPDATE", item, TYPES[section])
    if not doc:
        abort(404)
    if not can_list(section) or (not is_admin() and doc["sucursal"] != g.user["sucursal"]):
        abort(403)
    if not doc["aprobado"] or doc["anulado"]:
        abort(409)
    if sale_print_problem(doc, {**sale_print_options(), **doc["copia_ticket"].get("datos_fiscales", {})}):
        abort(409)
    if request.form.get("impresiones", type=int) != doc["impresiones"]:
        return redirect(url_for("document_view", item=item), code=303)
    sql("UPDATE documentos SET impresiones=impresiones+1,impreso_en=now(),impreso_por=%s WHERE id=%s",
        g.user["id"], item)
    g.db.commit()
    return redirect(url_for("document_view", item=item, refrescar_listado=["ventas", "notas"] if section == "notas" else "ventas"), code=303)


@app.get("/documento/<int:item>/estado")
def invoice_status(item):
    invoice = one(f"""SELECT d.*, m.codigo moneda_codigo, s.nombre sucursal_nombre,
                              coalesce(p.nombre, d.copia_ticket->'cliente'->>'nombre', c.nombre) tercero,
                              CASE WHEN d.tipo='Compra' THEN {purchase_balance_expression()} END saldo_compra_visible
                       FROM documentos d JOIN monedas m ON m.id=d.moneda
                       JOIN sucursales s ON s.id=d.sucursal
                       LEFT JOIN proveedores p ON p.id=d.proveedor
                       LEFT JOIN clientes c ON c.id=d.cliente
                       WHERE d.id=%s AND (d.tipo='Venta' OR (d.tipo='Compra' AND d.tipo_compra='Factura'))""", item)
    if invoice is None:
        abort(404)
    purchase = invoice["tipo"] == "Compra"
    if not can_list("compras" if purchase else "ventas") or (
        not is_admin() and invoice["sucursal"] != g.user["sucursal"]
    ):
        abort(403)
    balance = invoice["saldo_compra_visible"] if purchase else (
        0 if invoice["anulado"] else sale_balance(invoice)
    )
    lines = rows("""SELECT codigo,descripcion,unidad,cantidad,precio,descuento,total,iva
                    FROM documento_articulos WHERE documento=%s ORDER BY id""", item)
    can_view_notes = can_list("compras" if purchase else "notas")
    notes = rows("""SELECT n.id,coalesce(n.numero_legal,n.numero,n.id::text) numero,n.emision,n.aprobado,n.anulado,
                           n.total,m.codigo moneda_codigo,
                           CASE WHEN n.aprobado AND NOT n.anulado THEN n.aplicado_saldo_nc ELSE 0 END aplicado
                    FROM documentos n JOIN monedas m ON m.id=n.moneda
                    WHERE n.origen=%s AND n.tipo=%s AND (NOT %s OR n.tipo_compra='Nota de crédito')
                    ORDER BY n.emision,n.id""", item, "Compra" if purchase else "Nota de crédito", purchase) if can_view_notes else []
    return render_template("invoice_status.html", item=item, invoice=invoice, purchase=purchase,
                           balance=balance, lines=lines, notes=notes, can_view_notes=can_view_notes)


@app.get("/documento/<int:item>/comprobante")
def document_receipt(item):
    return show_document(item, receipt=True)


def show_document(item, receipt=False):
    doc = required(one("""SELECT d.*,u.usuario creado_por,u.nombre cajero_nombre,m.codigo moneda_codigo,m.decimales moneda_decimales,ml.codigo moneda_local_codigo,t.nombre termino_nombre FROM documentos d JOIN usuarios u ON u.id=d.usuario JOIN monedas m ON m.id=d.moneda LEFT JOIN monedas ml ON ml.id=d.moneda_local LEFT JOIN terminos_pago t ON t.id=d.termino_pago WHERE d.id=%s""",item),"Documento inexistente.")
    section = next(key for key, value in TYPES.items() if value == doc["tipo"])
    if not can_list(section) or (not is_admin() and doc["sucursal"] != g.user["sucursal"]):
        abort(403)
    if section in ("ventas", "notas") and receipt and (not doc["aprobado"] or doc["anulado"]):
        return redirect(url_for("document_view", item=item))
    if section == "compras" and not receipt:
        return document_new("compras", purchase_id=item, viewing=True)
    if section == "compras":
        doc.update(one("""SELECT p.nombre proveedor_nombre,s.nombre sucursal_nombre,b.nombre deposito_nombre
                          FROM documentos d JOIN sucursales s ON s.id=d.sucursal JOIN depositos b ON b.id=d.deposito
                          LEFT JOIN proveedores p ON p.id=d.proveedor WHERE d.id=%s""", item))
    audit = purchase_audit(doc)
    audit["Turno de caja"] = doc["sesion"] or "Sin turno asociado"
    default_code = {"ventas": "FV", "compras": "FC", "notas": "NCV"}[section]
    code = doc.get("transaccion_origen") or default_code
    audit.update({"Transacción de origen": code, "Número de origen": doc.get("numero_transaccion_origen") or doc.get("origen") or 0})
    if section == "notas" and doc["origen"]:
        audit.update({"Transacción de origen": "FV", "Número de origen": doc["origen"],
                      "Número legal de la factura de origen": doc["numero_legal_origen"]})
    schedule = rows("SELECT * FROM documento_vencimientos WHERE documento=%s ORDER BY numero_cuota", item)
    if section == "ventas" and schedule:
        if doc["anulado"]:
            for quota in schedule:
                quota["saldo"] = Decimal(0)
        else:
            for quota, balance in sale_installment_balances(doc, schedule, sale_balance(doc)):
                quota["saldo"] = balance
    lines = rows("SELECT * FROM documento_articulos WHERE documento=%s ORDER BY id", item)
    payments = rows("""SELECT p.*,t.descripcion nombre,m.codigo moneda_codigo,
                              (to_jsonb(p)->>'cheque_cliente') AS cheque_vinculado
                       FROM documento_pagos p JOIN tipos_pago t ON t.id=p.tipo_pago
                       JOIN monedas m ON m.id=t.moneda WHERE p.documento=%s ORDER BY p.id""", item)
    if section in ("ventas", "notas") and receipt:
        credit_note = section == "notas"
        referenced_invoice = one("""SELECT numero_legal,emision,timbrado,sifen_cdc FROM documentos
                                    WHERE id=%s AND tipo='Venta'""", doc["origen"]) if credit_note and doc["origen"] else None
        settings = {**sale_print_options(), **doc["copia_ticket"].get("datos_fiscales", {})}
        problem = sale_print_problem(doc, settings)
        subtotals = {rate: sum(line["total"] for line in lines if line["iva"] == rate) for rate in (0, 5, 10)}
        taxes = {rate: sum(line["importe_iva"] for line in lines if line["iva"] == rate) for rate in (5, 10)}
        electronic = settings.get("venta_modalidad_fiscal") == "sifen"
        paper_model = sale_document_paper_model(doc)
        print_mode = sale_document_print_mode(doc)
        copies = settings.get("venta_copias") or (1 if electronic else 2)
        paper_width = PAPER_WIDTH_BY_MODEL.get(paper_model, doc["copia_ticket"].get("papel"))
        a4 = paper_model == "a4" or (paper_model is None and electronic)
        if (print_mode == "directo" and not sale_document_show_receipt(doc) and not a4 and not problem
                and doc["aprobado"] and not doc["anulado"]):
            try:
                printer = silent_print_sale_ticket(item)
                flash(f"Ticket enviado a {printer}.", "saved")
            except windows_printer.WindowsPrintError as error:
                flash(str(error), "error")
            return redirect(url_for("document_view", item=item,
                                    refrescar_listado=["ventas", "notas"] if section == "notas" else "ventas"), code=303)
        ticket_branch = one("SELECT codigo,nombre FROM sucursales WHERE id=%s", doc["sucursal"]) if not a4 and not problem else None
        invoice_logo = None
        if a4 and not problem:
            issuer_logo = one("""SELECT e.logo_imagen,e.logo_url FROM sucursales s
                                  JOIN empresas e ON e.id=s.empresa WHERE s.id=%s""", doc["sucursal"])
            if issuer_logo:
                if issuer_logo["logo_imagen"]:
                    invoice_logo = "data:image/png;base64," + b64encode(issuer_logo["logo_imagen"]).decode("ascii")
                else:
                    invoice_logo = issuer_logo["logo_url"]
        has_cdc = bool(re.fullmatch(r"[0-9]{44}", doc.get("sifen_cdc") or ""))
        qr_data = sifen_print_data(doc) if electronic and not problem else None
        qr_image = invoice_qr_image(qr_data[1]) if qr_data else None
        return render_template("sale_thermal.html", d=doc, fiscal=settings, problem=problem,
                               section=section, credit_note=credit_note, referenced_invoice=referenced_invoice,
                               has_cdc=has_cdc,
                               electronic=electronic, qr_image=qr_image,
                               printed_activities=invoice_activities_for_print(settings),
                               lines=lines, subtotals=subtotals, taxes=taxes, payments=payments,
                               total_words=importe_en_letras(doc["total"], doc["moneda_codigo"],
                                                              doc["moneda_decimales"]),
                               a4=a4, ticket_branch=ticket_branch, invoice_logo=invoice_logo,
                               copies=copies, paper_width=paper_width, print_mode=print_mode,
                               printer_name=sale_computer_printer_name(doc),
                               direct_print=print_mode == "directo" and not a4 and not problem)
    invoice_detail = section == "ventas" and not receipt
    sale_detail = section in ("ventas", "notas") and not receipt
    if sale_detail:
        doc.update(one("""SELECT s.nombre AS sucursal_nombre,b.nombre AS deposito_nombre,m.descripcion AS moneda_descripcion
                          FROM documentos d JOIN sucursales s ON s.id=d.sucursal
                          JOIN depositos b ON b.id=d.deposito JOIN monedas m ON m.id=d.moneda WHERE d.id=%s""", item))
        doc["vencimiento_visible"] = (
            doc["emision"] if doc["condicion"] == "Contado"
            else doc["vencimiento"] or (schedule[0]["vencimiento"] if schedule else None)
        )
        if invoice_detail:
            doc["saldo_visible"] = 0 if doc["anulado"] else sale_balance(doc)
    if section == "notas":
        refunded = sum(p["importe"] for p in payments if p["movimiento"] == "Reintegro") if doc["aprobado"] else 0
        doc["saldo_visible"] = 0 if doc["anulado"] else max(0, doc["total"] - doc["aplicado_saldo_nc"] - refunded)
    if section == "ventas":
        price_list = one("SELECT nombre FROM listas_precios WHERE id=%s", doc.get("lista"))
        doc["lista_venta_nombre"] = price_list["nombre"] if price_list else None
    if section == "ventas" and g.get("sales_channels"):
        channel = one("SELECT codigo || ' · ' || nombre AS nombre FROM canales_venta WHERE id=%s",
                      doc.get("canal_venta"))
        doc["canal_venta_nombre"] = channel["nombre"] if channel else None
        doc["benefit_installed"] = "cebe_costo_ventas" in doc or sale_benefit_installed()
        if doc["benefit_installed"]:
            benefit = one("SELECT cebe_costo_ventas FROM documentos WHERE id=%s", item)
            doc["cebe_venta_nombre"] = sale_benefit_name(benefit["cebe_costo_ventas"])
    journal_code = {"ventas": "FV", "notas": "NCV"}.get(section)
    linked_journal = transaction_journal(journal_code, item) if journal_code else None
    return render_template("ticket.html", linked_journal=linked_journal,
                           cost_journal=transaction_journal("CV",item) if section=="ventas" else None, can_disapprove_sale=sale_can_disapprove_sifen(doc), d=doc, section=section, sale_detail=sale_detail,
                           invoice_rate=normalized_invoice_rate(doc["tasa_aplicada"], doc["conversion"]) if section=="ventas" else None,
        can_edit=invoice_detail and can_edit_sale(doc),
        can_edit_credit=section == "notas" and sale_detail and can_edit_credit_note(doc),
        can_dispatch=invoice_detail and doc["aprobado"] and not doc["anulado"] and not doc["actualiza_stock"]
        and can_list("salidas_stock") and bool(sales_dispatch_lines(doc["sucursal"], doc["orden_venta"], item)),
        can_credit=invoice_detail and is_admin() and doc["aprobado"] and not doc["anulado"]
        and bool(doc["numero_legal"]) and not has_credit_note(item),
        can_disapprove=section == "compras" and doc["aprobado"] and not doc["anulado"] and not has_purchase_followup(item),
        audit=audit, schedule=schedule, lines=lines, payments=payments)


COUNT_FILTERS = dict(zip(
    ("grupo", "area", "rubro", "subrubro"), ("grupo", *ARTICLE_CLASSIFICATIONS)
))


COUNT_MODES = {"todos": "Todos", "con_stock": "Solo con stock", "sin_stock": "Solo sin stock"}


@app.cli.command("actualizar-filtros-conteo")
def update_count_filters():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_filtros_conteo.sql").read_text(encoding="utf-8"))
    click.echo("Filtros de cabecera de Conteos de Stock habilitados.")


@app.cli.command("actualizar-estado-conteos")
def update_count_status():
    with connection() as db:
        for migration in ("migracion_filtros_conteo.sql", "migracion_estado_conteos.sql"):
            db.execute(Path(__file__).with_name(migration).read_text(encoding="utf-8"))
    click.echo("Estados y auditoría de Conteos de Stock habilitados.")


def count_saved_filters(form):
    mode = form.get("tipo_conteo", "todos")
    if mode not in COUNT_MODES:
        raise ValueError("Seleccioná un tipo de conteo válido.")
    saved = {"tipo_conteo": mode}
    for key in COUNT_FILTERS:
        selected = form.get(key, type=int)
        if selected is not None:
            table = "grupos_articulos" if key == "grupo" else "clasificaciones"
            entry = required(one(f"SELECT id,codigo || ' · ' || descripcion nombre FROM {table} WHERE id=%s",
                                 selected), "Un filtro de artículos ya no está disponible.")
            saved[key] = entry
    return saved


def count_article_rows(filters, article_ids=None, search=None):
    depot = required(filters.get("deposito", type=int), "Seleccioná un depósito.")
    required(one("SELECT id FROM depositos WHERE id=%s AND activo", depot), "Seleccioná un depósito activo.")
    mode = filters.get("tipo_conteo", "todos")
    stock_filter = {"todos": "", "con_stock": " AND coalesce(s.cantidad,0)>0",
                    "sin_stock": " AND coalesce(s.cantidad,0)=0"}.get(mode)
    if stock_filter is None:
        raise ValueError("Seleccioná un tipo de conteo válido.")
    conditions = []
    params = [depot]
    for key, column in COUNT_FILTERS.items():
        if filters.get(key):
            value = filters.get(key, type=int)
            if not value or not g.article_options:
                raise ValueError("Revisá los filtros de artículos.")
            conditions.append(f" AND a.{column}=%s")
            params.append(value)
    if article_ids is not None:
        conditions.append(" AND a.id=ANY(%s)")
        params.append(article_ids)
    if search:
        conditions.append(" AND (a.codigo=%s OR a.barras=%s)")
        params.extend((search, search))
    articles = rows("""SELECT a.id,a.codigo,a.barras,a.nombre,a.unidad,coalesce(u.decimales,3) decimales,
                              coalesce(s.cantidad,0)::text referencia,coalesce(s.revision,0)::text revision
                       FROM articulos a LEFT JOIN stock s ON s.articulo=a.id AND s.deposito=%s
                       LEFT JOIN unidades_medida u ON u.codigo=a.unidad AND u.empresa_id=a.empresa_id
                       WHERE a.activo AND a.controla_stock""" + stock_filter + "".join(conditions)
                    + " ORDER BY a.codigo,a.id", *params)
    return depot, articles


@app.get("/inventario/conteos/articulos")
def count_articles():
    administrator()
    term = request.args.get("buscar", "").strip()[:120]
    filters = request.args
    if term:
        filters = filters.__class__({"deposito": filters.get("deposito", "")})
    _, articles = count_article_rows(filters, search=term)
    response = make_response({"articulos": articles})
    response.headers["Cache-Control"] = "no-store"
    return response


def validate_count_reload(form):
    submitted = form.getlist("articulo", type=int)
    if not submitted:
        raise ValueError("Agregá al menos un artículo al conteo.")
    filters = form.__class__({"deposito": form.get("deposito", "")})
    depot, articles = count_article_rows(filters, article_ids=submitted)
    if (sorted(submitted) != sorted(line["id"] for line in articles)
        or any(form.get(f"revision_{line['id']}") != line["revision"] for line in articles)):
        raise ValueError("Cambió la lista o la existencia del depósito. Volvé a cargar los artículos antes de guardar.")
    return depot, articles


def insert_count_lines(count, articles, form):
    for line in articles:
        entered = form.get(f"fisico_nuevo_{line['id']}", "").strip() or None
        physical = money(entered, line["decimales"]) if entered is not None else None
        sql("""INSERT INTO conteo_articulos(conteo,articulo,unidad,referencia,revision,fisico)
               VALUES(%s,%s,%s,%s,%s,%s)""", count,line["id"],line["unidad"],
            line["referencia"],line["revision"],physical)


def count_filter_options():
    groups = option_rows("grupos_articulos") if g.article_options else []
    choices = {}
    if g.article_options:
        configured = current_article_options()
        for key, option in zip(("area", "rubro", "subrubro"), ARTICLE_TYPE_OPTIONS):
            choices[key] = rows("""SELECT id,codigo || ' · ' || descripcion nombre
                                   FROM clasificaciones WHERE tipo_clasificacion=%s ORDER BY codigo,id""",
                                configured[option])
    return dict(groups=groups, choices=choices, count_modes=COUNT_MODES)


@app.route("/inventario/conteos/nuevo",methods=["GET","POST"])
def count_new():
    administrator()
    if request.method == "POST":
        depot, articles = validate_count_reload(request.form)
        count = one("""INSERT INTO conteos(deposito,usuario,observacion,creado_en,creado_por,filtros_articulos)
                       VALUES(%s,%s,%s,now(),%s,%s) RETURNING id""",
                    depot,g.user["id"],field("observacion"),g.user["usuario"],
                    Jsonb(count_saved_filters(request.form)))["id"]
        insert_count_lines(count, articles, request.form)
        g.db.commit()
        return redirect(url_for("count_edit", item=count, refrescar_listado="conteos"), code=303)
    copy_id = request.args.get("copiar",type=int)
    copied = required(one("SELECT deposito,observacion,filtros_articulos FROM conteos WHERE id=%s",copy_id),"Conteo inexistente.") if copy_id is not None else {}
    return render_template("count_new.html",depots=option_rows("depositos"),copied=copied,
                           **count_filter_options())


def delete_count_lines(item, identifiers):
    if not identifiers:
        return
    sql("""UPDATE movimientos_stock SET linea_conteo=NULL,
           concepto=concepto || ' · Conteo #' || %s::text
           WHERE linea_conteo=ANY(%s)""", item, identifiers)
    sql("DELETE FROM conteo_articulos WHERE conteo=%s AND id=ANY(%s)", item, identifiers)


@app.cli.command("actualizar-descuentos")
def update_discounts():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_descuentos.sql").read_text(encoding="utf-8"))
    click.echo("Reglas de descuentos actualizadas.")


@app.cli.command("actualizar-numeracion-stock")
def update_stock_numbering():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_numeracion_stock.sql").read_text(encoding="utf-8"))
    click.echo("Numeración por empresa y tipo de movimiento habilitada.")


@app.cli.command("actualizar-ajustes-conteo")
def update_count_adjustments():
    with connection() as db:
        for migration in ("migracion_filtros_conteo.sql", "migracion_estado_conteos.sql", "migracion_ajustes_conteo.sql"):
            db.execute(Path(__file__).with_name(migration).read_text(encoding="utf-8"))
    click.echo("Transacciones de ajustes de Conteos de Stock habilitadas.")


def count_adjustment_options():
    if not g.article_options:
        return {}
    columns = "causa_ajuste_entrada,causa_ajuste_salida,conteo_actualiza_stock"
    if sale_outbound_cause_installed():
        columns += ",causa_salida_venta"
    return one(f"SELECT {columns} FROM opciones WHERE empresa_id=%s", g.user["empresa"]) or {}


def sale_outbound_cause_installed():
    return bool(g.get("article_options") and one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='opciones' AND column_name='causa_salida_venta') AS listo""")["listo"])


def required_sale_outbound_cause():
    options = count_adjustment_options()
    cause = options.get("causa_salida_venta")
    required(one("""SELECT id FROM causas_stock WHERE id=%s AND activo AND permite_salida FOR SHARE""", cause),
             "Configurá la causa Salida por Venta en Opciones Generales → Stock.")
    return cause


def validate_count_cause(kind, cause):
    flag = STOCK_CAUSE_FLAGS[kind]
    required(one(f"SELECT id FROM causas_stock WHERE id=%s AND activo AND {flag} FOR SHARE", cause),
             f"Configurá una causa activa para ajustes de {kind.lower()} en Opciones Generales → Stock.")


def generate_count_adjustments(count, lines):
    groups = {"Entrada": [], "Salida": []}
    for line in lines:
        if line["fisico"] is None:
            raise ValueError("Completá el conteo de todos los artículos. Cero es una cantidad válida.")
        stock = stock_row(count["deposito"], line["articulo"])
        if stock["revision"] != line["revision"]:
            raise ValueError(f"El artículo {line['codigo']} tiene movimientos posteriores. Actualizá la referencia y volvé a contarlo.")
        delta = line["fisico"] - stock["cantidad"]
        if delta:
            groups["Entrada" if delta > 0 else "Salida"].append((line, abs(delta)))
    if not any(groups.values()):
        raise ValueError("El conteo no tiene diferencias para generar ajustes.")
    options = count_adjustment_options()
    places = precision_for("monedas", "PYG", 0)
    generated = []
    for kind, details in groups.items():
        if not details:
            continue
        cause = options.get("causa_ajuste_" + kind.lower())
        validate_count_cause(kind, cause)
        costs = {line["articulo"]: line["costo_sin_iva_pyg"] for line in
                 dispatch_article_costs(count["sucursal"], [line["articulo"] for line, _ in details], places)}
        doc_id = one("""INSERT INTO documentos_stock(tipo,sucursal,deposito,causa,tipo_transaccion,creado_por,conteo_origen)
                        VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                     kind,count["sucursal"],count["deposito"],cause,f"{kind} por Ajustes",g.user["id"],count["id"])["id"]
        for line, quantity in details:
            sql("""INSERT INTO documentos_stock_detalle(documento,articulo,unidad,cantidad,creado_por,costo_sin_iva_pyg)
                   VALUES(%s,%s,%s,%s,%s,%s)""", doc_id,line["articulo"],line["unidad"],quantity,
                g.user["id"],costs.get(line["articulo"]))
        generated.append(kind)
    sql("UPDATE conteos SET version=version+1,editado_en=now(),editado_por=%s WHERE id=%s",g.user["usuario"],count["id"])
    return generated


def count_refresh_sections(adjustments):
    return ["conteos", *("entradas_stock" if kind == "Entrada" else "salidas_stock" for kind in adjustments)]


def change_count_status(count, lines, action, adjustments=(), direct=True):
    if not lines:
        raise ValueError("Agregá al menos un artículo al conteo.")
    approved = action == "aprobar"
    for line in lines if approved or direct else ():
        if line["fisico"] is None:
            raise ValueError("Completá el conteo de todos los artículos. Cero es una cantidad válida.")
        delta = line["fisico"] - line["referencia"]
        if not delta and not approved:
            continue
        stock = stock_row(count["deposito"], line["articulo"])
        expected_revision = line["revision"] + (0 if approved else 1)
        if stock["revision"] != expected_revision:
            raise ValueError(f"El artículo {line['codigo']} tiene movimientos posteriores a "
                             + ("la carga del conteo. Actualizá la referencia y volvé a contarlo."
                                if approved else "la aprobación. No se puede revertir este conteo."))
        concept = {"aprobar": "Ajuste por conteo", "desaprobar": "Reversión por desaprobación de conteo",
                   "anular": "Reversión por anulación de conteo"}[action]
        if direct and not adjustments:
            change_stock(count["deposito"], line["articulo"], delta if approved else -delta, concept, count=line["id"])
        if action == "desaprobar":
            sql("UPDATE conteo_articulos SET revision=%s WHERE id=%s", stock["revision"] + 1, line["id"])
    actor = g.user["id"]
    if direct and adjustments:
        sql("SELECT set_config('pos.usuario_stock',%s,true)", str(actor))
        for doc in adjustments:
            if approved:
                validate_count_cause(doc["tipo"], doc["causa"])
                if doc["tipo"] == "Salida":
                    costs = rows("""SELECT a.codigo,a.nombre,l.costo_sin_iva_pyg
                                    FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo
                                    WHERE l.documento=%s ORDER BY l.articulo""", doc["id"])
                    validate_dispatch_costs(count["sucursal"], costs)
            if g.get("stock_accounting"):
                movement = one("SELECT * FROM documentos_stock WHERE id=%s FOR UPDATE",doc["id"])
                post_stock_adjustment(movement,action)
            sql("UPDATE documentos_stock SET aprobado=%s,anulado=%s WHERE id=%s",
                action != "desaprobar", action == "anular", doc["id"])
    if approved:
        sql("""UPDATE conteos SET aplicado=now(),aplicado_por=%s,
               ultima_aprobacion_en=now(),ultima_aprobacion_por=%s,aplica_stock_directo=%s WHERE id=%s""", actor, actor, direct, count["id"])
    else:
        date_field, user_field = ("desaprobado_en", "desaprobado_por") if action == "desaprobar" else ("anulado_en", "anulado_por")
        sql(f"""UPDATE conteos SET ultima_aprobacion_en=coalesce(ultima_aprobacion_en,aplicado),
                ultima_aprobacion_por=coalesce(ultima_aprobacion_por,aplicado_por),
                aplicado=NULL,aplicado_por=NULL,aplica_stock_directo=NULL,{date_field}=now(),{user_field}=%s WHERE id=%s""", actor, count["id"])
    sql("UPDATE conteos SET version=version+1,editado_en=now(),editado_por=%s WHERE id=%s",
        g.user["usuario"], count["id"])


@app.get("/inventario/conteos/<int:item>/pdf")
@app.get("/inventario/conteos/<int:item>/resultado", defaults={"result": True})
def count_pdf(item, result=False):
    from exports import export_stock_count

    administrator()
    count = one("""SELECT c.id,c.fecha::date fecha,c.filtros_articulos,c.aplicado,c.anulado_en,c.aplica_stock_directo,d.nombre deposito_nombre,
                          e.nombre empresa,e.logo_imagen
                   FROM conteos c JOIN depositos d ON d.id=c.deposito
                   JOIN sucursales s ON s.id=d.sucursal JOIN empresas e ON e.id=s.empresa
                   WHERE c.id=%s FOR SHARE OF c""", item)
    if not count:
        abort(404)
    if result and (not count["aplicado"] or count["anulado_en"]):
        abort(403)
    articles = rows("""SELECT a.codigo,a.barras,a.nombre,l.unidad,l.referencia,l.fisico
                       FROM conteo_articulos l JOIN articulos a ON a.id=l.articulo
                       WHERE l.conteo=%s ORDER BY l.articulo""", item)
    saved = count["filtros_articulos"]
    filters = [
        ("Grupo de artículo", "grupo"), ("Área", "area"), ("Rubro", "rubro"), ("Subrubro", "subrubro")
    ]
    labels = [(label, saved.get(key, {}).get("nombre", "Todos")) for label, key in filters] if saved else []
    labels.append(("Tipo de conteo", COUNT_MODES.get(saved.get("tipo_conteo"), "Sin registrar")
                   if saved else "Sin filtros registrados"))
    if not result:
        return export_stock_count(count, articles, labels)

    direct = count["aplica_stock_directo"] is not False
    has_difference = any(line["fisico"] is not None and line["fisico"] != line["referencia"] for line in articles)
    count["resultado_stock"] = ("Sí" if has_difference else "Sin diferencias") if direct else "No"
    for line in articles:
        unit = line["unidad"]
        physical = line["fisico"]
        difference = physical - line["referencia"] if physical is not None else None
        line.update(existencia=format_quantity(line["referencia"], unit),
                    conteo=format_quantity(physical, unit), ajuste=format_quantity(difference, unit))
    adjustments = {}
    if not direct:
        places = precision_for("monedas", "PYG", 0)
        lines = rows("""SELECT d.id,coalesce(d.numero_tipo,d.id) numero,d.tipo,d.aprobado,d.anulado,a.codigo,a.nombre,l.unidad,l.cantidad,l.costo_sin_iva_pyg
                        FROM documentos_stock d JOIN documentos_stock_detalle l ON l.documento=d.id
                        JOIN articulos a ON a.id=l.articulo WHERE d.conteo_origen=%s ORDER BY d.id,a.codigo,a.id""", item)
        for line in lines:
            section = adjustments.setdefault(line["id"], {"tipo":line["tipo"], "numero":line["numero"], "estado":
                "Anulado" if line["anulado"] else "Aprobado" if line["aprobado"] else "Pendiente de aprobación", "filas":[]})
            line.update(cantidad=format_quantity(line["cantidad"], line["unidad"]),
                        costo=format_decimal(line["costo_sin_iva_pyg"], places))
            section["filas"].append(line)
    return export_stock_count(count, articles, labels, adjustments=adjustments)


@app.route("/inventario/conteos/<int:item>",methods=["GET","POST"])
def count_edit(item):
    administrator()
    count = required(one("""SELECT c.*,d.nombre,d.sucursal,u.usuario operador,ap.usuario usuario_aprobacion,
                                ds.usuario usuario_desaprobacion,an.usuario usuario_anulacion
                         FROM conteos c JOIN depositos d ON d.id=c.deposito JOIN usuarios u ON u.id=c.usuario
                         LEFT JOIN usuarios ap ON ap.id=coalesce(c.ultima_aprobacion_por,c.aplicado_por)
                         LEFT JOIN usuarios ds ON ds.id=c.desaprobado_por
                         LEFT JOIN usuarios an ON an.id=c.anulado_por WHERE c.id=%s""" +
                         (" FOR UPDATE OF c" if request.method=="POST" else ""),item),"Conteo inexistente.")
    lines = rows("""SELECT l.*,a.codigo,a.barras,a.nombre,coalesce(s.revision,0)<>l.revision movido,
                    coalesce(s.cantidad,0) actual FROM conteo_articulos l JOIN articulos a ON a.id=l.articulo
                    LEFT JOIN stock s ON s.articulo=l.articulo AND s.deposito=%s WHERE l.conteo=%s ORDER BY l.articulo""",
                 count["deposito"],item)
    adjustments = rows("""SELECT id,coalesce(numero_tipo,id) numero,tipo,causa,aprobado,anulado,aprobado_en FROM documentos_stock
                          WHERE conteo_origen=%s ORDER BY id""", item)
    protected_adjustments = [doc for doc in adjustments if doc["aprobado"] or doc["aprobado_en"] or doc["anulado"]]
    auto_stock = count_adjustment_options().get("conteo_actualiza_stock", True)
    manual_approved = bool(count["aplicado"]) and count["aplica_stock_directo"] is False
    direct_approval = auto_stock
    if request.method == "POST":
        action = field("accion")
        if request.form.get("version", type=int) != count["version"]:
            raise ValueError("El conteo cambió. Volvé a abrirlo antes de continuar.")
        if count["anulado_en"] or action not in ("aprobar", "desaprobar", "anular", "borrar", "guardar", "actualizar", "generar_ajustes", "quitar_ajustes"):
            raise ValueError("El estado del conteo no permite esta acción.")
        if action == "quitar_ajustes":
            if (count["aplicado"] and not manual_approved) or not adjustments or protected_adjustments:
                raise ValueError("Solo se pueden quitar ajustes pendientes que nunca se hayan aprobado.")
            for doc in adjustments:
                delete_pending_stock_document(doc["id"])
            sql("UPDATE conteos SET version=version+1,editado_en=now(),editado_por=%s WHERE id=%s",
                g.user["usuario"], item)
            g.db.commit()
            return redirect(url_for("count_edit", item=item,
                                    refrescar_listado=count_refresh_sections(doc["tipo"] for doc in adjustments)), code=303)
        if action == "generar_ajustes":
            if not manual_approved or adjustments:
                raise ValueError("Generá los ajustes desde un conteo aprobado sin aplicación directa y sin ajustes vinculados.")
            kinds = generate_count_adjustments(count, lines)
            g.db.commit()
            flash("Ajustes generados correctamente.", "adjustments")
            return redirect(url_for("count_edit", item=item,
                                    refrescar_listado=count_refresh_sections(kinds)), code=303)
        if action in ("aprobar", "desaprobar", "anular"):
            if bool(count["aplicado"]) != (action != "aprobar"):
                raise ValueError("El estado del conteo no permite esta acción.")
            if action == "aprobar":
                if adjustments and not direct_approval:
                    raise ValueError("Quitá los ajustes pendientes antes de aprobar el conteo en este modo.")
                change_count_status(count, lines, action, adjustments, direct=direct_approval)
            else:
                if protected_adjustments:
                    documents = ", ".join(f"{doc['tipo']} Nro. {doc['numero']}" for doc in protected_adjustments)
                    raise ValueError(f"No se puede {action} el conteo porque tiene ajustes con aprobación registrada: {documents}.")
                for doc in adjustments:
                    delete_pending_stock_document(doc["id"])
                change_count_status(count, lines, action, direct=not manual_approved)
            g.db.commit()
            if action == "aprobar":
                flash("Conteo aprobado. Los ajustes se aplicaron al stock." if direct_approval else
                      "Conteo aprobado. Generá los ajustes desde Acciones → Generar Transacciones de Ajustes.", "success")
            return redirect(url_for("count_edit", item=item, refrescar_listado=count_refresh_sections(doc["tipo"] for doc in adjustments)), code=303)
        if adjustments:
            raise ValueError("El conteo tiene ajustes vinculados y sus filas están bloqueadas.")
        if count["aplicado"]:
            raise ValueError("Desaprobá el conteo antes de editarlo.")
        if action == "borrar":
            delete_count_lines(item, [line["id"] for line in lines])
            sql("DELETE FROM conteos WHERE id=%s", item)
            g.db.commit()
            return redirect(url_for("listing",section="conteos"))
        if request.form.get("recargar") == "1":
            if action != "guardar":
                raise ValueError("Guardá las filas recargadas antes de aplicar ajustes.")
            if any(line["fisico"] is not None for line in lines) and request.form.get("confirma_recarga") != "1":
                raise ValueError("Confirmá la recarga para reemplazar las cantidades ya registradas.")
            depot, articles = validate_count_reload(request.form)
            if depot != count["deposito"]:
                raise ValueError("La recarga debe usar el depósito del conteo.")
            saved_filters = Jsonb(count_saved_filters(request.form))
            delete_count_lines(item, [line["id"] for line in lines])
            insert_count_lines(item, articles, request.form)
            sql("""UPDATE conteos SET filtros_articulos=%s,observacion=%s,version=version+1,editado_en=now(),editado_por=%s
                   WHERE id=%s""", saved_filters,field("observacion"),g.user["usuario"],item)
            g.db.commit()
            return redirect(url_for("count_edit", item=item, refrescar_listado="conteos"), code=303)
        removed = set(request.form.getlist("quitar_linea", type=int))
        additions = request.form.getlist("articulo", type=int)
        if removed or additions:
            if action != "guardar":
                raise ValueError("Guardá los cambios de las filas antes de aplicar ajustes.")
            if not removed <= {line["id"] for line in lines}:
                raise ValueError("Una fila ya no pertenece a este conteo.")
            lines = [line for line in lines if line["id"] not in removed]
            if not lines and not additions:
                raise ValueError("Agregá al menos un artículo al conteo.")
            if additions:
                depot, articles = validate_count_reload(request.form)
                if depot != count["deposito"] or set(additions) & {line["articulo"] for line in lines}:
                    raise ValueError("Revisá el depósito y los artículos duplicados.")
            if removed:
                delete_count_lines(item, list(removed))
            if additions:
                insert_count_lines(item, articles, request.form)
        for l in lines:
            entered = field(f"fisico_{l['id']}")
            physical = money(entered,precision_for("unidades_medida", l["unidad"], 3)) if entered is not None else None
            if action == "actualizar":
                s = stock_row(count["deposito"],l["articulo"])
                if s["revision"] != l["revision"]:
                    sql("UPDATE conteo_articulos SET referencia=%s,revision=%s,fisico=NULL WHERE id=%s",
                        s["cantidad"],s["revision"],l["id"])
                    continue
            sql("UPDATE conteo_articulos SET fisico=%s WHERE id=%s",physical,l["id"])
        sql("UPDATE conteos SET observacion=%s,version=version+1,editado_en=now(),editado_por=%s WHERE id=%s",field("observacion"),g.user["usuario"],item)
        g.db.commit()
        return redirect(url_for("count_edit", item=item, refrescar_listado="conteos"), code=303)
    editing = not (count["aplicado"] or count["anulado_en"] or adjustments) and request.args.get("editar") == "1"
    filter_options = count_filter_options() if editing else {"count_modes": COUNT_MODES}
    return render_template("count.html", c=count, lines=lines, editing=editing, adjustments=adjustments, protected_adjustments=protected_adjustments, manual_approved=manual_approved,
                           direct_approval=direct_approval, **filter_options)


def receipt_order_costs(order_id, articles, places):
    result = rows("""SELECT l.articulo,round(costo_en_pyg(
                           sum(l.costo*l.cantidad)/sum(l.cantidad)/(1+a.iva/100),
                           m.codigo,base.codigo,t.tasa_compra,m.para_convertir),%s) costo
                    FROM orden_compra_articulos l JOIN articulos a ON a.id=l.articulo AND a.unidad=l.unidad
                    JOIN ordenes_compra o ON o.id=l.orden JOIN monedas m ON m.id=o.moneda
                    JOIN depositos d ON d.id=o.deposito JOIN sucursales s ON s.id=d.sucursal
                    LEFT JOIN tasas_cambio t ON t.empresa=s.empresa AND t.moneda=o.moneda AND t.fecha=o.fecha AND t.activo
                    LEFT JOIN monedas base ON base.id=t.moneda_local
                    WHERE l.orden=%s AND l.articulo=ANY(%s)
                    GROUP BY l.articulo,a.iva,m.codigo,base.codigo,t.tasa_compra,m.para_convertir""", places, order_id, articles)
    costs = {line["articulo"]: line["costo"] for line in result}
    if any(costs.get(article) is None for article in articles):
        raise ValueError("Falta un costo o una tasa de compra a PYG para la fecha de la orden.")
    return costs


@app.cli.command("actualizar-borrado-pendientes")
def update_pending_deletion():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_borrado_pendientes.sql").read_text(encoding="utf-8"))
    click.echo("Borrado de documentos pendientes y desaprobados habilitado.")


@app.cli.command("actualizar-entrada-factura-compra")
def update_purchase_invoice_receipt():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_entrada_factura_compra.sql").read_text(encoding="utf-8"))
    click.echo("Entradas desde facturas y devoluciones desde notas de crédito de compra habilitadas.")


def purchase_receipt_lines(invoice_id, places, order_id=None):
    invoice_lines = rows("""SELECT l.articulo,a.codigo,a.nombre,l.unidad,sum(l.cantidad) cantidad,
                          round(costo_en_pyg(sum(l.precio*l.cantidad/(1+l.iva/100))/sum(l.cantidad),
                                m.codigo,base.codigo,d.tasa_aplicada,d.conversion),%s) costo_sin_iva_pyg
                   FROM documento_articulos l JOIN documentos d ON d.id=l.documento
                   JOIN articulos a ON a.id=l.articulo AND a.unidad=l.unidad
                   JOIN monedas m ON m.id=d.moneda LEFT JOIN monedas base ON base.id=d.moneda_local
                   WHERE l.documento=%s AND a.activo AND a.controla_stock
                   GROUP BY l.articulo,a.codigo,a.nombre,l.unidad,m.codigo,base.codigo,d.tasa_aplicada,d.conversion
                   ORDER BY a.codigo,l.articulo""", places, invoice_id)
    if order_id is None:
        return invoice_lines
    pending = {(line["articulo"], line["unidad"]): line["pendiente"] for line in rows("""
        SELECT articulo,unidad,pendiente FROM orden_compra_recepcion
        WHERE orden=%s AND pendiente>0""", order_id)}
    return [dict(line, cantidad=min(line["cantidad"], pending[key]))
            for line in invoice_lines if (key := (line["articulo"], line["unidad"])) in pending]



@app.cli.command("actualizar-costo-factura-venta")
def update_sale_invoice_unit_cost():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_costo_factura_venta.sql").read_text(encoding="utf-8"))
    click.echo("Costo unitario en facturas de venta habilitado.")


@app.cli.command("actualizar-salida-ventas")
def update_sales_dispatch():
    with connection() as db:
        for migration in ("migracion_tipos_entrada_stock.sql", "migracion_salida_ventas.sql",
                          "migracion_costos_salidas.sql"):
            db.execute(Path(__file__).with_name(migration).read_text(encoding="utf-8"))
    click.echo("Salida de Stock desde Ventas habilitada.")


@app.cli.command("actualizar-causa-salida-venta")
def update_sale_outbound_cause():
    """Causa Salida por Venta en Opciones → Stock (POS con faltantes)."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_causa_salida_venta.sql").read_text(encoding="utf-8"))
    click.echo("Causa Salida por Venta instalada en Opciones → Stock.")


def sales_dispatch_balance(order_id=None, invoice_id=None):
    """Return unshipped quantities for one source, using posted movements.

    For facturas, las salidas vigentes (aprobadas o pendientes) reservan cantidad
    para no duplicar las salidas automáticas del POS sin stock.
    """
    if invoice_id is not None:
        source_table, source_key, dispatch_key = "documento_articulos", "documento", "factura_venta"
        invoice_movements = ""
        shipped_filter = "d.tipo='Salida' AND NOT d.anulado"
        params = (invoice_id, invoice_id)
    else:
        source_table, source_key, dispatch_key = "orden_venta_articulos", "orden", "orden_venta"
        invoice_movements = """
            UNION ALL
            SELECT l.articulo,l.unidad,l.cantidad FROM documento_articulos l
            JOIN documentos f ON f.id=l.documento
            WHERE f.orden_venta=%s AND f.tipo='Venta' AND f.aprobado AND NOT f.anulado AND l.repone
        """
        shipped_filter = "d.tipo='Salida' AND d.aprobado AND NOT d.anulado"
        params = (order_id, order_id, order_id)
    return {(l["articulo"], l["unidad"]): l["cantidad"] for l in rows(f"""
        WITH requested AS (
            SELECT articulo,unidad,sum(cantidad) cantidad FROM {source_table}
            WHERE {source_key}=%s GROUP BY articulo,unidad
        ), shipped AS (
            SELECT l.articulo,l.unidad,l.cantidad FROM documentos_stock_detalle l
            JOIN documentos_stock d ON d.id=l.documento
            WHERE d.{dispatch_key}=%s AND {shipped_filter}
            {invoice_movements}
        ), shipped_totals AS (
            SELECT articulo,unidad,sum(cantidad) cantidad FROM shipped GROUP BY articulo,unidad
        )
        SELECT r.articulo,r.unidad,r.cantidad-coalesce(s.cantidad,0) cantidad
        FROM requested r LEFT JOIN shipped_totals s USING (articulo,unidad)
        WHERE r.cantidad>coalesce(s.cantidad,0)
    """, *params)}


def split_pos_stock_quantities(depot_id, prepared):
    """Parte líneas POS con control de stock en disponibles vs faltantes."""
    quantities = {}
    for line in prepared:
        article_id, quantity = line[0], line[4]
        article = one("SELECT id,codigo,nombre,unidad,controla_stock FROM articulos WHERE id=%s", article_id)
        if not article or not article["controla_stock"]:
            continue
        key = article_id
        if key not in quantities:
            quantities[key] = dict(articulo=article_id, codigo=article["codigo"], nombre=article["nombre"],
                                   unidad=article["unidad"], cantidad=Decimal(0))
        quantities[key]["cantidad"] += quantity
    if not quantities:
        return {}, {}
    available, shortage = {}, {}
    for article_id, line in quantities.items():
        stock = one("SELECT cantidad FROM stock WHERE deposito=%s AND articulo=%s FOR UPDATE",
                    depot_id, article_id)
        on_hand = stock["cantidad"] if stock else Decimal(0)
        confirmed = min(line["cantidad"], on_hand) if on_hand > 0 else Decimal(0)
        missing = line["cantidad"] - confirmed
        if confirmed:
            available[article_id] = dict(line, cantidad=confirmed)
        if missing:
            shortage[article_id] = dict(line, cantidad=missing)
    return available, shortage


def create_sale_stock_outbound(invoice_id, branch_id, depot_id, issue_date, cause, lines, approve):
    """Crea una Salida por Ventas vinculada a la factura; opcionalmente la aprueba."""
    if not lines:
        return None
    places = precision_for("monedas", "PYG", 0)
    costs = {row["articulo"]: row for row in dispatch_article_costs(branch_id, list(lines), places)}
    detail_rows = []
    for article_id, line in lines.items():
        cost_row = costs.get(article_id) or dict(line, costo_sin_iva_pyg=None)
        detail_rows.append(dict(line, costo_sin_iva_pyg=cost_row.get("costo_sin_iva_pyg")))
    if approve:
        validate_dispatch_costs(branch_id, detail_rows)
    actor = g.user["id"]
    item = one("""INSERT INTO documentos_stock(tipo,fecha,sucursal,deposito,causa,tipo_transaccion,creado_por,factura_venta)
                  VALUES('Salida',%s,%s,%s,%s,'Salida por Ventas',%s,%s) RETURNING id""",
               issue_date, branch_id, depot_id, cause, actor, invoice_id)["id"]
    for line in detail_rows:
        sql("""INSERT INTO documentos_stock_detalle(documento,articulo,unidad,cantidad,creado_por,costo_sin_iva_pyg)
               VALUES(%s,%s,%s,%s,%s,%s)""",
            item, line["articulo"], line["unidad"], line["cantidad"], actor, line["costo_sin_iva_pyg"])
    if approve:
        doc = one("SELECT * FROM documentos_stock WHERE id=%s", item)
        post_stock_adjustment(doc, "aprobar")
        sql("""UPDATE documentos_stock SET aprobado=true,aprobado_en=now(),aprobado_por=%s,editado_por=%s
               WHERE id=%s""", actor, actor, item)
    return item


def create_pos_shortage_stock_outbounds(invoice_id, branch_id, depot_id, issue_date, available, shortage):
    cause = required_sale_outbound_cause()
    create_sale_stock_outbound(invoice_id, branch_id, depot_id, issue_date, cause, available, approve=True)
    create_sale_stock_outbound(invoice_id, branch_id, depot_id, issue_date, cause, shortage, approve=False)


def allows_zero_dispatch_cost(company, lock=False):
    if not g.article_options:
        return False
    option = one("SELECT stock_permite_salida_costo_cero FROM opciones WHERE empresa_id=%s"
                 + (" FOR SHARE" if lock else ""), company)
    return bool(option and option["stock_permite_salida_costo_cero"])


def dispatch_article_costs(branch, articles, places):
    costs = rows("""
        SELECT a.id articulo,a.codigo,a.nombre,a.unidad,c.costo_actual costo_sin_iva_pyg
        FROM articulos a JOIN sucursales s ON s.id=%s
        LEFT JOIN costos_articulos c ON (c.empresa,c.articulo,c.unidad)=(s.empresa,a.id,a.unidad)
        WHERE a.id=ANY(%s) AND a.activo AND a.controla_stock ORDER BY a.codigo,a.id
    """, branch, articles)
    return [dict(line, costo_sin_iva_pyg=rounded(line["costo_sin_iva_pyg"], places)
                 if line["costo_sin_iva_pyg"] is not None else None) for line in costs]


def supplier_return_lines(note_id, branch, note=None):
    if g.get("supplier_return_requests") and note and note.get("solicitud_nc_proveedor"):
        journal = one("""SELECT tasa_origen FROM asientos_contables
            WHERE transaccion_origen='NCC' AND numero_origen=%s AND estado IN ('aprobado','registrado')""",note_id)
        if not journal:
            return {}
        lines = rows("""SELECT l.articulo,l.unidad,sum(l.cantidad) cantidad,
            sum(l.costo_total_devolucion)/sum(l.cantidad) costo,a.codigo,a.nombre
            FROM documento_articulos l JOIN articulos a ON a.id=l.articulo
            WHERE l.documento=%s AND l.cuenta_puente_devolucion IS NOT NULL
            GROUP BY l.articulo,l.unidad,a.codigo,a.nombre""",note_id)
        if len({line["articulo"] for line in lines}) != len(lines):
            raise ValueError("La devolución requiere una sola unidad por artículo.")
        return {line["articulo"]:dict(line,costo_sin_iva_pyg=rounded(
            line["costo"]*journal["tasa_origen"],precision_for("monedas","PYG",0))) for line in lines}

    quantities = {(line["articulo"], line["unidad"]): line["cantidad"] for line in rows("""
        SELECT articulo,unidad,sum(cantidad) cantidad FROM documento_articulos
        WHERE documento=%s GROUP BY articulo,unidad
    """, note_id)}
    costs = dispatch_article_costs(branch, sorted({article for article, unit in quantities}),
                                   precision_for("monedas", "PYG", 0))
    return {line["articulo"]: dict(line, cantidad=quantities[line["articulo"], line["unidad"]])
            for line in costs if (line["articulo"], line["unidad"]) in quantities}


def validate_supplier_return(lines, allowed):
    if not lines or any(article not in allowed or quantity > allowed[article]["cantidad"]
                        for article, quantity in lines.items()):
        raise ValueError("La devolución contiene artículos ajenos a la nota o excede las cantidades acreditadas.")


def validate_dispatch_costs(branch, lines):
    company = one("SELECT empresa FROM sucursales WHERE id=%s", branch)["empresa"]
    allow_zero = allows_zero_dispatch_cost(company, lock=True)
    for line in lines:
        cost = line["costo_sin_iva_pyg"]
        article = f"{line['codigo']} · {line['nombre']}"
        if cost is None:
            raise ValueError(f"El artículo {article} no tiene costo actual registrado.")
        if cost < 0:
            raise ValueError(f"El artículo {article} tiene un costo actual negativo.")
        if cost == 0 and not allow_zero:
            raise ValueError(f"El artículo {article} tiene costo cero en PYG. Revisá su costo o habilitá las salidas con costo cero en Opciones Generales → Stock.")


def sales_dispatch_lines(branch, order_id=None, invoice_id=None):
    balance = sales_dispatch_balance(order_id, invoice_id)
    if invoice_id is not None and order_id is not None:
        order_balance = sales_dispatch_balance(order_id)
        balance = {key: min(quantity, order_balance[key])
                   for key, quantity in balance.items() if key in order_balance}
    if not balance:
        return {}
    articles = dispatch_article_costs(branch, sorted({key[0] for key in balance}),
                                      precision_for("monedas", "PYG", 0))
    return {line["articulo"]: dict(line, cantidad=balance[key])
            for line in articles if (key := (line["articulo"], line["unidad"])) in balance}


def validate_sales_dispatch(lines, available):
    if not lines or any(article not in available or not 0 < qty <= available[article]["cantidad"]
                        for article, qty in lines.items()):
        raise ValueError("La Salida de Stock supera las cantidades pendientes o incluye artículos sin saldo pendiente.")


def delete_pending_stock_document(item):
    sql("""UPDATE movimientos_stock SET documento_stock=NULL,
           concepto=concepto || ' · Documento de stock borrado #' || %s::text WHERE documento_stock=%s""", item, item)
    sql("DELETE FROM documentos_stock_detalle WHERE documento=%s", item)
    sql("DELETE FROM documentos_stock WHERE id=%s", item)


@app.route("/inventario/documentos/<section>/nuevo", defaults={"item": None}, methods=["GET", "POST"])
@app.route("/inventario/documentos/<section>/<int:item>", methods=["GET", "POST"])
def stock_document(section, item):
    if section not in STOCK_TYPES:
        abort(404)
    if not can_list(section):
        abort(403)
    kind, title = STOCK_TYPES[section]
    cause_filter = STOCK_CAUSE_FLAGS[kind]
    cause_error = "Seleccioná una causa activa habilitada para este tipo de movimiento."
    if kind == "Traslado":
        cause_filter += " AND NOT permite_entrada AND NOT permite_salida"
        cause_error = "Seleccioná una causa activa habilitada exclusivamente para traslados."
    cost_places = precision_for("monedas", "PYG", 0) if kind in ("Entrada", "Salida") else 0
    doc = {}
    linked_count = None
    if item is not None and request.method == "POST":
        origin = one("SELECT conteo_origen FROM documentos_stock WHERE id=%s AND tipo=%s", item, kind)
        if origin and origin["conteo_origen"]:
            linked_count = one("SELECT * FROM conteos WHERE id=%s FOR UPDATE", origin["conteo_origen"])
    if item is not None:
        lock = " FOR UPDATE" if request.method == "POST" else ""
        doc = one("SELECT * FROM documentos_stock WHERE id=%s AND tipo=%s" + lock, item, kind)
        if doc is None:
            abort(404)
    copy_id = request.args.get("copiar", type=int) if item is None and request.method == "GET" else None
    if copy_id:
        original = one("SELECT * FROM documentos_stock WHERE id=%s AND tipo=%s", copy_id, kind)
        if not original:
            abort(404)
        doc = {key: original.get(key) for key in ("sucursal", "deposito", "sucursal_destino", "deposito_destino", "causa")}
    count_origin = doc.get("conteo_origen")
    if count_origin and request.method == "GET":
        linked_count = one("SELECT * FROM conteos WHERE id=%s", count_origin)
    independent = bool(linked_count and linked_count["aplicado"] and not linked_count["anulado_en"]
                       and linked_count["aplica_stock_directo"] is False)
    if count_origin and request.method == "POST" and (not independent or field("accion") not in ("aprobar", "desaprobar")):
        raise ValueError("Gestioná la edición, el borrado y la anulación desde el conteo de origen.")
    invoice_id = doc.get("factura_compra") if item is not None else request.args.get("desde_factura_compra", type=int)
    invoice = None
    return_note = None
    allowed_return = {}
    if invoice_id is not None:
        if kind not in ("Entrada", "Salida"):
            abort(400)
        lock = " FOR UPDATE OF f" if request.method == "POST" else ""
        invoice = required(one("""SELECT f.*,d.nombre deposito_nombre,s.nombre sucursal_nombre
                                 FROM documentos f JOIN depositos d ON d.id=f.deposito
                                 JOIN sucursales s ON s.id=f.sucursal
                                 WHERE f.id=%s AND f.tipo='Compra' AND f.tipo_compra=%s""" + lock,
                               invoice_id, "Factura" if kind == "Entrada" else "Nota de crédito"),
                           "Documento de compra de origen inexistente.")
        if kind == "Salida":
            return_note, invoice = invoice, None
            if g.get("supplier_credits") and (item is None or (
                    request.method == "POST" and field("accion") in ("guardar","aprobar"))) and not (
                    g.get("supplier_return_requests") and return_note.get("solicitud_nc_proveedor")):
                raise ValueError("Vinculá una solicitud a la nota de crédito antes de generar la devolución.")
            allowed_return = supplier_return_lines(invoice_id, return_note["sucursal"],return_note)
        purchase_origin = return_note or invoice
        if item is None or (request.method == "POST" and field("accion") in ("guardar", "aprobar")):
            if not purchase_origin["aprobado"] or purchase_origin["anulado"] or purchase_origin["actualiza_stock"]:
                raise ValueError("El documento de compra de origen debe estar aprobado, vigente y sin Actualiza stock.")
        if item is None and one("SELECT 1 FROM documentos_stock WHERE factura_compra=%s AND NOT anulado", invoice_id):
            raise ValueError("El documento de compra ya tiene un movimiento de stock vinculado.")
    order_id = doc.get("orden_compra") if item is not None else invoice["orden_compra"] if invoice else request.args.get("desde_orden", type=int)
    order = None
    if order_id is not None:
        if kind != "Entrada":
            abort(400)
        lock = " FOR UPDATE OF o" if request.method == "POST" else ""
        order = required(one("""SELECT o.id,o.deposito,o.aprobado,o.anulado,d.sucursal,
                                       d.nombre deposito_nombre,s.nombre sucursal_nombre
                                FROM ordenes_compra o JOIN depositos d ON d.id=o.deposito
                                JOIN sucursales s ON s.id=d.sucursal
                                WHERE o.id=%s""" + lock, order_id), "Orden de compra inexistente.")
        if item is None and (not order["aprobado"] or order["anulado"]):
            raise ValueError("Seleccioná una orden aprobada y vigente.")
    sale_invoice_id = doc.get("factura_venta") if item is not None else request.args.get("desde_factura_venta", type=int)
    sale_order_id = doc.get("orden_venta") if item is not None else request.args.get("desde_orden_venta", type=int)
    sales_source = None
    pending_sales = {}
    checking_sales = item is None or (request.method == "POST" and field("accion") in ("guardar", "aprobar"))
    if sale_invoice_id is not None or sale_order_id is not None:
        if kind != "Salida" or return_note or (item is None and sale_invoice_id is not None and sale_order_id is not None):
            abort(400)
        lock = " FOR UPDATE OF f" if request.method == "POST" else ""
        if sale_invoice_id is not None:
            sales_source = required(one("""
                SELECT f.*,s.nombre sucursal_nombre,d.nombre deposito_nombre FROM documentos f
                JOIN depositos d ON d.id=f.deposito JOIN sucursales s ON s.id=f.sucursal
                WHERE f.id=%s AND f.tipo='Venta'
            """ + lock, sale_invoice_id), "Factura de Venta inexistente.")
            sale_order_id = sales_source["orden_venta"]
            if checking_sales and (not sales_source["aprobado"] or sales_source["anulado"] or sales_source["actualiza_stock"]):
                raise ValueError("La Factura de Venta debe estar aprobada, vigente y sin Actualiza stock.")
        if sale_order_id is not None:
            lock = " FOR UPDATE OF o" if request.method == "POST" else ""
            sales_order = required(one("""
                SELECT o.*,d.sucursal,d.nombre deposito_nombre,s.nombre sucursal_nombre
                FROM ordenes_venta o JOIN depositos d ON d.id=o.deposito
                JOIN sucursales s ON s.id=d.sucursal WHERE o.id=%s
            """ + lock, sale_order_id), "Orden de Venta inexistente.")
            if checking_sales and (not sales_order["aprobado"] or sales_order["anulado"]):
                raise ValueError("La Orden de Venta debe estar aprobada y vigente.")
            sales_source = sales_source or sales_order
        if checking_sales:
            pending_sales = sales_dispatch_lines(sales_source["sucursal"], sale_order_id, sale_invoice_id)

    transaction_types = STOCK_TRANSACTION_TYPES.get(kind, ())
    transaction_type = doc.get("tipo_transaccion")
    if transaction_types and not transaction_type:
        transaction_type = "Entrada por Compras" if order or invoice else transaction_types[0]
    if sales_source:
        transaction_type = "Salida por Ventas"
    if return_note:
        transaction_type = "Devolución a Proveedores"
    source = invoice or order or sales_source or return_note
    billed = {line["articulo"]: line for line in purchase_receipt_lines(invoice_id, cost_places, order_id)} if invoice else {}
    editable = not (doc.get("aprobado") or doc.get("anulado") or count_origin)
    if request.method == "POST":
        actor = g.user["id"]
        action = field("accion")
        sql("SELECT set_config('pos.usuario_stock',%s,true)", str(actor))
        if action == "borrar":
            if not doc or not editable or request.form.get("version", type=int) != doc["version"]:
                raise ValueError("Solo se puede borrar el registro pendiente que está en pantalla.")
            if g.get("purchase_accounting") and kind == "Entrada" and doc["factura_compra"]:
                delete_pending_purchase_journal("ES", item)
            if g.get("stock_accounting") and kind in ("Entrada","Salida"):
                delete_pending_purchase_journal(STOCK_RECORD_CODES[kind],item)
            delete_pending_stock_document(item)
            g.db.commit()
            return redirect(url_for("listing",section=section))
        if action == "guardar":
            if not editable:
                raise ValueError("El documento aprobado o anulado no se puede editar.")
            if doc and request.form.get("version", type=int) != doc["version"]:
                raise ValueError("El documento cambió. Volvé a abrirlo antes de guardar.")
            if transaction_types and not source:
                transaction_type = field("tipo_transaccion") or transaction_type
                if transaction_type not in transaction_types:
                    raise ValueError("Seleccioná un tipo de transacción válido.")
            issue = date.fromisoformat(required(field("fecha"), "Ingresá la fecha."))
            branch = source["sucursal"] if source else required(field("sucursal"), "Seleccioná la sucursal.")
            depot = source["deposito"] if source else required(field("deposito"), "Seleccioná el depósito.")
            target_branch = field("sucursal_destino") if kind == "Traslado" else None
            target_depot = field("deposito_destino") if kind == "Traslado" else None
            if kind == "Traslado" and not (target_branch and target_depot):
                raise ValueError("Seleccioná la sucursal y el depósito de destino.")
            cause = required(field("causa"), "Seleccioná la causa.")
            required(one(f"""SELECT id FROM causas_stock
                             WHERE id=%s AND activo AND {cause_filter} FOR SHARE""", cause),
                     cause_error)
            for warehouse, office in ((depot, branch), (target_depot, target_branch)):
                if warehouse is not None:
                    required(one("""SELECT d.id FROM depositos d JOIN sucursales s ON s.id=d.sucursal
                                     WHERE d.id=%s AND d.sucursal=%s AND d.activo AND s.activo""",
                                 warehouse, office), "Seleccioná un depósito activo de la sucursal indicada.")
            if target_depot == depot:
                raise ValueError("El depósito de destino debe ser distinto al de origen.")
            lines = {}
            costs = {}
            entry_lines = line_sets("articulo", "cantidad", "costo_sin_iva_pyg") if kind == "Entrada" else (
                (article, qty, None) for article, qty in line_sets("articulo", "cantidad"))
            for article, quantity, cost in entry_lines:
                if not article and not quantity:
                    continue
                article_id = int(required(article, "Seleccioná el artículo de cada línea."))
                article_unit = required(one("SELECT unidad FROM articulos WHERE id=%s",article_id), "Artículo inexistente.")
                quantity = money(quantity, precision_for("unidades_medida", article_unit["unidad"], 3))
                if not quantity or article_id in lines:
                    raise ValueError("Ingresá cantidades positivas y una sola línea por artículo.")
                lines[article_id] = quantity
                if kind == "Entrada" and not source:
                    costs[article_id] = money(cost, cost_places)
            if not lines:
                raise ValueError("Agregá al menos un artículo.")
            active_articles = rows("SELECT id FROM articulos WHERE id=ANY(%s) AND activo AND controla_stock", list(lines))
            if len(active_articles) != len(lines):
                raise ValueError("Seleccioná artículos activos con control de stock.")
            if order and not invoice:
                allowed = {r["articulo"]: r["pendiente"] for r in rows(
                    """SELECT r.articulo,r.pendiente FROM orden_compra_recepcion r
                       JOIN articulos a ON (a.id,a.unidad)=(r.articulo,r.unidad)
                       WHERE r.orden=%s""", order_id)}
                if any(qty > allowed.get(article, 0) for article, qty in lines.items()):
                    raise ValueError("La entrada supera el pendiente de recibir o contiene artículos ajenos a la orden.")
                costs = receipt_order_costs(order_id, list(lines), cost_places)
            if invoice:
                if any(article not in billed or qty > billed[article]["cantidad"] for article, qty in lines.items()):
                    raise ValueError("La entrada supera la cantidad pendiente de recibir o incluye artículos no pendientes de la factura.")
                costs = {article: billed[article]["costo_sin_iva_pyg"] for article in lines}
                if any(cost is None for cost in costs.values()):
                    raise ValueError("La factura no tiene una tasa registrada de conversión a PYG.")
            if sales_source:
                validate_sales_dispatch(lines, pending_sales)
            if return_note:
                validate_supplier_return(lines, allowed_return)
            if kind == "Salida":
                current_costs = ([allowed_return[article] for article in lines] if return_note and return_note.get("solicitud_nc_proveedor")
                                 else [pending_sales[article] for article in lines] if sales_source
                                 else dispatch_article_costs(branch, list(lines), cost_places))
                validate_dispatch_costs(branch, current_costs)
                costs = {line["articulo"]: line["costo_sin_iva_pyg"] for line in current_costs}
            header = (issue, branch, depot, target_branch, target_depot, cause, transaction_type)
            g.stock_write_context = "la cabecera"
            if item is None:
                item = one("""INSERT INTO documentos_stock(tipo,fecha,sucursal,deposito,sucursal_destino,deposito_destino,causa,tipo_transaccion,creado_por,orden_compra,factura_compra,orden_venta,factura_venta)
                              VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""", kind, *header, actor, order_id, invoice_id, sale_order_id, sale_invoice_id)["id"]
            else:
                sql("""UPDATE documentos_stock SET fecha=%s,sucursal=%s,deposito=%s,sucursal_destino=%s,deposito_destino=%s,causa=%s,tipo_transaccion=%s
                       WHERE id=%s""", *header, item)
                g.stock_write_context = "el detalle"
                sql("DELETE FROM documentos_stock_detalle WHERE documento=%s AND NOT (articulo=ANY(%s))", item, list(lines))
            for article, quantity in sorted(lines.items()):
                g.stock_write_context = f"el detalle del artículo interno {article}"
                sql("""INSERT INTO documentos_stock_detalle AS l (documento,articulo,cantidad,creado_por,costo_sin_iva_pyg) VALUES(%s,%s,%s,%s,%s)
                       ON CONFLICT(documento,articulo) DO UPDATE SET cantidad=excluded.cantidad,editado_en=now(),
                       editado_por=excluded.creado_por,costo_sin_iva_pyg=excluded.costo_sin_iva_pyg
                       WHERE (l.cantidad,l.costo_sin_iva_pyg) IS DISTINCT FROM (excluded.cantidad,excluded.costo_sin_iva_pyg)""",
                    item, article, quantity, actor, costs.get(article))
        elif item is not None and action in ("aprobar", "desaprobar", "anular"):
            if request.form.get("version", type=int) != doc["version"]:
                raise ValueError("El documento cambió. Volvé a abrirlo antes de continuar.")
            if doc["anulado"] or doc["aprobado"] != (action != "aprobar"):
                raise ValueError("El estado actual del documento no permite esta acción.")
            if independent:
                if action == "aprobar":
                    validate_count_cause(kind, doc["causa"])
                compared = rows("""SELECT l.id,l.articulo,l.revision,a.codigo
                    FROM conteo_articulos l JOIN documentos_stock_detalle x ON x.articulo=l.articulo
                    JOIN articulos a ON a.id=l.articulo
                    WHERE l.conteo=%s AND x.documento=%s ORDER BY l.articulo""", count_origin, item)
                for line in compared:
                    stock = stock_row(doc["deposito"], line["articulo"])
                    if stock["revision"] != line["revision"] + (1 if action == "desaprobar" else 0):
                        raise ValueError(f"El artículo {line['codigo']} tiene movimientos posteriores. Revisá el conteo de origen.")
                    if action == "desaprobar":
                        sql("UPDATE conteo_articulos SET revision=%s WHERE id=%s", stock["revision"] + 1, line["id"])
            if invoice and action != "aprobar" and g.get("supplier_return_requests") and one("""
                SELECT 1 FROM documentos n JOIN documento_articulos l ON l.documento=n.id
                WHERE n.origen=%s AND n.aprobado AND NOT n.anulado
                  AND l.cuenta_puente_devolucion IS NOT NULL LIMIT 1""",invoice_id):
                raise ValueError("Revertí primero las notas de crédito que dependen de esta recepción.")
            if return_note and action == "aprobar":
                saved_lines = rows("SELECT articulo,unidad,cantidad FROM documentos_stock_detalle WHERE documento=%s", item)
                validate_supplier_return({line["articulo"]: line["cantidad"] for line in saved_lines}, allowed_return)
                if return_note.get("solicitud_nc_proveedor") and {l["articulo"]:l["cantidad"] for l in saved_lines} != {
                        key:line["cantidad"] for key,line in allowed_return.items()}:
                    raise ValueError("La salida debe incluir todas las cantidades físicas autorizadas en la nota.")
                if any(line["unidad"] != allowed_return[line["articulo"]]["unidad"] for line in saved_lines):
                    raise ValueError("Revisá los artículos y las unidades de la devolución.")
            if sales_source and action == "aprobar":
                saved_lines = rows("SELECT articulo,cantidad FROM documentos_stock_detalle WHERE documento=%s", item)
                validate_sales_dispatch({line["articulo"]: line["cantidad"] for line in saved_lines}, pending_sales)
            if kind == "Salida" and action == "aprobar":
                approval_costs = rows("""
                    SELECT l.articulo,a.codigo,a.nombre,round(l.costo_sin_iva_pyg,%s) costo_sin_iva_pyg
                    FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo WHERE l.documento=%s
                    ORDER BY l.articulo
                """, cost_places, item)
                missing = [line["articulo"] for line in approval_costs if line["costo_sin_iva_pyg"] is None]
                if missing:
                    current = {line["articulo"]: line["costo_sin_iva_pyg"]
                               for line in dispatch_article_costs(doc["sucursal"], missing, cost_places)}
                    for line in approval_costs:
                        if line["articulo"] in current:
                            line["costo_sin_iva_pyg"] = current[line["articulo"]]
                validate_dispatch_costs(doc["sucursal"], approval_costs)
                for line in approval_costs:
                    sql("""UPDATE documentos_stock_detalle SET costo_sin_iva_pyg=%s
                           WHERE documento=%s AND articulo=%s AND costo_sin_iva_pyg IS DISTINCT FROM %s""",
                        line["costo_sin_iva_pyg"], item, line["articulo"], line["costo_sin_iva_pyg"])
            if kind == "Entrada" and action == "aprobar":
                sql("""UPDATE documentos_stock_detalle SET costo_sin_iva_pyg=round(costo_sin_iva_pyg,%s)
                       WHERE documento=%s AND costo_sin_iva_pyg<>round(costo_sin_iva_pyg,%s)""",
                    cost_places, item, cost_places)
            if g.get("purchase_accounting") and kind=="Entrada" and doc["factura_compra"]:
                post_linked_purchase_receipt(doc,action)
            if return_note and return_note.get("solicitud_nc_proveedor"):
                post_supplier_return(doc,return_note,action)
            post_stock_adjustment(doc,action)
            sql("UPDATE documentos_stock SET aprobado=%s,anulado=%s WHERE id=%s",
                action != "desaprobar", action == "anular", item)
        else:
            abort(400)
        g.stock_write_context = None
        g.db.commit()
        if action == "aprobar":
            flash("Registro aprobado correctamente.", "success")
        return redirect(url_for("stock_document", section=section, item=item, refrescar_listado=section), code=303)
    editing = item is None or (editable and request.args.get("editar") == "1")
    lines = rows("""SELECT l.articulo,l.cantidad,l.unidad,l.costo_sin_iva_pyg,a.codigo,a.nombre FROM documentos_stock_detalle l
                    JOIN articulos a ON a.id=l.articulo WHERE l.documento=%s ORDER BY a.codigo,a.id""", item) if item else []
    if copy_id:
        lines = rows("""SELECT l.articulo,l.cantidad,l.unidad,l.costo_sin_iva_pyg,a.codigo,a.nombre
                   FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo
                   WHERE l.documento=%s ORDER BY a.codigo,a.id""", copy_id)
    if return_note and item is None:
        lines = list(allowed_return.values())
        if not lines:
            raise ValueError("La nota de crédito no tiene artículos con control de stock para devolver.")
    if sales_source and item is None:
        lines = list(pending_sales.values())
        if not lines:
            origin = "La Factura de Venta" if sale_invoice_id else "La Orden de Venta"
            raise ValueError(f"{origin} no tiene artículos pendientes de entregar.")
    if order and not invoice and item is None:
        if one("""SELECT 1 FROM documentos WHERE orden_compra=%s AND tipo='Compra'
                  AND tipo_compra='Factura' AND aprobado AND NOT anulado AND actualiza_stock LIMIT 1""", order_id):
            raise ValueError("La orden ya tiene facturas aprobadas que actualizan stock.")
        lines = rows("""SELECT r.articulo,r.pendiente cantidad,r.unidad,a.codigo,a.nombre
                        FROM orden_compra_recepcion r JOIN articulos a ON (a.id,a.unidad)=(r.articulo,r.unidad)
                        WHERE r.orden=%s AND r.pendiente>0 AND a.activo AND a.controla_stock
                        ORDER BY a.codigo,a.id""", order_id)
        if not lines:
            raise ValueError("La orden no tiene artículos pendientes de recibir.")
    if invoice and item is None:
        lines = list(billed.values())
        if not lines:
            raise ValueError("La factura no tiene artículos pendientes de recibir en la orden."
                             if order else "La factura no tiene artículos pendientes.")
        if any(line["costo_sin_iva_pyg"] is None for line in lines):
            raise ValueError("La factura no tiene una tasa registrada de conversión a PYG.")
    if order and not invoice and editing and lines:
        suggested = receipt_order_costs(order_id, [line["articulo"] for line in lines], cost_places)
        for line in lines:
            line["costo_sin_iva_pyg"] = suggested[line["articulo"]]
    if kind in ("Entrada", "Salida") and editing:
        for line in lines:
            if line.get("costo_sin_iva_pyg") is not None:
                line["costo_sin_iva_pyg"] = rounded(line["costo_sin_iva_pyg"], cost_places)
    stock_journal = one("SELECT id FROM asientos_contables WHERE transaccion_origen=%s AND numero_origen=%s",
                        STOCK_RECORD_CODES[kind],item) if item and kind in ("Entrada","Salida") and can_list("asientos_contables") else None
    options = {}
    if editing:
        options = dict(
            branches=rows("SELECT id,nombre FROM sucursales WHERE activo ORDER BY nombre,id"),
            depots=rows("SELECT id,nombre,sucursal FROM depositos WHERE activo ORDER BY nombre,id"),
            causes=rows(f"""SELECT id,codigo || ' · ' || descripcion nombre FROM causas_stock
                            WHERE activo AND {cause_filter} ORDER BY codigo,id"""),
        )
    stages = {"creado": "creación", "editado": "actualización", "aprobado": "aprobación",
              "desaprobado": "desaprobación", "anulado": "anulación"}
    actors = [doc[key+"_por"] for key in stages if doc.get(key+"_por")]
    users = {u["id"]: u["usuario"] for u in rows("SELECT id,usuario FROM usuarios WHERE id=ANY(%s)", actors)} if actors else {}
    audit = {"Versión": doc.get("version")}
    for key, label in stages.items():
        audit["Fecha de "+label] = doc.get(key+"_en")
        audit["Usuario de "+label] = users.get(doc.get(key+"_por"))
    code = doc.get("transaccion_origen") or ("OC" if order else STOCK_RECORD_CODES[kind])
    number = doc.get("numero_transaccion_origen") or order_id or 0
    audit.update({"Transacción de origen": code, "Número de origen": number})
    if invoice or return_note:
        code, number = ("NCC" if return_note else "FC"), invoice_id
        audit.update({"Transacción de origen": code, "Número de origen": number})
    origin_link = origin_url(code, number)
    if sales_source:
        code, number = ("FV", sale_invoice_id) if sale_invoice_id else ("OV", sale_order_id)
        audit.update({"Transacción de origen": code, "Número de origen": number})
        origin_link = (url_for("document_view", item=number) if sale_invoice_id
                       else url_for("sale_order", item=number))
    if count_origin:
        audit.update({"Transacción de origen": "CS", "Número de origen": count_origin})
        origin_link = url_for("count_edit", item=count_origin)
    if item and doc:
        if not editing:
            labels = one("""SELECT s.nombre sucursal,p.nombre deposito,c.codigo || ' · ' || c.descripcion causa,
                                  sd.nombre sucursal_destino,pd.nombre deposito_destino
                           FROM documentos_stock d JOIN sucursales s ON s.id=d.sucursal
                           JOIN depositos p ON p.id=d.deposito JOIN causas_stock c ON c.id=d.causa
                           LEFT JOIN sucursales sd ON sd.id=d.sucursal_destino
                           LEFT JOIN depositos pd ON pd.id=d.deposito_destino WHERE d.id=%s""", item)
            doc.update(labels)
    return render_template("stock_document.html",stock_journal=stock_journal, section=section, kind=kind, title=title, d=doc, item=item,
                           editing=editing, editable=editable, audit=audit, lines=lines, opt=options, today=date.today(), source_order=source, cost_places=cost_places,
                           transaction_types=transaction_types, transaction_type=transaction_type, origin_link=origin_link,
                           independent_count_adjustment=independent,
                           dispatch_cost=kind == "Salida")


@app.get("/contabilidad/reportes/estados/<kind>")
def dnit_statement(kind):
    if not can_list("asientos_contables"):
        abort(403)
    specs = {
        "analitico": ("Balance Analítico", None, ()),
        "balance": ("Balance General", "DNIT-BG", ("activo", "pasivo", "patrimonio")),
        "resultados": ("Estado de Resultados", "DNIT-ER", ("ingreso", "costo", "gasto")),
    }
    if kind not in specs:
        abort(404)
    title, code, classes = specs[kind]
    today = date.today()
    try:
        start = date.fromisoformat(request.args.get("desde") or today.replace(month=1, day=1).isoformat())
        end = date.fromisoformat(request.args.get("hasta") or today.isoformat())
        previous_start = start.replace(year=start.year - 1, day=min(start.day, 28) if (start.month, start.day) == (2, 29) else start.day)
        previous_end = end.replace(year=end.year - 1, day=min(end.day, 28) if (end.month, end.day) == (2, 29) else end.day)
    except ValueError:
        abort(400, description="Ingresá fechas válidas.")
    if start > end:
        abort(400, description="Desde debe ser anterior o igual a Hasta.")
    company_id = g.user["empresa"]
    base = request.args.get("base", "principal")
    if base not in ("principal", "secundaria"):
        abort(400)
    currencies = required(journal_currencies(company_id, None), "Configurá las dos monedas contables.")
    currency = currencies[base]
    currency_id = currencies[f"moneda_{base}"]
    places = currencies[f"dec_{base}"]
    include_closing = request.args.get("incluir_cierre") == "1"
    closing_filter = "" if include_closing or not journal_type_available() else "AND d.tipo_asiento <> 'cierre'"
    context = dict(include_closing=include_closing, title=title, start=start, end=end, previous=previous_end, report=None,
                   base=base, currencies=currencies, currency=currency, places=places,
                   analytic=kind == "analitico")
    if request.args.get("generar") != "1":
        return render_template("invoice_report.html", title=title, endpoint="dnit_statement",
            report_route={"kind": kind}, choices={}, journal_report=True, balance_report=True,
            filters=dict(desde=start, hasta=end, base=base, incluir_cierre=include_closing),
            journal_bases=[(key, currencies[key]) for key in ("principal", "secundaria")])
    if kind == "analitico":
        report = rows(f"""SELECT a.id,a.codigo,a.nombre,
            coalesce(sum(p.debe_{base}-p.haber_{base}) FILTER (WHERE d.fecha<%s),0) AS inicial,
            coalesce(sum(p.debe_{base}) FILTER (WHERE d.fecha>=%s),0) AS debe,
            coalesce(sum(p.haber_{base}) FILTER (WHERE d.fecha>=%s),0) AS haber,
            sum(p.debe_{base}-p.haber_{base}) AS final
            FROM asiento_partidas p
            JOIN asientos_contables d ON (d.empresa_id,d.id)=(p.empresa_id,p.asiento)
            JOIN cuentas_contables a ON (a.empresa_id,a.id)=(p.empresa_id,p.cuenta)
            WHERE d.empresa_id=%s AND d.fecha<=%s AND d.moneda_{base}=%s
              AND d.estado IN ('aprobado','registrado') {closing_filter}
            GROUP BY a.id,a.codigo,a.nombre ORDER BY a.codigo""",
            start, start, start, company_id, end, currency_id)
        context["totals"] = {key: sum(row[key] for row in report) for key in ("inicial","debe","haber","final")}
        accounts = rows("""SELECT id,padre,codigo,nombre FROM cuentas_contables
                           WHERE empresa_id=%s ORDER BY codigo,id""", company_id)
        return render_dnit_statement(context, analytical_account_levels(accounts, report), [])
    model = one("""SELECT id FROM modelos_presentacion_contable
        WHERE empresa_id=%s AND codigo=%s AND tipo='fiscal' AND vigente_desde<=%s
          AND (vigente_hasta IS NULL OR vigente_hasta >= %s)
        ORDER BY version_modelo DESC LIMIT 1""", company_id, code, end, end)
    if not model:
        return render_template("dnit_estado.html", error="No hay un modelo fiscal vigente para la fecha de cierre.", **context)

    accounts = rows(f"""SELECT a.codigo,a.nombre,m.rubro,
            COALESCE(SUM(p.debe_{base}-p.haber_{base})
                FILTER (WHERE d.fecha BETWEEN %s AND %s),0) AS actual,
            COALESCE(SUM(p.debe_{base}-p.haber_{base})
                FILTER (WHERE d.fecha BETWEEN %s AND %s),0) AS anterior
        FROM asiento_partidas p
        JOIN asientos_contables d ON (d.empresa_id,d.id)=(p.empresa_id,p.asiento)
        JOIN cuentas_contables a ON (a.empresa_id,a.id)=(p.empresa_id,p.cuenta)
        LEFT JOIN cuentas_rubros_presentacion m
          ON (m.empresa_id,m.cuenta)=(a.empresa_id,a.id) AND m.modelo=%s
        WHERE a.empresa_id=%s AND a.clase=ANY(%s) AND d.fecha<=%s
          AND d.estado IN ('aprobado','registrado') {closing_filter} AND d.moneda_{base}=%s
        GROUP BY a.id,a.codigo,a.nombre,m.rubro ORDER BY a.codigo""",
        date.min if kind == "balance" else start, end,
        date.min if kind == "balance" else previous_start, previous_end,
        model["id"], company_id, list(classes), end, currency_id)
    report = rows("""SELECT id,padre,codigo,nombre,0 AS actual,0 AS anterior
        FROM rubros_presentacion_contable WHERE empresa_id=%s AND modelo=%s ORDER BY orden,codigo""",
        company_id, model["id"])
    by_id = {line["id"]: line for line in report}
    unmapped = []
    for account in accounts:
        rubro = account["rubro"]
        if rubro is None and (account["actual"] or account["anterior"]):
            unmapped.append(account)
        while rubro is not None:
            line = by_id[rubro]
            line["actual"] += account["actual"]
            line["anterior"] += account["anterior"]
            rubro = line["padre"]
    return render_dnit_statement(context, report, unmapped)


def analytical_account_levels(accounts, balances):
    keys = ("inicial", "debe", "haber", "final")
    by_id = {row["id"]: dict(row, **dict.fromkeys(keys, 0)) for row in accounts}
    visible = set()
    parent_rows = set()
    for balance in balances:
        if not any(balance[key] for key in keys):
            continue
        account = by_id[balance["id"]]
        while True:
            visible.add(account["id"])
            for key in keys:
                account[key] += balance[key]
            if account["padre"] is None:
                break
            account = by_id[account["padre"]]
            parent_rows.add(account["id"])
    children = {}
    for account in by_id.values():
        if account["id"] in visible:
            children.setdefault(account["padre"], []).append(account)

    def levels(parent, depth):
        for account in children.get(parent, ()):
            yield dict(account, depth=depth, subtotal=account["id"] in parent_rows)
            yield from levels(account["id"], depth + 1)

    return list(levels(None, 0))


def render_dnit_statement(context, report, unmapped):
    company = one("SELECT nombre,ruc FROM empresas WHERE id=%s", g.user["empresa"])
    header = dnit_header_settings().get("cabecera") or {} if g.article_options else {}
    context.update(report=report, unmapped=unmapped, company=company["nombre"], ruc=company["ruc"],
                   header=header, issued=one("SELECT now() AS fecha")["fecha"],
                   operator=g.user["usuario"], format_decimal=format_decimal)
    template = "dnit_estado_print.html" if request.args.get("imprimir") == "1" else "dnit_estado.html"
    return render_template(template, **context)


# Artículos: planilla DNIT RG 23/14. Clientes/proveedores: planilla estilo DNIT con auxiliares.
FISCAL_INVENTORY_KINDS = {
    "articulos": {
        "title": "Planilla de Inventario (RG 23/14, Art. 4 Numeral 2 Inc. f)",
        "aux_type": "articulo",
        "table": "articulos",
        "code_sql": "x.codigo",
        "label": "Artículo",
        "model": "dnit",
    },
    "clientes": {
        "title": "Planilla de Inventario de Clientes",
        "aux_type": "cliente",
        "table": "clientes",
        "code_sql": "coalesce(nullif(x.documento, ''), x.id::text)",
        "label": "Cliente",
        "model": "planilla",
        "balance": "debe",
    },
    "proveedores": {
        "title": "Planilla de Inventario de Proveedores",
        "aux_type": "proveedor",
        "table": "proveedores",
        "code_sql": "coalesce(nullif(x.documento, ''), x.id::text)",
        "label": "Proveedor",
        "model": "planilla",
        "balance": "haber",
    },
}


def fiscal_article_inventory_rows(company_id, currency_code, end, auxiliary_value=None):
    """Filas de la Planilla de Inventario DNIT: código, descripción, cantidad, costo, IVA."""
    report = rows(
        """SELECT a.id AS auxiliar_id, a.codigo, a.nombre AS descripcion, a.iva AS alicuota_iva,
                  coalesce((SELECT sum(s.cantidad) FROM stock s
                            WHERE s.empresa_id=a.empresa_id AND s.articulo=a.id), 0) AS cantidad,
                  c.costo_actual, c.costo_promedio, c.cantidad_costeada, c.moneda AS costo_moneda
           FROM articulos a
           LEFT JOIN costos_articulos c ON c.empresa=a.empresa_id AND c.articulo=a.id
           WHERE a.empresa_id=%s
             AND (%s::bigint IS NULL OR a.id=%s)
             AND (
                EXISTS (
                    SELECT 1 FROM asiento_partidas p
                    JOIN asientos_contables d ON (d.empresa_id, d.id)=(p.empresa_id, p.asiento)
                    WHERE p.articulo=a.id AND p.tipo_auxiliar='articulo'
                      AND d.empresa_id=a.empresa_id AND d.estado IN ('aprobado','registrado')
                      AND d.fecha <= %s
                )
                OR EXISTS (
                    SELECT 1 FROM stock s
                    WHERE s.empresa_id=a.empresa_id AND s.articulo=a.id AND s.cantidad <> 0
                )
             )
           ORDER BY a.codigo, a.nombre, a.id""",
        company_id,
        auxiliary_value,
        auxiliary_value,
        end,
    )
    enriched = []
    for row in report:
        if currency_code and row["costo_moneda"] and row["costo_moneda"] != currency_code:
            unit_cost = None
            quantity = row["cantidad"]
        else:
            quantity = row["cantidad"]
            if (quantity is None or quantity == 0) and row["cantidad_costeada"] is not None:
                quantity = row["cantidad_costeada"]
            unit_cost = row["costo_actual"] if row["costo_actual"] is not None else row["costo_promedio"]
        enriched.append(
            {
                "codigo": row["codigo"],
                "descripcion": row["descripcion"],
                "cantidad": quantity,
                "costo_unitario": unit_cost,
                "alicuota_iva": row["alicuota_iva"],
            }
        )
    return enriched


def fiscal_party_inventory_rows(kind, company_id, base, currency_id, start, end, auxiliary_value=None):
    """Planilla estilo DNIT por auxiliar cliente/proveedor: documento, nombre, debe, haber, saldo."""
    spec = FISCAL_INVENTORY_KINDS[kind]
    aux_type, table = spec["aux_type"], spec["table"]
    if aux_type == "cliente":
        document_sql = """CASE
            WHEN nullif(x.documento, '') IS NULL THEN x.id::text
            WHEN nullif(x.tipo_documento, '') IS NULL THEN x.documento
            ELSE x.tipo_documento || ' ' || x.documento
        END"""
    else:
        document_sql = "coalesce(nullif(x.documento, ''), x.id::text)"
    report = rows(
        f"""SELECT x.id AS auxiliar_id, ({document_sql}) AS documento, x.nombre,
                  coalesce(sum(p.debe_{base}), 0) AS debe,
                  coalesce(sum(p.haber_{base}), 0) AS haber
           FROM {table} x
           JOIN asiento_partidas p ON p.{aux_type}=x.id AND p.tipo_auxiliar=%s
           JOIN asientos_contables d ON (d.empresa_id, d.id)=(p.empresa_id, p.asiento)
           WHERE x.empresa_id=%s
             AND (%s::bigint IS NULL OR x.id=%s)
             AND d.empresa_id=%s AND d.estado IN ('aprobado','registrado')
             AND d.fecha BETWEEN %s AND %s
             AND d.moneda_{base}=%s
           GROUP BY x.id, x.documento, x.nombre{', x.tipo_documento' if aux_type == 'cliente' else ''}
           HAVING coalesce(sum(p.debe_{base}), 0) <> 0 OR coalesce(sum(p.haber_{base}), 0) <> 0
           ORDER BY ({document_sql}), x.nombre, x.id""",
        aux_type,
        company_id,
        auxiliary_value,
        auxiliary_value,
        company_id,
        start,
        end,
        currency_id,
    )
    balance_side = spec.get("balance", "debe")
    enriched = []
    for row in report:
        debe = row["debe"] or Decimal(0)
        haber = row["haber"] or Decimal(0)
        saldo = (debe - haber) if balance_side == "debe" else (haber - debe)
        enriched.append(
            {
                "documento": row["documento"],
                "nombre": row["nombre"],
                "debe": debe,
                "haber": haber,
                "saldo": saldo,
            }
        )
    return enriched


@app.get("/contabilidad/reportes/inventario-fiscal/<kind>")
def fiscal_auxiliary_inventory(kind):
    """Inventario fiscal: planilla DNIT (artículos) o planilla auxiliar (clientes/proveedores)."""
    if not can_list("asientos_contables"):
        abort(403)
    spec = FISCAL_INVENTORY_KINDS.get(kind)
    if not spec:
        abort(404)
    aux_type, table, code_sql = spec["aux_type"], spec["table"], spec["code_sql"]
    if aux_type == "articulo" and "articulo" not in journal_storage_columns():
        abort(503, description="Ejecutá actualizar-auxiliares-asientos para habilitar auxiliares de artículos.")
    company = required(one("SELECT nombre FROM empresas WHERE id=%s", g.user["empresa"]), "Empresa inexistente.")
    currencies = required(journal_currencies(g.user["empresa"], None), "Configurá las dos monedas contables.")
    today = date.today()
    bases = [(key, currencies[key]) for key in ("principal", "secundaria")]
    base = request.args.get("base", "principal")
    if base not in dict(bases):
        abort(400)
    try:
        start = date.fromisoformat(request.args.get("desde") or today.replace(month=1, day=1).isoformat())
        end = date.fromisoformat(request.args.get("hasta") or today.isoformat())
    except ValueError:
        abort(400, description="Ingresá fechas válidas.")
    if start > end:
        abort(400, description="Desde debe ser anterior o igual a Hasta.")
    auxiliaries = rows(
        f"""SELECT x.id, {code_sql} || ' · ' || x.nombre AS nombre
            FROM {table} x
            WHERE x.empresa_id=%s
            ORDER BY {code_sql}, x.nombre, x.id""",
        g.user["empresa"],
    )
    auxiliary_filter = request.args.get("auxiliar", "")
    if auxiliary_filter and auxiliary_filter not in {str(row["id"]) for row in auxiliaries}:
        abort(400)
    filters = dict(desde=start.isoformat(), hasta=end.isoformat(), base=base, auxiliar=auxiliary_filter)
    choices = {"auxiliar": (spec["label"], [(row["id"], row["nombre"]) for row in auxiliaries])}
    if request.args.get("imprimir") != "1":
        return render_template(
            "invoice_report.html",
            title=spec["title"],
            endpoint="fiscal_auxiliary_inventory",
            report_route={"kind": kind},
            filters=filters,
            journal_report=True,
            choices=choices,
            journal_bases=bases,
        )
    auxiliary_value = int(auxiliary_filter) if auxiliary_filter else None
    auxiliary_label = next((row["nombre"] for row in auxiliaries if str(row["id"]) == auxiliary_filter), None)
    if spec["model"] == "dnit":
        report = fiscal_article_inventory_rows(g.user["empresa"], currencies[base], end, auxiliary_value)
        model = "dnit"
    else:
        report = fiscal_party_inventory_rows(
            kind,
            g.user["empresa"],
            base,
            currencies[f"moneda_{base}"],
            start,
            end,
            auxiliary_value,
        )
        model = "planilla"
    return render_template(
        "fiscal_inventory_print.html",
        title=spec["title"],
        kind=kind,
        model=model,
        report=report,
        pages=[],
        filters=filters,
        filter_url=url_for("fiscal_auxiliary_inventory", kind=kind, **filters),
        start=start,
        end=end,
        ejercicio=end.year,
        company=company["nombre"],
        currency=currencies[base],
        precision=currencies[f"dec_{base}"],
        account_label=None,
        auxiliary_label=auxiliary_label,
        aux_label=spec["label"],
        party_group="Cliente" if kind == "clientes" else ("Proveedor" if kind == "proveedores" else "Producto o Bien"),
        format_decimal=format_decimal,
        printed=one("SELECT localtimestamp AS hora")["hora"],
    )


@app.cli.command("actualizar-cierre-stock")
def update_stock_closures():
    with connection() as db:
        db.execute("SELECT pg_advisory_xact_lock(29132191)")
        db.execute(Path(__file__).with_name("migracion_cierre_stock.sql").read_text(encoding="utf-8"))
    click.echo("Cierre mensual de stock instalado.")


@app.cli.command("cerrar-stock")
@click.option("--empresa", type=click.IntRange(min=1), required=True)
@click.option("--hasta", type=click.DateTime(formats=["%Y-%m-%d"]), required=True)
@click.option("--confirmar", is_flag=True)
def close_stock(empresa, hasta, confirmar):
    cutoff = hasta.date()
    try:
        with connection() as db:
            actor = db.execute("SELECT current_user AS actor").fetchone()["actor"]
            detail = generate_stock_closure(db, empresa, cutoff, confirmar, actor)
    except ValueError as error:
        raise click.ClickException(str(error)) from error
    for row in detail:
        click.echo(f'{row["articulo"]}\t{row["deposito"]}\t{row["cantidad"]}\t{row["costo"]}\t{row["valor"]}')
    click.echo(f"{cutoff} · {len(detail)} partidas · " + ("Cierre confirmado" if confirmar else "Vista previa"))


def generate_stock_closure(db, empresa, cutoff, confirmar, actor):
    if cutoff >= date.today() or (cutoff + timedelta(days=1)).day != 1:
        raise ValueError("Indicá el último día de un mes terminado.")
    # Acquire table locks before the cut lock, in the order used by stock writers.
    db.execute("LOCK TABLE stock, movimientos_stock, costos_articulos IN SHARE MODE NOWAIT")
    db.execute("SELECT public.bloquear_corte_contable(%s,'STOCK')", (empresa,))
    previous = db.execute("SELECT max(hasta) AS hasta FROM cierres_stock WHERE empresa=%s", (empresa,)).fetchone()["hasta"]
    if previous and cutoff <= previous:
        raise ValueError("Ya existe un cierre para este mes o uno posterior.")
    detail = historical_stock(db, empresa, cutoff)
    if confirmar:
        db.execute("""INSERT INTO cierres_stock(empresa,hasta,confirmado_por)
            VALUES (%s,%s,%s)""", (empresa, cutoff, actor))
        with db.cursor() as cur:
            cur.executemany("""INSERT INTO cierre_stock_detalle
                (empresa,hasta,deposito,articulo,cantidad,costo_unitario)
                VALUES (%s,%s,%s,%s,%s,%s)""",
                [(empresa, cutoff, row["deposito"], row["articulo"], row["cantidad"], row["costo"]) for row in detail])
    return detail


def historical_stock(db, company, cutoff):
    events = db.execute("""WITH netos AS (
            SELECT m.articulo,m.deposito,m.fecha_efectiva,m.compra,m.documento_stock,
                   sum(m.cantidad) AS cantidad,min(m.id) AS orden
            FROM movimientos_stock m
            JOIN depositos dep ON dep.id=m.deposito
            JOIN sucursales suc ON suc.id=dep.sucursal
            WHERE suc.empresa=%s AND m.fecha_efectiva<=%s
            GROUP BY m.articulo,m.deposito,m.fecha_efectiva,m.compra,m.documento_stock,
                     CASE WHEN m.compra IS NULL AND m.documento_stock IS NULL THEN m.id END
            HAVING sum(m.cantidad)<>0
        )
        SELECT n.*,COALESCE(s.tipo='Traslado',false) AS traslado,
               CASE WHEN d.tipo_compra='Factura' THEN compra.costo
                    WHEN s.tipo='Entrada' THEN sl.costo_sin_iva_pyg END AS costo,
               COALESCE(d.tipo_compra='Factura' OR s.tipo='Entrada',false) AS requiere_costo
        FROM netos n
        JOIN articulos a ON a.id=n.articulo
        LEFT JOIN documentos d ON d.id=n.compra
        LEFT JOIN monedas mo ON mo.id=d.moneda
        LEFT JOIN monedas ml ON ml.id=d.moneda_local
        LEFT JOIN documentos_stock s ON s.id=n.documento_stock
        LEFT JOIN documentos_stock_detalle sl ON (sl.documento,sl.articulo)=(s.id,n.articulo)
        LEFT JOIN LATERAL (
            SELECT costo_en_pyg(sum(l.total-l.importe_iva)/nullif(sum(l.cantidad),0),
                       mo.codigo,ml.codigo,d.tasa_aplicada,d.conversion) AS costo
            FROM documento_articulos l
            WHERE l.documento=d.id AND l.articulo=n.articulo AND l.unidad=a.unidad AND l.repone
        ) compra ON true
        ORDER BY n.fecha_efectiva,n.orden""", (company, cutoff)).fetchall()
    quantities, balances, costs = {}, {}, {}
    for event in events:
        article, depot = event["articulo"], event["deposito"]
        key = (article, depot)
        quantity = event["cantidad"]
        quantities[key] = quantities.get(key, 0) + quantity
        if event["traslado"]:
            continue
        balance = balances.get(article, 0)
        cost = costs.get(article)
        if quantity > 0:
            incoming = event["costo"] if event["requiere_costo"] else cost
            if incoming is None or not incoming.is_finite() or incoming < 0:
                raise ValueError(f"Costo histórico faltante o inválido para el artículo {article} ({event['fecha_efectiva']}).")
            costs[article] = incoming if balance <= 0 else (balance * cost + quantity * incoming) / (balance + quantity)
        balances[article] = balance + quantity
        if balances[article] < 0:
            raise ValueError(f"Stock histórico negativo para el artículo {article} ({event['fecha_efectiva']}).")
    detail = []
    for (article, depot), quantity in sorted(quantities.items()):
        if quantity < 0:
            raise ValueError(f"Stock negativo al corte para el artículo {article}, depósito {depot}.")
        if quantity:
            cost = costs.get(article)
            if cost is None:
                raise ValueError(f"Falta un costo de apertura para el artículo {article}.")
            detail.append(dict(articulo=article, deposito=depot, cantidad=quantity, costo=cost, valor=quantity*cost))
    return detail


@app.route("/stock/cierre-mensual", methods=["GET", "POST"])
def logistics_closure():
    if not can_list("stock") or g.user["rol"] != "Administrador":
        abort(403)
    if not one("SELECT to_regclass('public.cierres_stock') IS NOT NULL AS instalado")["instalado"]:
        abort(404)
    company = g.user["empresa"]
    cutoff = date.today().replace(day=1) - timedelta(days=1)
    detail, error = None, None
    if request.method == "POST":
        try:
            cutoff = date.fromisoformat(request.form.get("hasta", ""))
            confirm = request.form.get("accion") == "confirmar"
            with g.db.transaction():
                if confirm:
                    detail = generate_stock_closure(g.db, company, cutoff, True, g.user["usuario"])
                else:
                    detail = historical_stock(g.db, company, cutoff)
            if confirm:
                return redirect(url_for("logistics_closure", hasta=cutoff), code=303)
        except ValueError as exc:
            error = str(exc)
        except psycopg.errors.LockNotAvailable:
            error = "Hay movimientos de stock en curso. Volvé a intentar."
    closures = rows("SELECT * FROM cierres_stock WHERE empresa=%s ORDER BY hasta DESC", company)
    selected = request.args.get("hasta")
    if selected and selected in {row["hasta"].isoformat() for row in closures}:
        detail = rows("""SELECT deposito,articulo,cantidad,costo_unitario AS costo,valor
                        FROM cierre_stock_detalle WHERE empresa=%s AND hasta=%s
                        ORDER BY articulo,deposito""", company, selected)
    return render_template("logistics_closure.html", cutoff=cutoff, detail=detail,
                           error=error, closures=closures, selected=selected,
                           can_confirm=cutoff < date.today() and cutoff.day >= 28
                           and (cutoff + timedelta(days=1)).day == 1)


@app.cli.command("actualizar-fechas-transacciones")
def update_transaction_dates():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_fecha_creacion.sql").read_text(encoding="utf-8"))
    click.echo("Fechas de creación configuradas para los registros transaccionales.")

@app.cli.command("actualizar-auxiliares-asientos")
def update_journal_auxiliaries():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_auxiliares_asientos.sql").read_text(encoding="utf-8"))
    click.echo("Auxiliares de asientos instalados.")


CLEANUP_DOCUMENTS = {
    "FV": ("Factura de Venta", "tipo='Venta'"),
    "FC": ("Factura de Compra", "tipo='Compra' AND tipo_compra='Factura'"),
    "NCV": ("Nota de Crédito de Venta", "tipo='Nota de crédito'"),
    "NCC": ("Nota de Crédito de Compra", "tipo='Compra' AND tipo_compra='Nota de crédito'"),
}
CLEANUP_STOCK_DOCUMENTS = {
    "ES": ("Entradas de Stock", "Entrada"),
    "SS": ("Salidas de Stock", "Salida"),
    "TS": ("Traslados de Stock", "Traslado"),
}
CLEANUP_INVOICE_TABLES = ("documento_pagos", "documento_vencimientos", "documento_articulos", "documentos")
CLEANUP_JOURNAL_TABLES = ("asiento_partidas", "asientos_contables")
CLEANUP_WINDOWS = {
    **{key: (name, ("movimientos_caja", "movimientos_stock", *CLEANUP_INVOICE_TABLES, *CLEANUP_JOURNAL_TABLES)) for key, (name, _) in CLEANUP_DOCUMENTS.items()},
    **{key: (name, ("documentos_stock_detalle", "documentos_stock", *CLEANUP_JOURNAL_TABLES))
       for key, (name, _) in CLEANUP_STOCK_DOCUMENTS.items()},
    "journals": ("Asientos Contables", CLEANUP_JOURNAL_TABLES),
    "closures": ("Cierre logístico mensual", ("cierre_stock_detalle", "cierres_stock")),
    "inventory": ("Existencias y Movimientos de Stock", ("movimientos_stock", "stock", "costos_articulos")),
    "articles": ("Artículos", ("costos_articulos", "articulos")),
}


def cleanup_plan(company, selected):
    branch = "sucursal IN (SELECT id FROM sucursales WHERE empresa=%s)"
    deposit = "deposito IN (SELECT d.id FROM depositos d JOIN sucursales s ON s.id=d.sucursal WHERE s.empresa=%s)"
    plan = {}
    invoice_types = [condition for key, (_, condition) in CLEANUP_DOCUMENTS.items() if key in selected]
    stock_types = [kind for key, (_, kind) in CLEANUP_STOCK_DOCUMENTS.items() if key in selected]
    invoices = f"{branch} AND ({' OR '.join(f'({kind})' for kind in invoice_types)})"
    stock_docs = f"{branch} AND tipo=ANY(%s)"
    origins = []
    origin_values = []
    for key, (_, condition) in CLEANUP_DOCUMENTS.items():
        if key in selected:
            origins.append(f"(transaccion_origen=%s AND numero_origen IN (SELECT id FROM documentos WHERE {branch} AND ({condition})))")
            origin_values.extend((key, company))
    for key, (_, kind) in CLEANUP_STOCK_DOCUMENTS.items():
        if key in selected:
            origins.append(f"(transaccion_origen=%s AND numero_origen IN (SELECT id FROM documentos_stock WHERE {branch} AND tipo=%s))")
            origin_values.extend((key, company, kind))
    if "journals" in selected or origins:
        journal = "empresa_id=%s"
        values = (company,)
        if "journals" not in selected:
            journal += f" AND ({' OR '.join(origins)})"
            values += tuple(origin_values)
        plan["asiento_partidas"] = (f"empresa_id=%s AND asiento IN (SELECT id FROM asientos_contables WHERE {journal})", (company,*values))
        plan["asientos_contables"] = (journal, values)
    if "closures" in selected:
        for table in ("cierre_stock_detalle", "cierres_stock"):
            plan[table] = ("empresa=%s", (company,))
    if "inventory" in selected:
        for table in ("movimientos_stock", "stock"):
            plan[table] = (deposit, (company,))
    if stock_types:
        plan["documentos_stock_detalle"] = (f"documento IN (SELECT id FROM documentos_stock WHERE {stock_docs})", (company,stock_types))
        plan["documentos_stock"] = (stock_docs, (company,stock_types))
    if invoice_types:
        if "inventory" not in selected:
            plan["movimientos_stock"] = (
                f"{deposit} AND (linea_documento IN (SELECT id FROM documento_articulos "
                f"WHERE documento IN (SELECT id FROM documentos WHERE {invoices})) "
                f"OR compra IN (SELECT id FROM documentos WHERE {invoices}))",
                (company, company, company),
            )
        plan["movimientos_caja"] = (
            f"pago IN (SELECT p.id FROM documento_pagos p "
            f"WHERE p.documento IN (SELECT id FROM documentos WHERE {invoices}))",
            (company,),
        )
        for table in CLEANUP_INVOICE_TABLES[:-1]:
            plan[table] = (f"documento IN (SELECT id FROM documentos WHERE {invoices})", (company,))
        plan["documentos"] = (invoices, (company,))
    if selected & {"inventory","articles"}:
        plan["costos_articulos"] = ("empresa=%s", (company,))
    if "articles" in selected:
        plan["articulos"] = ("empresa_id=%s", (company,))
    return {table: item for table, item in plan.items()
            if one("SELECT to_regclass(%s) IS NOT NULL AS instalada", f"public.{table}")["instalada"]}


@app.route("/configuracion/limpieza-datos", methods=["GET", "POST"])
def cleanup_data():
    if not g.multi_company:
        abort(403)
    security_guard("rutinas","limpieza_datos","ejecutar")
    company = g.user["empresa"]
    company_name = one("SELECT nombre FROM empresas WHERE id=%s", company)["nombre"]
    selected = set(request.form.getlist("ventanas"))
    if selected - CLEANUP_WINDOWS.keys():
        abort(400)
    plan = cleanup_plan(company, selected)
    counts = {}
    error = None
    deleted = False
    if request.method == "POST":
        if not selected:
            error = "Seleccioná al menos una ventana."
        elif request.form.get("accion") == "borrar":
            if request.form.get("confirmacion") != company_name:
                error = "Escribí el nombre exacto de la empresa para confirmar."
            else:
                try:
                    with g.db.transaction():
                        for table, (condition, values) in plan.items():
                            if table == "movimientos_stock" and "inventory" not in selected:
                                affected_articles = rows(f"""WITH delta AS (
                                    SELECT deposito,articulo,sum(cantidad) AS cantidad
                                    FROM movimientos_stock WHERE {condition} GROUP BY deposito,articulo
                                ), adjusted AS (
                                    UPDATE stock s SET cantidad=s.cantidad-d.cantidad,revision=s.revision+1
                                    FROM delta d WHERE (s.deposito,s.articulo)=(d.deposito,d.articulo)
                                    RETURNING s.articulo
                                )
                                SELECT DISTINCT articulo FROM adjusted""", *values)
                            result = sql(f"DELETE FROM public.{table} WHERE {condition}", *values)
                            if table == "movimientos_stock" and "inventory" not in selected:
                                for article in affected_articles:
                                    sql("SELECT recalcular_costos_articulo(%s,%s)", company, article["articulo"])
                            counts[table] = result.rowcount
                    g.db.commit()
                    deleted = True
                except psycopg.Error as exc:
                    g.db.rollback()
                    counts.clear()
                    error = "Se canceló toda la limpieza. " + (exc.diag.message_primary or "Revisá las referencias y permisos.")
        if not deleted and selected:
            counts = {table: one(f"SELECT count(*) AS n FROM public.{table} WHERE {condition}", *values)["n"]
                      for table, (condition, values) in plan.items()}
    return render_template("cleanup_data.html", company_name=company_name, available=CLEANUP_WINDOWS,
                           selected=selected, counts=counts, error=error, deleted=deleted)


@app.cli.command("actualizar-limpieza-datos")
def update_cleanup_data():
    with connection() as db:
        for table in ("cierre_stock_detalle", "cierres_stock"):
            if db.execute("SELECT to_regclass(%s) AS tabla", (f"public.{table}",)).fetchone()["tabla"]:
                db.execute(f"GRANT DELETE ON public.{table} TO nawa_operativo")
    click.echo("Permisos de limpieza actualizados.")

JOURNAL_TYPES = {"normal": "Normal", "apertura": "De apertura", "cierre": "De cierre"}


def journal_type_available():
    return one("""SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='asientos_contables'
          AND column_name='tipo_asiento') AS instalada""")["instalada"]


@app.cli.command("actualizar-tipo-asiento")
def update_journal_type():
    with connection() as db:
        db.execute("""ALTER TABLE public.asientos_contables
            ADD COLUMN IF NOT EXISTS tipo_asiento text NOT NULL DEFAULT 'normal'
            CHECK (tipo_asiento IN ('normal','apertura','cierre'))""")
    click.echo("Tipos de asiento instalados.")

@app.cli.command("actualizar-moneda-cuentas")
def update_account_currency():
    with connection() as db:
        db.execute("""ALTER TABLE public.cuentas_contables
            ADD COLUMN IF NOT EXISTS moneda bigint REFERENCES public.monedas(id)""")
    click.echo("Campo Moneda instalado en el Plan de cuentas.")

def financial_accounting_installed():
    return one("""SELECT EXISTS(SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='conceptos_financieros'
          AND column_name='cuenta_contable') AS instalada""")["instalada"]


def post_financial_journal(doc, action):
    if not financial_accounting_installed():
        raise ValueError("Ejecutá actualizar-contabilidad-finanzas antes de aprobar.")
    item, issued, branch = doc["id"], doc["fecha"], doc["sucursal"]
    if action != "aprobar":
        apply_automatic_purchase_journal("MF", item, action, issued, branch)
        return
    currency = required(journal_currencies(g.user["empresa"], None), "Configurá las dos monedas contables.")
    origin = doc["moneda"]
    rate = Decimal(1) if origin == currency["moneda_principal"] else doc["tasa_cambio"]
    secondary = rate if origin == currency["moneda_secundaria"] else journal_exchange_rate(g.user["empresa"], currency, issued)
    if not secondary or min(rate, secondary) <= 0:
        raise ValueError("Falta una tasa de cambio válida para el movimiento financiero.")
    sign = 1 if doc["tipo"] == "Entrada" else -1
    entries = []
    for query, factor in (
        ("""SELECT c.cuenta_contable AS cuenta,c.nombre,l.comentario,l.importe
           FROM movimiento_financiero_conceptos l JOIN conceptos_financieros c ON c.id=l.concepto
           WHERE l.movimiento=%s ORDER BY l.linea""", -sign),
        ("""SELECT p.cuenta_forma_pago AS cuenta,p.descripcion AS nombre,l.comentario,l.importe
           FROM movimiento_financiero_pagos l JOIN tipos_pago p ON p.id=l.tipo_pago
           WHERE l.movimiento=%s ORDER BY l.linea""", sign),
    ):
        for line in rows(query, item):
            account = validate_purchase_account(line["cuenta"], line["nombre"])
            entries.append(purchase_posting_line(account, factor * line["importe"],
                                                 line["comentario"] or line["nombre"]))
    apply_automatic_purchase_journal("MF", item, action, issued, branch, origin, entries,
                                     currency, rate, secondary, description="Movimiento financiero")


@app.cli.command("actualizar-contabilidad-finanzas")
def update_finance_accounting():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_contabilidad_finanzas.sql").read_text(encoding="utf-8"))
    click.echo("Contabilidad de movimientos financieros instalada.")


def bank_deposit_options(current=None):
    accounts = rows("""SELECT c.id,b.nombre || ' · ' || c.nombre || ' · ' || c.numero_cuenta AS nombre,
                       c.moneda,m.codigo,m.decimales,c.activo
                       FROM cuentas_bancarias c JOIN bancos b ON b.id=c.banco JOIN monedas m ON m.id=c.moneda
                       WHERE c.activo OR c.id=%s ORDER BY b.nombre,c.nombre,c.id""", current)
    payments = rows("""SELECT t.id,t.codigo,t.descripcion AS nombre,t.moneda,t.activo,m.efectivo,
                       m.nombre='Cheque' AS cheque
                       FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
                       WHERE t.activo AND (m.efectivo OR m.nombre='Cheque') ORDER BY t.codigo,t.id""")
    return accounts, payments


def bank_deposit_cheque_options(item):
    return rows("""SELECT c.id,c.numero_cheque,b.nombre AS banco,c.moneda,c.monto,c.nombre_cliente
                   FROM cheques_clientes c JOIN bancos b ON b.id=c.banco
                   WHERE c.estado='En Cartera' AND NOT EXISTS (
                       SELECT 1 FROM depositos_bancarios_valores v JOIN depositos_bancarios d ON d.id=v.deposito
                       WHERE v.cheque_cliente=c.id AND NOT d.anulado AND d.id IS DISTINCT FROM %s::bigint)
                   ORDER BY c.numero_cheque,c.id""", item)


def read_bank_deposit_values():
    result = []
    for tipo, cheque, comentario, importe in line_sets("tipo_pago", "cheque_cliente", "comentario_pago", "importe_pago"):
        if not any((tipo, cheque, comentario.strip(), importe)):
            continue
        if not tipo:
            raise ValueError("Cada línea debe tener un tipo de pago.")
        try:
            result.append({"tipo_pago": int(tipo), "cheque_cliente": int(cheque) if cheque else None,
                           "comentario": comentario.strip() or None, "importe": importe})
        except ValueError:
            raise ValueError("Revisá las líneas del depósito.") from None
    if len(result) > 200:
        raise ValueError("El máximo es 200 líneas por depósito.")
    return result


def prepare_bank_deposit(header, values, item=None):
    account = required(one("""SELECT c.moneda,m.decimales FROM cuentas_bancarias c
        JOIN monedas m ON m.id=c.moneda WHERE c.id=%s AND c.activo FOR SHARE OF c""",
        header["cuenta_bancaria"]), "Seleccioná una cuenta bancaria activa.")
    if not values:
        raise ValueError("Agregá al menos un efectivo o un cheque al depósito.")
    prepared, cheques = [], set()
    for value in values:
        payment = required(one("""SELECT t.id,t.descripcion,t.cuenta_forma_pago,m.efectivo,m.nombre='Cheque' AS cheque
            FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
            WHERE t.id=%s AND t.activo AND t.moneda=%s AND (m.efectivo OR m.nombre='Cheque') FOR SHARE OF t""",
            value["tipo_pago"], account["moneda"]),
            "Seleccioná tipos de pago activos de efectivo o cheque en la moneda de la cuenta bancaria.")
        if payment["cheque"]:
            if not value["cheque_cliente"]:
                raise ValueError(f"Seleccioná el cheque de cliente de la línea {payment['descripcion']}.")
            if value["cheque_cliente"] in cheques:
                raise ValueError("Un cheque no puede aparecer dos veces en el mismo depósito.")
            cheques.add(value["cheque_cliente"])
            cheque = required(one("""SELECT id,numero_cheque,estado,moneda,monto FROM cheques_clientes
                WHERE id=%s FOR UPDATE""", value["cheque_cliente"]), "Seleccioná un cheque de cliente existente.")
            if cheque["moneda"] != account["moneda"] or cheque["estado"] != "En Cartera":
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} debe estar En Cartera y en la moneda de la cuenta.")
            if one("""SELECT 1 FROM depositos_bancarios_valores v JOIN depositos_bancarios d ON d.id=v.deposito
                WHERE v.cheque_cliente=%s AND NOT d.anulado AND d.id IS DISTINCT FROM %s::bigint LIMIT 1""",
                cheque["id"], item):
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} ya está en otro depósito bancario.")
            amount = cheque["monto"]
            if not amount or amount <= 0:
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} no tiene monto.")
        else:
            if value["cheque_cliente"]:
                raise ValueError("Las líneas de efectivo no llevan cheque.")
            amount = money(value["importe"], account["decimales"])
            if amount <= 0:
                raise ValueError("Cada línea debe tener un importe mayor que cero.")
        prepared.append({**value, "importe": amount, "cuenta": payment["cuenta_forma_pago"],
                         "descripcion": payment["descripcion"]})
    return prepared


def move_bank_deposit_cheques(item, current, target, issued=None):
    for cheque in rows("""SELECT c.id,c.numero_cheque,c.estado FROM depositos_bancarios_valores v
        JOIN cheques_clientes c ON c.id=v.cheque_cliente WHERE v.deposito=%s ORDER BY c.id FOR UPDATE OF c""", item):
        if cheque["estado"] != current:
            if current == "Depositado":
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} ya figura {cheque['estado']}. "
                                 "No se puede revertir un depósito con cheques que cambiaron de estado.")
            raise ValueError(f"El cheque N.º {cheque['numero_cheque']} debe estar en estado {current}.")
        sql("UPDATE cheques_clientes SET estado=%s,fecha_deposito=%s WHERE id=%s", target, issued, cheque["id"])


def post_bank_deposit_journal(doc, prepared, action):
    item, issued, branch = doc["id"], doc["fecha"], doc["sucursal"]
    if action != "aprobar":
        apply_automatic_purchase_journal("DB", item, action, issued, branch)
        return
    if not financial_accounting_installed():
        raise ValueError("Ejecutá actualizar-contabilidad-finanzas antes de aprobar.")
    account = required(one("""SELECT c.cuenta_contable,c.nombre,b.nombre AS banco FROM cuentas_bancarias c
        JOIN bancos b ON b.id=c.banco WHERE c.id=%s""", doc["cuenta_bancaria"]), "Seleccioná una cuenta bancaria activa.")
    bank = validate_purchase_account(account["cuenta_contable"],
                                     f"la cuenta bancaria {account['banco']} · {account['nombre']}")
    currency = required(journal_currencies(g.user["empresa"], None), "Configurá las dos monedas contables.")
    origin = doc["moneda"]
    rate = Decimal(1) if origin == currency["moneda_principal"] else doc["tasa_cambio"]
    secondary = doc.get("tasa_secundaria") or (
        rate if origin == currency["moneda_secundaria"] else journal_exchange_rate(g.user["empresa"], currency, issued))
    if not secondary or min(rate, secondary) <= 0:
        raise ValueError("Falta una tasa de cambio válida para el depósito bancario.")
    total = sum(line["importe"] for line in prepared)
    label = "Depósito bancario" + (f" · Boleta {doc['numero_boleta']}" if doc.get("numero_boleta") else "")
    entries = [purchase_posting_line(bank, total, doc["comentario"] or label)]
    for line in prepared:
        account_id = validate_purchase_account(line["cuenta"], line["descripcion"])
        entries.append(purchase_posting_line(account_id, -line["importe"], line["comentario"] or line["descripcion"]))
    apply_automatic_purchase_journal("DB", item, action, issued, branch, origin, entries,
                                     currency, rate, secondary, description=label)


def bank_reconciliation_account(account_id, current=None):
    return required(one("""SELECT c.id,c.cuenta_contable,c.moneda,c.nombre,m.decimales,m.codigo AS moneda_codigo
        FROM cuentas_bancarias c JOIN monedas m ON m.id=c.moneda
        WHERE c.id=%s AND c.cuenta_contable IS NOT NULL AND (c.activo OR c.id=%s)""", account_id, current),
        "Seleccioná una cuenta bancaria activa con cuenta contable asignada.")


def bank_reconciliation_period(value):
    try:
        start = date.fromisoformat(f"{value or ''}-01")
    except ValueError:
        raise ValueError("Seleccioná el mes a conciliar.") from None
    if start > date.today().replace(day=1):
        raise ValueError("No se puede conciliar un mes que todavía no comenzó.")
    end = (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    return start, end, f"CB-{start:%m%Y}"


def bank_reconciliation_candidates(account, cutoff, item):
    lines = rows("""SELECT d.id AS asiento,p.linea,d.numero,d.fecha,d.transaccion_origen,d.numero_origen,
            t.nombre AS origen,coalesce(p.comentario,d.comentario) AS concepto,
            p.debe_principal AS debe,p.haber_principal AS haber,p.cuenta,
            d.moneda_principal,d.moneda_secundaria,d.moneda_origen,d.tasa_origen,d.tasa_secundaria,
            cp.fecha_extracto,cp.conciliacion IS NOT NULL AS seleccionada
        FROM asientos_contables d
        JOIN asiento_partidas p ON (p.empresa_id,p.asiento)=(d.empresa_id,d.id)
        JOIN registros_transaccionales t ON t.codigo=d.transaccion_origen
        LEFT JOIN conciliacion_partidas cp ON (cp.empresa_id,cp.asiento,cp.linea)=(p.empresa_id,p.asiento,p.linea)
             AND cp.conciliacion=%s
        WHERE d.empresa_id=%s AND d.estado IN ('aprobado','registrado') AND d.fecha<=%s AND p.cuenta=%s
          AND (p.debe_principal<>0 OR p.haber_principal<>0)
          AND (cp.conciliacion IS NOT NULL OR (p.codigo_conciliacion IS NULL AND NOT EXISTS (
               SELECT 1 FROM conciliacion_partidas o WHERE (o.empresa_id,o.asiento,o.linea)=(p.empresa_id,p.asiento,p.linea))))
        ORDER BY d.fecha,d.numero,d.id,p.linea""", item, g.user["empresa"], cutoff, account["cuenta_contable"])
    for line in lines:
        convert_bank_ledger_line(line, account)
        line["importe"] = line["debe"] - line["haber"]
    return [line for line in lines if line["importe"]]


def bank_reconciliation_previous(account_id, period, item):
    return one("""SELECT coalesce(sum(p.importe),0) AS total FROM conciliaciones_bancarias c
        JOIN conciliacion_partidas p ON p.conciliacion=c.id
        WHERE c.empresa_id=%s AND c.cuenta_bancaria=%s AND c.aprobado AND NOT c.anulado AND c.periodo<%s
          AND c.id IS DISTINCT FROM %s::bigint""", g.user["empresa"], account_id, period, item)["total"]


def bank_reconciliation_cheque_links(account, partidas):
    found = {}
    for line in partidas:
        code, origin = line["transaccion_origen"], line["numero_origen"]
        if code == "DB" and g.get("bank_deposits"):
            query, kind = """SELECT v.cheque_cliente AS id FROM depositos_bancarios_valores v
                JOIN depositos_bancarios d ON d.id=v.deposito
                WHERE v.deposito=%s AND d.cuenta_bancaria=%s AND v.cheque_cliente IS NOT NULL""", "cliente"
        elif code == "MF" and finance_cheques_installed():
            query, kind = """SELECT l.cheque_propio AS id FROM movimiento_financiero_pagos l
                JOIN cheques_propios c ON c.id=l.cheque_propio
                WHERE l.movimiento=%s AND c.cuenta_bancaria=%s""", "propio"
        elif code == "PP" and supplier_payments_installed():
            query, kind = """SELECT pc.cheque AS id FROM pagos_proveedores_cheques pc
                JOIN cheques_propios c ON c.id=pc.cheque WHERE pc.pago=%s AND c.cuenta_bancaria=%s""", "propio"
        else:
            continue
        for cheque in rows(query, origin, account["id"]):
            found.setdefault((kind, cheque["id"]), line["fecha_extracto"])
    return found


def accredit_bank_reconciliation_cheques(item, account, partidas):
    for (kind, cheque), cleared in sorted(bank_reconciliation_cheque_links(account, partidas).items()):
        table, expected = ("cheques_clientes", "Depositado") if kind == "cliente" else ("cheques_propios", "Emitido")
        row = required(one(f"SELECT numero_cheque,estado FROM {table} WHERE id=%s FOR UPDATE", cheque),
                       "Un cheque vinculado ya no existe.")
        if row["estado"] != expected:
            raise ValueError(f"El cheque N.º {row['numero_cheque']} debe estar en estado {expected} para acreditarse.")
        sql(f"UPDATE {table} SET estado='Acreditado',fecha_acreditacion=%s WHERE id=%s", cleared, cheque)
        sql("""INSERT INTO conciliacion_cheques(conciliacion,empresa_id,tipo,cheque,estado_anterior)
               VALUES(%s,%s,%s,%s,%s)""", item, g.user["empresa"], kind, cheque, expected)


def revert_bank_reconciliation_cheques(item):
    for kind, table in (("cliente", "cheques_clientes"), ("propio", "cheques_propios")):
        for cheque in rows(f"""SELECT c.id,c.numero_cheque,c.estado,k.estado_anterior
            FROM conciliacion_cheques k JOIN {table} c ON c.id=k.cheque
            WHERE k.conciliacion=%s AND k.tipo=%s ORDER BY c.id FOR UPDATE OF c""", item, kind):
            if cheque["estado"] != "Acreditado":
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} ya figura {cheque['estado']}. "
                                 "No se puede revertir una conciliación con cheques que cambiaron de estado.")
            sql(f"UPDATE {table} SET estado=%s,fecha_acreditacion=NULL WHERE id=%s", cheque["estado_anterior"], cheque["id"])
    sql("DELETE FROM conciliacion_cheques WHERE conciliacion=%s", item)


def read_bank_reconciliation_lines(candidates, end):
    available = {(line["asiento"], line["linea"]): line for line in candidates}
    chosen = []
    for key in dict.fromkeys(request.form.getlist("partida")):
        try:
            number, row = (int(part) for part in key.split("-"))
        except ValueError:
            raise ValueError("Una partida seleccionada no es válida.") from None
        line = available.get((number, row))
        if line is None:
            raise ValueError("Una partida seleccionada ya no está disponible. Actualizá la lista.")
        try:
            cleared = date.fromisoformat(request.form.get(f"fecha_extracto_{number}_{row}", ""))
        except ValueError:
            raise ValueError(f"Ingresá la fecha en el extracto del asiento {line['numero']}.") from None
        if cleared > end:
            raise ValueError(f"La fecha en el extracto del asiento {line['numero']} no puede ser posterior al corte.")
        chosen.append(dict(line, fecha_extracto=cleared))
    if not chosen:
        raise ValueError("Seleccioná al menos una partida a conciliar.")
    return chosen


def bank_reconciliation_balance(doc, account, chosen):
    previous = bank_reconciliation_previous(doc["cuenta_bancaria"], doc["periodo"], doc["id"])
    total = sum((line["importe"] for line in chosen), Decimal(0))
    return previous, total, rounded(doc["saldo_extracto"] - previous - total, account["decimales"])


def approve_bank_reconciliation(doc):
    account = bank_reconciliation_account(doc["cuenta_bancaria"], doc["cuenta_bancaria"])
    start, end, code = bank_reconciliation_period(f"{doc['periodo']:%Y-%m}")
    sql("SELECT id FROM cuentas_bancarias WHERE id=%s FOR UPDATE", doc["cuenta_bancaria"])
    later = one("""SELECT codigo FROM conciliaciones_bancarias WHERE empresa_id=%s AND cuenta_bancaria=%s
                   AND aprobado AND NOT anulado AND periodo>%s ORDER BY periodo LIMIT 1""",
                g.user["empresa"], doc["cuenta_bancaria"], doc["periodo"])
    if later:
        raise ValueError(f"Ya existe la conciliación aprobada {later['codigo']}. Conciliá los meses en orden.")
    earlier = one("""SELECT codigo FROM conciliaciones_bancarias WHERE empresa_id=%s AND cuenta_bancaria=%s
                     AND NOT aprobado AND NOT anulado AND periodo<%s ORDER BY periodo LIMIT 1""",
                  g.user["empresa"], doc["cuenta_bancaria"], doc["periodo"])
    if earlier:
        raise ValueError(f"Aprobá primero la conciliación anterior {earlier['codigo']}.")
    stored = rows("SELECT asiento,linea,fecha_extracto FROM conciliacion_partidas WHERE conciliacion=%s", doc["id"])
    candidates = {(line["asiento"], line["linea"]): line
                  for line in bank_reconciliation_candidates(account, end, doc["id"])}
    chosen = []
    for row in stored:
        line = candidates.get((row["asiento"], row["linea"]))
        if line is None:
            raise ValueError("Una partida ya no está disponible para conciliar. Revisá la lista.")
        chosen.append(dict(line, fecha_extracto=row["fecha_extracto"]))
    if not chosen:
        raise ValueError("Seleccioná al menos una partida a conciliar.")
    previous, total, difference = bank_reconciliation_balance(doc, account, chosen)
    if difference:
        raise ValueError(f"La diferencia es {format_decimal(difference, account['decimales'])}. "
                         "Para aprobar, el saldo del extracto debe coincidir con el saldo conciliado.")
    for line in chosen:
        sql("""UPDATE conciliacion_partidas SET importe=%s WHERE conciliacion=%s AND asiento=%s AND linea=%s""",
            line["importe"], doc["id"], line["asiento"], line["linea"])
    sql("""UPDATE asiento_partidas p SET codigo_conciliacion=%s FROM conciliacion_partidas c
           WHERE c.conciliacion=%s AND (p.empresa_id,p.asiento,p.linea)=(c.empresa_id,c.asiento,c.linea)""",
        doc["codigo"], doc["id"])
    accredit_bank_reconciliation_cheques(doc["id"], account, chosen)
    sql("UPDATE conciliaciones_bancarias SET saldo_anterior=%s,total_partidas=%s WHERE id=%s", previous, total, doc["id"])


def release_bank_reconciliation(doc, annul):
    sql("SELECT id FROM cuentas_bancarias WHERE id=%s FOR UPDATE", doc["cuenta_bancaria"])
    later = one("""SELECT codigo FROM conciliaciones_bancarias WHERE empresa_id=%s AND cuenta_bancaria=%s
                   AND aprobado AND NOT anulado AND periodo>%s ORDER BY periodo LIMIT 1""",
                g.user["empresa"], doc["cuenta_bancaria"], doc["periodo"])
    if later:
        raise ValueError(f"Existe la conciliación posterior {later['codigo']}. Desaprobala o anulala primero.")
    revert_bank_reconciliation_cheques(doc["id"])
    sql("""UPDATE asiento_partidas p SET codigo_conciliacion=NULL FROM conciliacion_partidas c
           WHERE c.conciliacion=%s AND (p.empresa_id,p.asiento,p.linea)=(c.empresa_id,c.asiento,c.linea)
             AND p.codigo_conciliacion=%s""", doc["id"], doc["codigo"])
    sql("UPDATE conciliaciones_bancarias SET saldo_anterior=NULL,total_partidas=NULL WHERE id=%s", doc["id"])
    if annul:
        sql("DELETE FROM conciliacion_partidas WHERE conciliacion=%s", doc["id"])


@app.route("/finanzas/conciliaciones/nuevo", methods=["GET", "POST"], defaults={"item": None}, endpoint="bank_reconciliation")
@app.route("/finanzas/conciliaciones/<int:item>", methods=["GET", "POST"], endpoint="bank_reconciliation")
def bank_reconciliation(item):
    if not can_list("conciliaciones_bancarias"):
        abort(403)
    post = request.method == "POST"
    g.inline_save = post and request.form.get("accion") == "guardar" and request.headers.get("Accept") == "application/json"
    doc = None
    if item is not None:
        doc = one("SELECT * FROM conciliaciones_bancarias WHERE id=%s" + (" FOR UPDATE" if post else ""), item)
        if doc is None:
            abort(404)
    if post:
        action = field("accion")
        actor = g.user["usuario"]
        if doc and request.form.get("version", type=int) != doc["version"]:
            raise ValueError("La conciliación cambió. Volvé a abrirla antes de continuar.")
        if doc and doc["anulado"]:
            raise ValueError("La conciliación está anulada.")
        if action == "guardar":
            if doc and doc["aprobado"]:
                raise ValueError("Desaprobá la conciliación antes de editarla.")
            account = bank_reconciliation_account(request.form.get("cuenta_bancaria", type=int),
                                                  doc["cuenta_bancaria"] if doc else None)
            start, end, code = bank_reconciliation_period(field("periodo"))
            extract = money(field("saldo_extracto") or "", account["decimales"], signed=True)
            if one("""SELECT 1 FROM conciliaciones_bancarias WHERE empresa_id=%s AND cuenta_bancaria=%s
                      AND periodo=%s AND NOT anulado AND id IS DISTINCT FROM %s::bigint""",
                   g.user["empresa"], account["id"], start, item):
                raise ValueError(f"Ya existe la conciliación {code} para esta cuenta bancaria.")
            chosen = read_bank_reconciliation_lines(bank_reconciliation_candidates(account, end, item), end)
            comment = field("comentario")
            if doc:
                sql("""UPDATE conciliaciones_bancarias SET cuenta_bancaria=%s,moneda=%s,periodo=%s,fecha=%s,codigo=%s,
                       saldo_extracto=%s,comentario=%s,version=version+1,editado_en=now(),editado_por=%s WHERE id=%s""",
                    account["id"], account["moneda"], start, end, code, extract, comment, actor, item)
                sql("DELETE FROM conciliacion_partidas WHERE conciliacion=%s", item)
            else:
                item = one("""INSERT INTO conciliaciones_bancarias
                              (empresa_id,cuenta_bancaria,moneda,periodo,fecha,codigo,saldo_extracto,comentario,creado_por)
                              VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                           g.user.get("empresa"), account["id"], account["moneda"], start, end, code, extract,
                           comment, actor)["id"]
            for line in chosen:
                sql("""INSERT INTO conciliacion_partidas(conciliacion,empresa_id,asiento,linea,fecha_extracto,importe)
                       VALUES(%s,%s,%s,%s,%s,%s)""", item, g.user.get("empresa"), line["asiento"], line["linea"],
                    line["fecha_extracto"], line["importe"])
        else:
            if not doc or action not in ("aprobar", "desaprobar", "anular"):
                abort(400)
            if (action == "aprobar" and doc["aprobado"]) or (action == "desaprobar" and not doc["aprobado"]):
                raise ValueError("El estado actual no permite esta acción.")
            require_approved_to_annul(action, doc["aprobado"])
            if action == "aprobar":
                approve_bank_reconciliation(doc)
            else:
                release_bank_reconciliation(doc, action == "anular")
            mark = {"aprobar": "aprobado", "desaprobar": "desaprobado", "anular": "anulado"}[action]
            sql(f"""UPDATE conciliaciones_bancarias SET aprobado=%s,anulado=%s,version=version+1,
                    {mark}_en=now(),{mark}_por=%s WHERE id=%s""", action == "aprobar", action == "anular", actor, item)
        g.db.commit()
        if action == "aprobar":
            flash("Registro aprobado correctamente.", "success")
        else:
            flash({"guardar": "Conciliación guardada.", "desaprobar": "Conciliación desaprobada.",
                   "anular": "Conciliación anulada."}[action], "saved")
        destination = url_for("bank_reconciliation", item=item, refrescar_listado="conciliaciones_bancarias")
        if g.inline_save:
            return {"url": destination}
        return redirect(destination, code=303)

    editing = doc is None or (not doc["aprobado"] and not doc["anulado"] and request.args.get("editar") == "1")
    today = date.today()
    header = dict(doc or {}, **({"periodo": (today.replace(day=1) - timedelta(days=1)).replace(day=1)} if doc is None else {}))
    accounts = rows("""SELECT c.id,b.nombre || ' · ' || c.nombre || ' · ' || c.numero_cuenta AS nombre,c.moneda,
                       m.codigo,m.decimales FROM cuentas_bancarias c JOIN bancos b ON b.id=c.banco
                       JOIN monedas m ON m.id=c.moneda
                       WHERE c.cuenta_contable IS NOT NULL AND (c.activo OR c.id=%s) ORDER BY b.nombre,c.nombre,c.id""",
                    doc["cuenta_bancaria"] if doc else None)
    lines, previous, precision, currency_code = [], Decimal(0), 2, ""
    if doc:
        account = bank_reconciliation_account(doc["cuenta_bancaria"], doc["cuenta_bancaria"])
        precision, currency_code = account["decimales"], account["moneda_codigo"]
        if editing:
            lines = bank_reconciliation_candidates(account, doc["fecha"], item)
        else:
            lines = rows("""SELECT d.id AS asiento,p.linea,d.numero,d.fecha,t.nombre AS origen,d.numero_origen,
                    coalesce(a.comentario,d.comentario) AS concepto,p.fecha_extracto,p.importe,true AS seleccionada
                FROM conciliacion_partidas p
                JOIN asientos_contables d ON (d.empresa_id,d.id)=(p.empresa_id,p.asiento)
                JOIN asiento_partidas a ON (a.empresa_id,a.asiento,a.linea)=(p.empresa_id,p.asiento,p.linea)
                JOIN registros_transaccionales t ON t.codigo=d.transaccion_origen
                WHERE p.conciliacion=%s ORDER BY d.fecha,d.numero,d.id,p.linea""", item)
        previous = (doc["saldo_anterior"] if doc["aprobado"] and doc["saldo_anterior"] is not None
                    else bank_reconciliation_previous(doc["cuenta_bancaria"], doc["periodo"], item))
    audit = {label: (doc or {}).get(key) for key, label in {
        **{k: v for k, v in AUDIT_FIELDS.items() if not k.startswith("inactivado")},
        "aprobado_en": "Fecha de aprobación", "aprobado_por": "Usuario de aprobación",
        "desaprobado_en": "Fecha de desaprobación", "desaprobado_por": "Usuario de desaprobación",
        "anulado_en": "Fecha de anulación", "anulado_por": "Usuario de anulación",
    }.items()}
    selected = sum((line["importe"] for line in lines if line["seleccionada"]), Decimal(0))
    return render_template("bank_reconciliation.html", item=item, header=header, editing=editing, audit=audit,
                           lines=lines, accounts=accounts, previous=previous, selected=selected,
                           precision=precision, currency_code=currency_code,
                           extract_value=format(doc["saldo_extracto"], f".{precision}f") if doc else "",
                           max_period=today.strftime("%Y-%m"))


@app.get("/finanzas/conciliaciones/partidas")
def bank_reconciliation_lines():
    security_guard("registros", "conciliaciones_bancarias", "ver", "finanzas")
    if not g.get("bank_reconciliations"):
        abort(404)
    try:
        account = bank_reconciliation_account(request.args.get("cuenta", type=int))
        start, end, code = bank_reconciliation_period(request.args.get("periodo"))
        item = request.args.get("conciliacion", type=int)
        lines = bank_reconciliation_candidates(account, end, item)
        previous = bank_reconciliation_previous(account["id"], start, item)
        duplicate = one("""SELECT 1 FROM conciliaciones_bancarias WHERE empresa_id=%s AND cuenta_bancaria=%s
                           AND periodo=%s AND NOT anulado AND id IS DISTINCT FROM %s::bigint""",
                        g.user["empresa"], account["id"], start, item)
        if duplicate:
            raise ValueError(f"Ya existe la conciliación {code} para esta cuenta bancaria.")
        response = make_response({
            "codigo": code, "corte": end.isoformat(), "moneda": account["moneda_codigo"],
            "decimales": account["decimales"], "anterior": str(previous),
            "partidas": [{"asiento": line["asiento"], "linea": line["linea"], "numero": line["numero"],
                          "fecha": line["fecha"].isoformat(), "origen": line["origen"],
                          "concepto": line["concepto"] or "", "importe": str(line["importe"]),
                          "seleccionada": line["seleccionada"],
                          "fecha_extracto": (line["fecha_extracto"] or line["fecha"]).isoformat()}
                         for line in lines]})
    except ValueError as error:
        response = make_response({"error": str(error)}, 400)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/finanzas/depositos/nuevo", methods=["GET", "POST"], defaults={"item": None}, endpoint="bank_deposit")
@app.route("/finanzas/depositos/<int:item>", methods=["GET", "POST"], endpoint="bank_deposit")
def bank_deposit(item):
    if not can_list("depositos_bancarios"):
        abort(403)
    post = request.method == "POST"
    g.inline_save = post and request.form.get("accion") == "guardar" and request.headers.get("Accept") == "application/json"
    doc = None
    if item is not None:
        doc = one("SELECT * FROM depositos_bancarios WHERE id=%s" + (" FOR UPDATE" if post else ""), item)
        if doc is None:
            abort(404)
    lines = rows("""SELECT l.*,t.codigo,t.descripcion AS nombre,c.numero_cheque,c.monto AS monto_cheque,b.nombre AS banco
                    FROM depositos_bancarios_valores l JOIN tipos_pago t ON t.id=l.tipo_pago
                    LEFT JOIN cheques_clientes c ON c.id=l.cheque_cliente
                    LEFT JOIN bancos b ON b.id=c.banco
                    WHERE l.deposito=%s ORDER BY l.linea""", item) if doc else []
    if post:
        action = field("accion")
        actor = g.user["usuario"]
        if doc and request.form.get("version", type=int) != doc["version"]:
            raise ValueError("El depósito cambió. Volvé a abrirlo antes de continuar.")
        if doc and doc["anulado"]:
            raise ValueError("El depósito está anulado.")
        if action == "guardar":
            if doc and doc["aprobado"]:
                raise ValueError("Desaprobá el depósito antes de editarlo.")
            header = {k: field(k) for k in ("fecha", "sucursal", "cuenta_bancaria", "numero_boleta", "comentario")}
            header["fecha"] = date.fromisoformat(required(header["fecha"], "Ingresá la fecha."))
            header["numero_boleta"] = required(header["numero_boleta"], "Ingresá el número de boleta.")
            if len(header["numero_boleta"]) > 40:
                raise ValueError("El número de boleta admite hasta 40 caracteres.")
            if not one("SELECT 1 FROM sucursales WHERE id=%s AND activo FOR SHARE", header["sucursal"]):
                raise ValueError("Seleccioná una sucursal activa.")
            account = required(one("SELECT moneda FROM cuentas_bancarias WHERE id=%s AND activo",
                                   header["cuenta_bancaria"]), "Seleccioná una cuenta bancaria activa.")
            header["moneda"] = account["moneda"]
            header["tasa_cambio"], header["tasa_secundaria"] = receipt_rates(header["moneda"], header["fecha"])
            if not header["tasa_cambio"] or not header["tasa_secundaria"]:
                raise ValueError("Falta una cotización aplicable al depósito.")
            if one("""SELECT 1 FROM depositos_bancarios WHERE cuenta_bancaria=%s
                    AND lower(numero_boleta)=lower(%s) AND NOT anulado AND id IS DISTINCT FROM %s""",
                                               header["cuenta_bancaria"], header["numero_boleta"], item):
                raise ValueError("La boleta " + header["numero_boleta"] + " ya está registrada en otro depósito de esta cuenta bancaria.")
            prepared = prepare_bank_deposit(header, read_bank_deposit_values(), item)
            if doc:
                assignments = ", ".join(f"{key}=%s" for key in header)
                sql(f"""UPDATE depositos_bancarios SET {assignments},version=version+1,
                         editado_en=now(),editado_por=%s WHERE id=%s""", *header.values(), actor, item)
                sql("DELETE FROM depositos_bancarios_valores WHERE deposito=%s", item)
            else:
                item = one("""INSERT INTO depositos_bancarios
                              (empresa_id,fecha,sucursal,cuenta_bancaria,moneda,tasa_cambio,tasa_secundaria,numero_boleta,comentario,creado_por)
                              VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                           g.user.get("empresa"), header["fecha"], header["sucursal"], header["cuenta_bancaria"],
                           header["moneda"], header["tasa_cambio"], header["tasa_secundaria"], header["numero_boleta"],
                           header["comentario"], actor)["id"]
            for line, value in enumerate(prepared, 1):
                sql("""INSERT INTO depositos_bancarios_valores
                       (deposito,linea,tipo_pago,cheque_cliente,comentario,importe) VALUES(%s,%s,%s,%s,%s,%s)""",
                    item, line, value["tipo_pago"], value["cheque_cliente"], value["comentario"], value["importe"])
        else:
            if not doc or action not in ("aprobar", "desaprobar", "anular"):
                abort(400)
            if action == "aprobar" and not (doc.get("numero_boleta") or "").strip():
                raise ValueError("Ingresá el número de boleta.")
            if (action == "aprobar" and doc["aprobado"]) or (action == "desaprobar" and not doc["aprobado"]):
                raise ValueError("El estado actual no permite esta acción.")
            require_approved_to_annul(action, doc["aprobado"])
            prepared = None
            if action == "aprobar":
                prepared = prepare_bank_deposit(doc, [dict(tipo_pago=r["tipo_pago"], cheque_cliente=r["cheque_cliente"],
                                                           comentario=r["comentario"], importe=r["importe"]) for r in lines], item)
                post_bank_deposit_journal(doc, prepared, action)
                move_bank_deposit_cheques(item, "En Cartera", "Depositado", doc["fecha"])
            else:
                if action == "desaprobar" or doc["aprobado"]:
                    move_bank_deposit_cheques(item, "Depositado", "En Cartera")
                if action == "desaprobar" or doc["aprobado"] or financial_accounting_installed():
                    post_bank_deposit_journal(doc, prepared, action)
            mark = {"aprobar": "aprobado", "desaprobar": "desaprobado", "anular": "anulado"}[action]
            sql(f"""UPDATE depositos_bancarios SET aprobado=%s,anulado=%s,version=version+1,
                    {mark}_en=now(),{mark}_por=%s WHERE id=%s""", action == "aprobar",
                action == "anular", actor, item)
        g.db.commit()
        if action == "aprobar":
            flash("Registro aprobado correctamente.", "success")
        else:
            flash({"guardar": "Depósito guardado.", "desaprobar": "Depósito desaprobado.",
                   "anular": "Depósito anulado."}[action], "saved")
        destination = url_for("bank_deposit", item=item, refrescar_listado="depositos_bancarios")
        if g.inline_save:
            return {"url": destination}
        return redirect(destination, code=303)

    editing = doc is None or (not doc["aprobado"] and not doc["anulado"] and request.args.get("editar") == "1")
    header = dict(doc or {}, **(one("SELECT CURRENT_DATE AS fecha") if doc is None else {}))
    accounts, payment_options = bank_deposit_options(doc["cuenta_bancaria"] if doc else None)
    base = journal_currencies(g.user["empresa"], None) or {"dec_secundaria": 2, "secundaria": ""}
    if doc and doc["tasa_secundaria"] is None and base.get("moneda_secundaria"):
        header["tasa_secundaria"] = journal_exchange_rate(g.user["empresa"], base, doc["fecha"])
    audit = {label: (doc or {}).get(key) for key, label in {
        **{k: v for k, v in AUDIT_FIELDS.items() if not k.startswith("inactivado")},
        "aprobado_en": "Fecha de aprobación", "aprobado_por": "Usuario de aprobación",
        "desaprobado_en": "Fecha de desaprobación", "desaprobado_por": "Usuario de desaprobación",
        "anulado_en": "Fecha de anulación", "anulado_por": "Usuario de anulación",
    }.items()}
    total = sum((line["importe"] for line in lines), Decimal(0))
    return render_template("bank_deposit.html", linked_journal=transaction_journal("DB", item) if item else None,
                           item=item, header=header, editing=editing, audit=audit, lines=lines, total=total,
                           accounts=accounts, payment_options=payment_options, branches=option_rows("sucursales"),
                           cheque_options=bank_deposit_cheque_options(item) if editing else [],
                           secondary_precision=base["dec_secundaria"], secondary_code=base["secundaria"])


@app.get("/finanzas/depositos/cheques")
def bank_deposit_cheques():
    security_guard("registros", "depositos_bancarios", "ver", "finanzas")
    if not g.get("bank_deposits"):
        abort(404)
    try:
        issued = date.fromisoformat(request.args.get("fecha", ""))
    except ValueError:
        abort(400)
    account = one("SELECT moneda FROM cuentas_bancarias WHERE id=%s AND activo", request.args.get("cuenta", type=int))
    if account is None:
        abort(404)
    payment = one("""SELECT t.id FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
        WHERE t.activo AND m.nombre='Cheque' AND t.moneda=%s AND t.descripcion ILIKE '%%cliente%%'
        ORDER BY t.codigo, t.id LIMIT 1""", account["moneda"])
    if payment is None:
        response = make_response({"error": "No hay un tipo de pago de cheque de clientes para la moneda de la cuenta."}, 400)
    else:
        cheques = rows("""SELECT c.id,c.numero_cheque,b.nombre AS banco,c.moneda,c.monto,c.nombre_cliente
            FROM cheques_clientes c JOIN bancos b ON b.id=c.banco
            WHERE c.estado='En Cartera' AND c.moneda=%s AND c.fecha_vencimiento<=%s
              AND NOT EXISTS (
                  SELECT 1 FROM depositos_bancarios_valores v JOIN depositos_bancarios d ON d.id=v.deposito
                  WHERE v.cheque_cliente=c.id AND NOT d.anulado AND d.id IS DISTINCT FROM %s::bigint)
            ORDER BY c.fecha_vencimiento,c.numero_cheque,c.id""", account["moneda"], issued, request.args.get("deposito", type=int))
        response = make_response({"tipo_pago": payment["id"], "cheques": [
            {"id": row["id"], "numero": row["numero_cheque"], "banco": row["banco"], "moneda": row["moneda"],
             "monto": str(row["monto"]), "cliente": row["nombre_cliente"] or ""} for row in cheques]})
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/finanzas/depositos/datos")
def bank_deposit_rates():
    security_guard("registros", "depositos_bancarios", "ver", "finanzas")
    if not g.get("bank_deposits"):
        abort(404)
    try:
        issued = date.fromisoformat(request.args.get("fecha", ""))
    except ValueError:
        abort(400)
    account = one("SELECT moneda FROM cuentas_bancarias WHERE id=%s", request.args.get("cuenta", type=int))
    if account is None:
        abort(404)
    rate, secondary = receipt_rates(account["moneda"], issued)
    response = make_response({"tasa": str(rate) if rate else "", "secundaria": str(secondary) if secondary else ""})
    response.headers["Cache-Control"] = "no-store"
    return response


def financial_commission_account(concept):
    """Resolve the configured expense account for a currency exchange commission."""
    record = required(one("""SELECT nombre,cuenta_contable FROM conceptos_financieros
        WHERE id=%s AND activo AND usar_salidas FOR SHARE""", concept),
        "Seleccioná un concepto financiero activo habilitado para salidas.")
    account = required(one("""SELECT id FROM cuentas_contables
        WHERE id=%s AND activo AND imputable AND clase='gasto'""", record["cuenta_contable"]),
        f"Configurá una cuenta de gasto activa e imputable para {record['nombre']}.")
    return account["id"]


@app.get("/finanzas/cambio-divisas", endpoint="currency_exchange_list")
@app.route("/finanzas/cambio-divisas/nuevo", methods=["GET", "POST"], defaults={"item": None}, endpoint="currency_exchange_new")
@app.route("/finanzas/cambio-divisas/<int:item>", methods=["GET", "POST"])
def currency_exchange(item=None):
    administrator()
    if not g.multi_company or not one("SELECT to_regclass('public.cambios_divisas') IS NOT NULL AS ok")["ok"]:
        abort(404)
    company = g.user["empresa"]
    listing_view = request.endpoint == "currency_exchange_list"
    record = one("SELECT * FROM cambios_divisas WHERE empresa=%s AND id=%s" +
                 (" FOR UPDATE" if request.method == "POST" else ""), company, item) if item else None
    if item and not record:
        abort(404)
    editing = not listing_view and (not record or (record["estado"] == "pendiente" and request.args.get("editar") == "1"))
    draft = record or {}
    if not item and not listing_view and request.method == "GET" and (copied := request.args.get("copiar",type=int)):
        draft = required(one("SELECT * FROM cambios_divisas WHERE empresa=%s AND id=%s", company,copied),
                         "Canje a copiar inexistente.")
    if request.method == "POST":
        action = field("accion")
        if record and request.form.get("version",type=int) != record["version"]:
            raise ValueError("El canje cambió. Volvé a abrirlo.")
        if action == "borrar":
            if not record or record["estado"] != "pendiente" or one(
                "SELECT id FROM asientos_contables WHERE empresa_id=%s AND transaccion_origen='CD' AND numero_origen=%s",
                company, item,
            ):
                raise ValueError("Solo se puede borrar un canje pendiente que nunca fue aprobado.")
            sql("SELECT public.validar_fecha_contable(%s,'CD',%s)", company, record["fecha"])
            sql("DELETE FROM cambios_divisas WHERE empresa=%s AND id=%s", company, item)
            g.db.commit()
            flash("Canje borrado.", "saved")
            return redirect(url_for("currency_exchange_list"), code=303)
        if action in ("desaprobar","anular"):
            if not record or record["estado"] == "anulado" or (action == "desaprobar" and record["estado"] != "aprobado"):
                raise ValueError("El estado del canje no permite esta acción.")
            require_approved_to_annul(action, record["estado"] == "aprobado")
            apply_automatic_purchase_journal("CD",item,action,record["fecha"],record["sucursal"])
            state = "pendiente" if action == "desaprobar" else "anulado"
            sql("UPDATE cambios_divisas SET estado=%s,version=version+1 WHERE id=%s", state,item)
            g.db.commit()
            flash("Canje desaprobado." if action == "desaprobar" else "Canje anulado.", "saved")
            return redirect(url_for("currency_exchange",item=item),code=303)
        if action not in ("guardar","aprobar") or (record and record["estado"] != "pendiente") or (action == "aprobar" and not record):
            abort(400)
        if action == "aprobar":
            data = dict(record, entrega=record["forma_entrega"], recibe=record["forma_recibe"],
                        importe_entregado=record["entregado"], importe_recibido=record["recibido"])
        else:
            data = request.form
        currency = required(journal_currencies(company, None), "Configurá ambas monedas contables.")
        pay_ids = [int(data[key]) if data.get(key) else None for key in ("entrega", "recibe")]
        outgoing, incoming = [required(one("""SELECT p.id,p.moneda,p.cuenta_forma_pago,p.descripcion,m.decimales
            FROM tipos_pago p JOIN monedas m ON m.id=p.moneda WHERE p.id=%s AND p.activo AND m.activo""", key),
            "Seleccioná ambas formas de pago activas.") for key in pay_ids]
        if outgoing["moneda"] == incoming["moneda"]:
            raise ValueError("Seleccioná formas de pago de monedas distintas.")
        issued = record["fecha"] if action == "aprobar" else date.fromisoformat(data.get("fecha") or "")
        branch = required(one("SELECT id FROM sucursales WHERE empresa=%s AND id=%s AND activo",
                              company, data.get("sucursal")), "Seleccioná una sucursal activa.")["id"]
        sent = money(str(data.get("importe_entregado") or ""), outgoing["decimales"])
        received = money(str(data.get("importe_recibido") or ""), incoming["decimales"])
        if min(sent, received) <= 0:
            raise ValueError("Ingresá importes positivos en ambas monedas.")
        if action == "guardar" and (request.form.get("moneda_entrega", type=int), request.form.get("moneda_recibe", type=int)) != (outgoing["moneda"], incoming["moneda"]):
            raise ValueError("Las formas de pago deben coincidir con las monedas seleccionadas.")
        rate, secondary, value = exchange_valuation(company, currency, issued, outgoing["moneda"],
                                                    incoming["moneda"], sent, received)
        fee = money(str(data.get("comision") or "") or "0", outgoing["decimales"])
        concept = int(data["concepto"]) if data.get("concepto") else None
        if fee < 0 or (fee > 0) != bool(concept):
            raise ValueError("Ingresá el importe y el concepto de la comisión juntos.")
        if action == "guardar":
            values = (issued,branch,*pay_ids,outgoing["moneda"],incoming["moneda"],sent,received,
                      value,fee,concept,field("referencia"))
            if item:
                sql("""UPDATE cambios_divisas SET (fecha,sucursal,forma_entrega,forma_recibe,
                    moneda_entrega,moneda_recibe,entregado,recibido,valor_local,comision,concepto,referencia)
                    = (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s),version=version+1 WHERE id=%s""", *values,item)
            else:
                item = one("""INSERT INTO cambios_divisas(empresa,fecha,sucursal,forma_entrega,forma_recibe,
                    moneda_entrega,moneda_recibe,entregado,recibido,valor_local,comision,concepto,referencia,creado_por)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    company,*values,g.user["usuario"])["id"]
            sql("UPDATE cambios_divisas SET tasa_local=%s,tasa_secundaria=%s WHERE id=%s",rate,secondary,item)
            g.db.commit()
            flash("Canje guardado.", "saved")
            return redirect(url_for("currency_exchange",item=item),code=303)
        if (outgoing["moneda"],incoming["moneda"]) != (record["moneda_entrega"],record["moneda_recibe"]):
            raise ValueError("Cambió la moneda de una forma de pago. Editá el canje antes de aprobar.")
        debit = validate_purchase_account(incoming["cuenta_forma_pago"], incoming["descripcion"])
        credit = validate_purchase_account(outgoing["cuenta_forma_pago"], outgoing["descripcion"])
        if debit == credit:
            raise ValueError("Las formas de pago deben tener cuentas distintas.")
        entries = [purchase_posting_line(debit, sent, "Divisa recibida"),
                   purchase_posting_line(credit, -sent-fee, "Divisa entregada y comisión")]
        if fee:
            entries.append(purchase_posting_line(financial_commission_account(concept), fee, "Comisión bancaria"))
        apply_automatic_purchase_journal("CD", item, "aprobar", issued, branch, outgoing["moneda"],
                                         entries, currency, rate, secondary, description="Cambio de divisas")
        if "tasa_local" in record:
            sql("UPDATE cambios_divisas SET tasa_local=%s,tasa_secundaria=%s,valor_local=%s WHERE id=%s", rate,secondary,value,item)
        sql("UPDATE cambios_divisas SET estado='aprobado',version=version+1 WHERE id=%s",item)
        g.db.commit()
        flash("Registro aprobado correctamente.", "success")
        return redirect(url_for("currency_exchange", item=item), code=303)
    accounting = journal_currencies(company,None) or {}
    journal = one("""SELECT id,tasa_origen,tasa_secundaria FROM asientos_contables
        WHERE empresa_id=%s AND transaccion_origen='CD' AND numero_origen=%s""",company,item) if item else None
    secondary = (draft.get("tasa_secundaria") or (journal or {}).get("tasa_secundaria")
                 or (journal_exchange_rate(company,accounting,draft.get("fecha") or date.today())
                     if accounting and (not record or record["estado"]=="pendiente") else None))
    return render_template("currency_exchange.html", accounting=accounting,
        display_exchange_rate=display_exchange_rate, secondary=secondary, currencies=company_currencies(), local_rate=draft.get("tasa_local") or (journal or {}).get("tasa_origen"), today=date.today(), listing_view=listing_view, editing=editing, item=item, draft=draft, record=record,
        journal=journal, branches=option_rows("sucursales"),
        payments=rows("""SELECT p.id,p.descripcion || ' · ' || m.codigo AS nombre,m.decimales,p.moneda FROM tipos_pago p
                         JOIN monedas m ON m.id=p.moneda WHERE p.activo AND m.activo ORDER BY nombre"""),
        concepts=rows("SELECT id,nombre FROM conceptos_financieros WHERE activo AND usar_salidas ORDER BY nombre"),
        exchanges=rows("""SELECT c.*, e.codigo AS moneda_entregada,r.codigo AS moneda_recibida,e.decimales AS dec_entrega,r.decimales AS dec_recibe,j.id AS asiento
            FROM cambios_divisas c JOIN monedas e ON e.id=c.moneda_entrega JOIN monedas r ON r.id=c.moneda_recibe
            LEFT JOIN asientos_contables j ON j.empresa_id=c.empresa AND j.transaccion_origen='CD' AND j.numero_origen=c.id
            WHERE c.empresa=%s ORDER BY c.id DESC """, company))


@app.cli.command("actualizar-cambio-divisas")
def update_currency_exchange():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_cambio_divisas.sql").read_text(encoding="utf-8"))
    click.echo("Cambio de Divisas instalado.")

@app.cli.command("actualizar-politica-tasas")
def update_exchange_policy():
    with connection() as db:
        db.execute("ALTER TABLE public.opciones ADD COLUMN IF NOT EXISTS exigir_tasa_diaria boolean NOT NULL DEFAULT false")
    click.echo("Política de cotización instalada en Opciones → Finanzas.")


@app.get("/inicio/fondo.png")
def home_image():
    if one("SELECT to_regclass('public.fondo_inicio') IS NOT NULL AS listo")["listo"]:
        image = one("SELECT png FROM public.fondo_inicio WHERE unico")
        if image:
            return image["png"], 200, {"Content-Type": "image/png", "Cache-Control": "private, no-store"}
    return redirect(url_for("static", filename="colossus-inicio.png", v="2"))


@app.route("/administracion-general/fondo-inicio", methods=["GET", "POST"])
def general_home_image():
    installed = one("SELECT to_regclass('public.fondo_inicio') IS NOT NULL AS listo")["listo"]
    error = None
    if request.method == "POST" and installed:
        upload = request.files.get("png")
        try:
            if not upload:
                raise ValueError("Seleccioná un archivo PNG.")
            data = upload.stream.read(8 * 1024 * 1024 + 1)
            if len(data) > 8 * 1024 * 1024:
                raise ValueError("El PNG debe pesar hasta 8 MB.")
            with Image.open(BytesIO(data), formats=["PNG"]) as image:
                if image.width * image.height > 16_000_000:
                    raise ValueError("La imagen debe tener hasta 16 megapíxeles.")
                image.verify()
            sql("""INSERT INTO public.fondo_inicio(unico,png) VALUES(true,%s)
                   ON CONFLICT(unico) DO UPDATE SET png=excluded.png""", data)
            g.db.commit()
            return redirect(url_for("general_home_image", guardado=1), code=303)
        except (ValueError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
            error = str(exc) if isinstance(exc, ValueError) else "Seleccioná un PNG válido."
    return render_template("general_home_image.html", installed=installed, error=error)


@app.cli.command("actualizar-fondo-inicio")
def update_home_image():
    admin_dsn = os.environ.get("DATABASE_URL_ADMIN")
    if not admin_dsn:
        raise click.ClickException("Configurá DATABASE_URL_ADMIN.")
    with psycopg.connect(admin_dsn) as admin:
        admin_role = admin.execute("SELECT current_user").fetchone()[0]
    with connection() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS public.fondo_inicio (
            unico boolean PRIMARY KEY CHECK (unico), png bytea NOT NULL)""")
        db.execute("GRANT SELECT ON public.fondo_inicio TO nawa_operativo")
        db.execute(psycopg.sql.SQL("GRANT SELECT, INSERT, UPDATE ON public.fondo_inicio TO {}")
                   .format(psycopg.sql.Identifier(admin_role)))
        db.execute("INSERT INTO public.fondo_inicio VALUES(true,%s) ON CONFLICT DO NOTHING",
                   (Path(app.static_folder, "colossus-inicio.png").read_bytes(),))
    click.echo("Fondo de inicio instalado.")

SALES_COST_CRITERIA = {"sucursal": "Por sucursal", "canal": "Por canal",
                       "respaldo": "Canal con respaldo de sucursal"}


def sales_channels_installed():
    return bool(g.get("multi_company") and one(
        "SELECT to_regclass('public.canales_venta') IS NOT NULL AS existe")["existe"])


def sales_channel_options():
    return rows("SELECT id,codigo || ' · ' || nombre AS nombre FROM canales_venta WHERE activo ORDER BY codigo") if sales_channels_installed() else []


def sales_channel_config():
    return (one("SELECT canal_venta,criterio_ceco_ventas FROM opciones WHERE empresa_id=%s",
                g.user["empresa"]) or {}) if sales_channels_installed() else {}


def validate_sales_channel(channel):
    required(one("SELECT id FROM canales_venta WHERE id=%s AND activo", channel), "Seleccioná un canal activo.")


def resolve_sale_cost_center(branch, channel):
    criterion = sales_channel_config().get("criterio_ceco_ventas", "respaldo")
    if criterion != "sucursal" and channel:
        channel_center = one("SELECT ceco_costo_ventas FROM canales_venta WHERE id=%s", channel)
        if channel_center and channel_center["ceco_costo_ventas"] is not None:
            return channel_center["ceco_costo_ventas"]
    if criterion == "canal":
        return None
    branch_center = one("SELECT ceco_costo_ventas FROM sucursales WHERE id=%s", branch)
    return branch_center["ceco_costo_ventas"] if branch_center else None


def default_sales_channel(branch):
    workstation = g.get("box")
    record = one("""SELECT coalesce(canal_pc.id,canal_suc.id,canal_op.id) AS canal
        FROM sucursales s
        LEFT JOIN opciones o ON o.empresa_id=s.empresa
        LEFT JOIN cajas c ON c.id=%s
        LEFT JOIN computadoras pc ON pc.id=c.computadora
        LEFT JOIN canales_venta canal_pc ON canal_pc.id=pc.canal_venta AND canal_pc.activo
        LEFT JOIN canales_venta canal_suc ON canal_suc.id=s.canal_venta AND canal_suc.activo
        LEFT JOIN canales_venta canal_op ON canal_op.id=o.canal_venta AND canal_op.activo
        WHERE s.id=%s""", workstation["id"] if workstation else None, branch)
    return record["canal"] if record else None


@app.cli.command("actualizar-canales-venta")
def update_sales_channels():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_canales_venta.sql").read_text(encoding="utf-8"))

def sale_cheques_installed():
    return one("""SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='documento_pagos' AND column_name='cheque_cliente') AS listo""")["listo"]


@app.get("/ventas/cheques-disponibles")
def sale_cheque_choices():
    if not (can_list("ventas") or can_list("pos")) or not can_list("cheques_clientes") or not sale_cheques_installed():
        abort(403)
    choices = rows("""SELECT c.id,c.numero_cheque,c.monto::text AS monto
        FROM cheques_clientes c WHERE c.cliente=%s AND c.moneda=%s
          AND c.estado='Registrado'
          AND NOT EXISTS (SELECT 1 FROM documento_pagos p WHERE p.cheque_cliente=c.id
                          AND p.documento IS DISTINCT FROM %s)""" + finance_cheque_exclusion("cheque_cliente") + """
        ORDER BY c.numero_cheque,c.id""", request.args.get("cliente",type=int),request.args.get("moneda",type=int),
        request.args.get("factura",type=int))
    return {"cheques":choices}


@app.post("/ventas/cheques-clientes")
def create_sale_client_cheque():
    """Alta rápida de cheque de cliente desde factura POS / venta contado."""
    g.inline_save = True
    if not (can_list("ventas") or can_list("pos")) or not can_list("cheques_clientes") or not sale_cheques_installed():
        abort(403)
    client_id = request.form.get("cliente", type=int)
    currency_id = request.form.get("moneda", type=int)
    bank_id = request.form.get("banco", type=int)
    number = (request.form.get("numero_cheque") or "").strip()
    account = (request.form.get("cuenta_bancaria") or "").strip()
    kind = "Al día"
    issued = (request.form.get("fecha_emision") or "").strip()
    issuer = (request.form.get("nombre_emisor") or "").strip()
    amount_raw = request.form.get("monto")
    occasional_id = occasional_sale_customer()
    if not client_id or (occasional_id and client_id == occasional_id):
        raise ValueError("No se permiten pagos con cheque para Consumidor final.")
    client = required(one("SELECT id,nombre FROM clientes WHERE id=%s AND activo", client_id),
                      "Seleccioná el cliente de la factura.")
    if re.search(r"(?i)^consumidor\s*final\b", (client["nombre"] or "").strip()):
        raise ValueError("No se permiten pagos con cheque para Consumidor final.")
    currency = required(one("SELECT id,codigo,decimales FROM monedas WHERE id=%s AND activo", currency_id),
                        "Seleccioná la moneda de la factura.")
    required(one("SELECT id FROM bancos WHERE id=%s AND activo", bank_id), "Seleccioná un banco activo.")
    required(number, "Ingresá el número de cheque.")
    required(account, "Ingresá la cuenta bancaria que figura en el cheque.")
    try:
        issued_date = date.fromisoformat(issued) if issued else date.today()
    except ValueError as error:
        raise ValueError("Ingresá una fecha de emisión válida.") from error
    amount = money(amount_raw, currency["decimales"])
    if not amount or amount <= 0:
        raise ValueError("Ingresá el monto del cheque.")
    if not issuer:
        issuer = client["nombre"]
    row = one("""INSERT INTO cheques_clientes(
            empresa_id,numero_cheque,banco,cuenta_bancaria,tipo_cheque,fecha_emision,fecha_vencimiento,
            moneda,monto,cliente,nombre_cliente,nombre_emisor,estado,creado_en,creado_por)
        VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'Registrado',now(),%s)
        RETURNING id,numero_cheque,monto::text AS monto""",
              g.user.get("empresa"), number, bank_id, account, kind, issued_date,
              issued_date, currency_id, amount,
              client["id"], client["nombre"], issuer, g.user["usuario"])
    g.db.commit()
    return {"id": row["id"], "numero_cheque": row["numero_cheque"], "monto": row["monto"]}


@app.cli.command("actualizar-cheques-ventas")
def update_sale_cheques():
    with connection() as db:
        db.execute("""ALTER TABLE public.documento_pagos
            ADD COLUMN IF NOT EXISTS cheque_cliente bigint REFERENCES public.cheques_clientes(id);
            CREATE UNIQUE INDEX IF NOT EXISTS documento_pagos_cheque_cliente
            ON public.documento_pagos(cheque_cliente) WHERE cheque_cliente IS NOT NULL""")
    click.echo("Selección de cheques en ventas instalada.")


@app.cli.command("actualizar-tipos-pago-pos")
def update_payment_types_pos():
    """Agrega la opción Mostrar en factura POS a Tipos de Pago."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_tipos_pago_pos.sql").read_text(encoding="utf-8"))
    click.echo("Tipos de Pago: opción Mostrar en factura POS instalada.")

def transition_sale_cheques(item, expected, target):
    if not sale_cheques_installed():
        return
    for cheque in rows("""SELECT c.id,c.numero_cheque,c.estado FROM cheques_clientes c
        JOIN documento_pagos p ON p.cheque_cliente=c.id WHERE p.documento=%s
        ORDER BY c.id FOR UPDATE OF c""", item):
        if cheque["estado"] != expected:
            if expected == "En Cartera":
                raise ValueError(f"El cheque N.º {cheque['numero_cheque']} ya figura {cheque['estado']}. "
                                 "No se puede revertir una factura con cheques que cambiaron de estado.")
            raise ValueError(f"El cheque N.º {cheque['numero_cheque']} debe estar en estado {expected}.")
        sql("UPDATE cheques_clientes SET estado=%s WHERE id=%s", target, cheque["id"])


@app.post("/ventas/<int:item>/estado")
def sale_state(item):
    administrator()
    action = field("accion")
    if action not in ("desaprobar", "anular"):
        abort(400)
    doc = required(one("SELECT * FROM documentos WHERE id=%s AND tipo='Venta' FOR UPDATE", item),
                   "Factura de venta inexistente.")
    if not doc["aprobado"] or doc["anulado"] or request.form.get("version",type=int) != doc["version_compra"]:
        raise ValueError("La factura cambió o no está aprobada.")
    if action == "desaprobar" and not sale_can_disapprove_sifen(doc):
        raise ValueError("Solo se puede desaprobar una factura electrónica con estado SIFEN Pendiente o Error.")
    if (action == "anular" and doc.get("sifen_cdc")) or one("SELECT 1 FROM documentos WHERE origen=%s AND NOT anulado", item):
        raise ValueError("La factura tiene un CDC o documentos derivados. Revisá sus vínculos antes de revertirla.")
    if one("SELECT 1 FROM documentos_stock WHERE factura_venta=%s AND NOT anulado", item):
        raise ValueError("La factura tiene una salida de stock vinculada. Revertí o anulá esas salidas primero.")
    if receipt_multi_installed() and one("SELECT r.id FROM recibos_venta r WHERE r.estado='aprobado' AND (r.factura=%s OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.aplicaciones) a WHERE (a->>'factura')::bigint=%s))", item,item):
        raise ValueError("Revertí primero los recibos aprobados de la factura.")
    transition_sale_cheques(item, "En Cartera", "Registrado")
    transition_sale_vales(item, "Canjeado", "Emitido")
    if g.get("manual_journals"):
        apply_automatic_purchase_journal("FV", item, action, doc["emision"], doc["sucursal"])
        if sales_posting_installed():
            apply_automatic_purchase_journal("CV", item, action, doc["emision"], doc["sucursal"])
    reverse_credit_movements(item, f"Factura de venta #{item} · {action.capitalize()}", "Factura de venta")
    if action == "anular" and sale_cheques_installed():
        sql("UPDATE documento_pagos SET cheque_cliente=NULL WHERE documento=%s", item)
    if action == "anular" and vales_schema_installed():
        sql("UPDATE documento_pagos SET vale=NULL WHERE documento=%s", item)
    mark_sale_journal_generated(item, False)
    stamp = "anulado" if action == "anular" else "desaprobado"
    sql(f"""UPDATE documentos SET aprobado=false,anulado=%s,version_compra=version_compra+1,
        compra_{stamp}_en=now(),compra_{stamp}_por=%s WHERE id=%s""",
        action == "anular", g.user["id"], item)
    g.db.commit()
    flash("Factura desaprobada correctamente." if action == "desaprobar" else "Factura anulada correctamente.",
          "disapproved" if action == "desaprobar" else "annulled")
    return redirect(url_for("document_view", item=item, refrescar_listado="ventas"), code=303)

def sale_benefit_installed():
    return one("""SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                  AND table_name='documentos' AND column_name='cebe_costo_ventas') AS existe""")["existe"]


def sale_benefit_from_center(center):
    if center and g.get("default_profit_center"):
        row = one("SELECT beneficio_predeterminado FROM centros_costos WHERE id=%s",center)
        return row["beneficio_predeterminado"] if row else None
    return None


def sale_benefit_name(benefit):
    if benefit:
        row = one("SELECT codigo || ' · ' || nombre AS nombre FROM centros_beneficios WHERE id=%s",benefit)
        return row["nombre"] if row else None
    return None


@app.cli.command("actualizar-cebe-ventas")
def update_sale_benefit():
    with connection() as db:
        db.execute("""ALTER TABLE public.documentos ADD COLUMN IF NOT EXISTS cebe_costo_ventas
                      bigint REFERENCES public.centros_beneficios(id)""")

def sale_benefit_options(branch):
    return rows("""SELECT c.id,c.codigo || ' · ' || c.nombre AS nombre FROM centros_beneficios c
        WHERE c.activo AND c.imputable AND (%s='empresa' OR EXISTS (
            SELECT 1 FROM centros_beneficios_sucursales a WHERE a.centro=c.id AND a.sucursal=%s))
        ORDER BY c.codigo,c.id""", center_settings()["alcance_beneficios"], branch)

def transaction_journal(origin, item):
    if not can_list("asientos_contables"):
        return None
    return one("""SELECT id FROM asientos_contables
        WHERE empresa_id=%s AND transaccion_origen=%s AND numero_origen=%s""",
        g.user["empresa"], origin, item)


def sales_receipts_installed():
    return bool(g.get("multi_company") and one(
        "SELECT to_regclass('public.recibos_venta') IS NOT NULL AS listo")["listo"])


@app.cli.command("actualizar-recibos-venta")
def update_sales_receipts():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_recibos_venta.sql").read_text(encoding="utf-8"))


def voucher_company_print(branch_id):
    company = required(one("""SELECT e.nombre,e.comercial,e.ruc,e.direccion,e.telefono,e.correo,e.logo_url,
            e.logo_imagen,s.nombre AS sucursal_nombre,s.codigo AS sucursal_codigo
            FROM sucursales s JOIN empresas e ON e.id=s.empresa WHERE s.id=%s""", branch_id),
                       "Sucursal inexistente.")
    logo = None
    if company["logo_imagen"]:
        logo = "data:image/png;base64," + b64encode(company["logo_imagen"]).decode("ascii")
    elif company["logo_url"]:
        logo = company["logo_url"]
    company["logo"] = logo
    return company


def voucher_application_lines(applications, moved_key):
    lines = []
    for raw in applications or []:
        precision = int(raw.get("decimales") or 0)
        lines.append({
            "numero": raw.get("numero") or "—",
            "cuota": raw.get("cuota"),
            "vencimiento": raw.get("vencimiento") or "—",
            "moneda": raw.get("moneda") or "",
            "saldo": app.jinja_env.filters["decimal_places"](Decimal(raw.get("saldo") or 0), precision),
            "aplicado": app.jinja_env.filters["decimal_places"](Decimal(raw.get("aplicado") or 0), precision),
            "movido": app.jinja_env.filters["decimal_places"](Decimal(raw.get(moved_key) or 0), precision),
        })
    return lines


def voucher_payment_print_lines(payments, cheque_table):
    payments = list(payments or [])
    type_ids = sorted({int(p["tipo_pago"]) for p in payments if p.get("tipo_pago")})
    names = {row["id"]: row["descripcion"] for row in rows(
        "SELECT id,descripcion FROM tipos_pago WHERE id=ANY(%s)", type_ids)} if type_ids else {}
    cheque_ids = sorted({int(p["cheque"]) for p in payments if p.get("cheque")})
    cheques = {}
    if cheque_ids:
        if cheque_table == "cheques_clientes":
            cheques = {row["id"]: row["numero_cheque"] for row in rows(
                "SELECT id,numero_cheque FROM cheques_clientes WHERE id=ANY(%s)", cheque_ids)}
        else:
            cheques = {row["id"]: row["numero_cheque"] for row in rows(
                "SELECT id,numero_cheque FROM cheques_propios WHERE id=ANY(%s)", cheque_ids)}
    lines = []
    for payment in payments:
        detail = (payment.get("referencia") or "").strip()
        cheque = payment.get("cheque")
        if cheque and cheques.get(int(cheque)):
            number = f"Cheque Nro. {cheques[int(cheque)]}"
            detail = f"{detail} · {number}" if detail and number not in detail else (detail or number)
        lines.append({
            "nombre": names.get(int(payment["tipo_pago"]), "Pago") if payment.get("tipo_pago") else "Pago",
            "detalle": detail,
            "importe": payment.get("importe") or "0",
        })
    return lines


@app.get("/ventas/recibos")
def sales_receipts():
    administrator()
    if not sales_receipts_installed():
        abort(404)
    records = rows("""SELECT r.*,c.nombre cliente_nombre,m.codigo moneda_codigo FROM recibos_venta r
        JOIN clientes c ON c.id=r.cliente JOIN monedas m ON m.id=r.moneda
        WHERE r.empresa_id=%s ORDER BY r.id DESC""", g.user["empresa"])
    return render_template("sales_receipts.html", records=records)


def supplier_payments_installed():
    if not g.get("multi_company"):
        return False
    if "supplier_payments_installed" not in g:
        g.supplier_payments_installed = one(
            "SELECT to_regclass('public.pagos_proveedores') IS NOT NULL AS listo")["listo"]
    return g.supplier_payments_installed


@app.cli.command("actualizar-pagos-proveedores")
def update_supplier_payment_schema():
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_pagos_proveedores.sql").read_text(encoding="utf-8"))
    click.echo("Pagos a Proveedores habilitado.")


def supplier_paid_expression(quota=False):
    quota_filter = "AND (a->>'cuota')::integer=v.numero_cuota" if quota else ""
    return f"""coalesce((SELECT sum((a->>'aplicado')::numeric)
        FROM pagos_proveedores p CROSS JOIN LATERAL jsonb_array_elements(p.aplicaciones) a
        WHERE p.empresa_id=public.nawa_empresa() AND p.proveedor=d.proveedor AND p.estado='aprobado' AND (a->>'factura')::bigint=d.id
        {quota_filter}),0)"""


def supplier_invoice_rows(supplier, issued):
    result = []
    invoices = rows(f"""SELECT d.*, m.codigo, m.decimales, {purchase_balance_expression()} AS pendiente
        FROM documentos d JOIN monedas m ON m.id=d.moneda
        WHERE d.tipo='Compra' AND d.tipo_compra='Factura' AND d.proveedor=%s
          AND d.aprobado AND NOT d.anulado AND d.emision<=%s
          AND d.condicion IN ('Crédito','Cuotas') ORDER BY d.emision,d.id""", supplier, issued)
    for invoice in invoices:
        remaining = invoice["pendiente"]
        if remaining <= 0:
            continue
        common = dict(factura=invoice["id"], numero=invoice["numero_legal"] or str(invoice["id"]),
                      moneda=invoice["codigo"], moneda_id=invoice["moneda"], decimales=invoice["decimales"])
        if invoice["condicion"] == "Crédito":
            result.append(dict(common, cuota=None, saldo=str(remaining),
                               vencimiento=str(invoice["vencimiento"] or invoice["emision"])))
            continue
        schedule = rows(f"""SELECT v.*, greatest(0,v.importe-{supplier_paid_expression(quota=True)}) AS pendiente
            FROM documento_vencimientos v JOIN documentos d ON d.id=v.documento
            WHERE d.id=%s ORDER BY v.vencimiento,v.numero_cuota""", invoice["id"])
        offset = max(Decimal(0), sum(q["pendiente"] for q in schedule) - remaining)
        for quota in schedule:
            credit = min(offset, quota["pendiente"])
            offset -= credit
            balance = quota["pendiente"] - credit
            if balance <= 0:
                continue
            result.append(dict(common, cuota=quota["numero_cuota"], saldo=str(balance),
                               vencimiento=str(quota["vencimiento"])))
            if quota["vencimiento"] > issued:
                break
    return result


def validate_supplier_payment_methods(payments, currency, supplier, issued):
    methods = []
    for payment in payments:
        info = required(one("""SELECT t.cuenta_forma_pago,t.descripcion,m.nombre AS medio
            FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
            WHERE t.id=%s AND t.moneda=%s AND t.activo AND m.activo  """,
            payment["tipo_pago"], currency), "Seleccioná formas de pago activas de la moneda del pago.")
        if info["medio"] in ("Tarjeta de crédito", "Tarjeta de débito", "Transferencia") and not payment["referencia"]:
            raise ValueError(f"Completá la referencia de {info['descripcion']}.")
        cheque = payment.get("cheque")
        if (info["medio"] == "Cheque") != bool(cheque):
            raise ValueError("Seleccioná un cheque propio para cada forma de pago Cheque.")
        if cheque:
            record = required(one("""SELECT numero_cheque FROM cheques_propios
                WHERE id=%s AND empresa_id=%s AND proveedor=%s AND moneda=%s AND monto=%s
                  AND estado='En Chequera' AND (fecha_emision IS NULL OR fecha_emision<=%s) FOR UPDATE""",
                cheque,g.user["empresa"],supplier,currency,Decimal(payment["importe"]),issued),
                "El cheque propio debe estar En Chequera y coincidir con el proveedor, moneda e importe.")
            if finance_cheques_installed() and one("SELECT 1 FROM movimiento_financiero_pagos WHERE cheque_propio=%s",cheque):
                raise ValueError("El cheque propio ya está vinculado a un movimiento financiero.")
            payment["referencia"] = f"Cheque Nro. {record['numero_cheque']}"
        methods.append((payment, info))
    return methods


@app.get("/finanzas/pagos-proveedores")
def supplier_payments():
    security_guard("registros","pagos_proveedores","ver","finanzas")
    if not supplier_payments_installed():
        abort(404)
    scope = security_visibility("pagos_proveedores","finanzas")
    records = rows("""SELECT r.*,c.nombre proveedor_nombre,m.codigo moneda_codigo FROM pagos_proveedores r
        JOIN proveedores c ON c.id=r.proveedor JOIN monedas m ON m.id=r.moneda
        WHERE r.empresa_id=%s AND (%s='todos' OR (%s='sucursal' AND r.sucursal=%s)
          OR (%s='usuario' AND r.creado_por=%s)) ORDER BY r.id DESC""",
        g.user["empresa"],scope,scope,g.user["sucursal"],scope,g.user["usuario"])
    return render_template("supplier_payments.html", records=records)


def supplier_payment_rates(currency_id, issued):
    company = g.user["empresa"]
    config = required(journal_currencies(company,None),"Configurá las monedas contables.")
    secondary = journal_exchange_rate(company,config,issued)
    if currency_id == config["moneda_principal"]:
        rate = Decimal(1)
    elif currency_id == config["moneda_secundaria"]:
        rate = secondary
    else:
        quote = invoice_exchange_rates(company,config["moneda_principal"],"Compra",issued).get(currency_id)
        rate = normalized_invoice_rate(quote["tasa"],quote["para_convertir"]) if quote else None
    return rate,secondary


@app.get("/finanzas/pagos-proveedores/datos")
def supplier_payment_data():
    security_guard("registros","pagos_proveedores","ver","finanzas")
    if not supplier_payments_installed():
        abort(404)
    try:
        issued = date.fromisoformat(request.args.get("fecha", ""))
    except ValueError:
        abort(400)
    supplier = request.args.get("proveedor",type=int)
    currency = request.args.get("moneda",type=int)
    rate,secondary = supplier_payment_rates(currency,issued)
    invoices = supplier_invoice_rows(supplier,issued)
    conversions = {}
    if rate:
        for origin in {row["moneda_id"] for row in invoices}:
            invoice_rate = rate if origin == currency else supplier_payment_rates(origin,issued)[0]
            if invoice_rate:
                conversions[origin] = str(invoice_rate/rate)
    cheques = rows("""SELECT c.id,c.numero_cheque,c.monto::text AS monto
        FROM cheques_propios c
        LEFT JOIN pagos_proveedores_cheques pc ON pc.cheque=c.id
        WHERE c.empresa_id=%s AND c.proveedor=%s AND c.moneda=%s
          AND c.estado='En Chequera' AND c.monto>0
          AND (c.fecha_emision IS NULL OR c.fecha_emision<=%s)
          AND (pc.cheque IS NULL OR pc.pago=%s)""" + finance_cheque_exclusion("cheque_propio") + """
        ORDER BY c.numero_cheque,c.id""", g.user["empresa"],supplier,currency,issued,
        request.args.get("recibo",type=int))
    return {"facturas":invoices,"cheques":cheques,"conversiones":conversions,
            "tasa":str(rate) if rate else "", "secundaria":str(secondary) if secondary else ""}


@app.route("/finanzas/pagos-proveedores/nuevo", defaults={"item":None}, methods=["GET","POST"])
@app.route("/finanzas/pagos-proveedores/<int:item>", methods=["GET","POST"])
def supplier_payment(item):
    security_guard("registros","pagos_proveedores","ver","finanzas")
    if not supplier_payments_installed():
        abort(404, description="Ejecutá actualizar-pagos-proveedores.")
    company = g.user["empresa"]
    posting = request.method == "POST"
    receipt = one("SELECT * FROM pagos_proveedores WHERE empresa_id=%s AND id=%s"+
                  (" FOR UPDATE" if posting else ""),company,item) if item else None
    scope = security_visibility("pagos_proveedores","finanzas")
    def visible(record):
        return record and (scope == "todos" or
            (scope == "sucursal" and g.user["sucursal"] is not None and record["sucursal"] == g.user["sucursal"]) or
            (scope == "usuario" and record["creado_por"] == g.user["usuario"]))

    if item and not visible(receipt):
        abort(404)
    if posting:
        action = field("accion")
        permission = ("editar" if item else "crear") if action == "guardar" else action
        security_guard("registros","pagos_proveedores",permission,"finanzas")
        actor = g.user["usuario"]
        if receipt and request.form.get("version",type=int) != receipt["version"]:
            raise ValueError("El pago cambió. Volvé a abrirlo.")
        if action == "guardar" and (not receipt or receipt["estado"]=="pendiente"):
            item = save_supplier_payment(receipt,actor)
        elif receipt and action in ("aprobar","desaprobar","anular","borrar"):
            if action == "borrar" and receipt["estado"]=="pendiente" and not one(
                "SELECT 1 FROM asientos_contables WHERE empresa_id=%s AND transaccion_origen='PP' AND numero_origen=%s",
                company,item):
                sql("DELETE FROM pagos_proveedores WHERE id=%s",item)
                g.db.commit()
                return redirect(url_for("supplier_payments"),code=303)
            change_supplier_payment_state(receipt,action,actor)
        else:
            abort(400)
        g.db.commit()
        flash({"guardar":"Pago guardado.","aprobar":"Pago aprobado.","desaprobar":"Pago desaprobado.",
               "anular":"Pago anulado."}[action], {"aprobar":"success","desaprobar":"disapproved",
               "anular":"annulled"}.get(action,"saved"))
        return redirect(url_for("supplier_payment",item=item),code=303)
    if not item or request.args.get("editar") == "1":
        security_guard("registros","pagos_proveedores","editar" if item else "crear","finanzas")
    clock = one("SELECT current_date AS fecha, localtime(0)::text AS hora")
    base = required(journal_currencies(company,None),"Configurá las monedas contables.")
    draft = dict(receipt or {},hora=receipt["creado_en"].strftime("%H:%M:%S") if receipt else clock["hora"])
    if not receipt:
        draft.update(fecha=clock["fecha"],sucursal=g.user["sucursal"],moneda=base["moneda_principal"],pagador=g.user["usuario"])
        if copied := request.args.get("copiar",type=int):
            source = required(one("SELECT proveedor,referencia,sucursal,creado_por FROM pagos_proveedores WHERE empresa_id=%s AND id=%s",company,copied),
                              "Pago inexistente.")
            if not visible(source):
                abort(404)
            draft.update(proveedor=source["proveedor"],referencia=source["referencia"])
    currencies = company_currencies()
    payment_precision = next((row["decimales"] for row in currencies if row["id"] == draft["moneda"]),0)
    applied = sum((Decimal(line["pagado"]) for line in draft.get("aplicaciones") or []),Decimal(0))
    paid = draft.get("importe",Decimal(0))
    payment_types = rows("""SELECT t.id,t.descripcion AS nombre,t.moneda,m.nombre AS medio,
            t.activo AND m.activo AS activo FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
            ORDER BY t.descripcion""")
    return render_template("supplier_payment.html",item=item,d=draft,
        secondary_precision=base["dec_secundaria"], payment_precision=payment_precision,
        totals={key: app.jinja_env.filters["decimal_places"](value,payment_precision) for key,value in
                dict(aplicado=applied,recibido=paid,diferencia=paid-applied).items()},
        payment_names={row["id"]:row["nombre"] for row in payment_types},
        editing=not item or (receipt["estado"]=="pendiente" and request.args.get("editar")=="1"),
        branches=option_rows("sucursales"),currencies=currencies,
        suppliers=rows("SELECT id,nombre,documento FROM proveedores WHERE activo OR id=%s ORDER BY nombre",draft.get("proveedor")),
        payments=[row for row in payment_types if row["activo"]],
        journal=transaction_journal("PP",item) if item else None)


@app.get("/finanzas/pagos-proveedores/<int:item>/imprimir")
def supplier_payment_print(item):
    security_guard("registros", "pagos_proveedores", "ver", "finanzas")
    if not supplier_payments_installed():
        abort(404, description="Ejecutá actualizar-pagos-proveedores.")
    company = g.user["empresa"]
    receipt = required(one("""SELECT p.*,v.nombre AS proveedor_nombre,v.documento AS proveedor_documento,
            m.codigo AS moneda_codigo,m.decimales AS moneda_decimales
            FROM pagos_proveedores p JOIN proveedores v ON v.id=p.proveedor JOIN monedas m ON m.id=p.moneda
            WHERE p.empresa_id=%s AND p.id=%s""", company, item), "Pago inexistente.")
    scope = security_visibility("pagos_proveedores", "finanzas")
    if not (scope == "todos" or
            (scope == "sucursal" and g.user["sucursal"] is not None and receipt["sucursal"] == g.user["sucursal"]) or
            (scope == "usuario" and receipt["creado_por"] == g.user["usuario"])):
        abort(404)
    precision = receipt["moneda_decimales"]
    total = app.jinja_env.filters["decimal_places"](receipt["importe"], precision)
    payments = voucher_payment_print_lines(receipt.get("pagos"), "cheques_propios")
    for line in payments:
        line["importe"] = app.jinja_env.filters["decimal_places"](Decimal(line["importe"]), precision)
    return render_template(
        "voucher_a4.html",
        title="Pago a proveedor",
        number=item,
        issued=receipt["fecha"].strftime("%d/%m/%Y"),
        status=receipt["estado"],
        currency=receipt["moneda_codigo"],
        company=voucher_company_print(receipt["sucursal"]),
        party_label="Proveedor",
        party={"nombre": receipt["proveedor_nombre"], "documento": receipt["proveedor_documento"]},
        actor_label="Pagador",
        actor=receipt.get("pagador") or receipt["creado_por"],
        reference=receipt.get("referencia"),
        created_at=receipt["creado_en"].strftime("%d/%m/%Y %H:%M"),
        applications_title="Facturas aplicadas",
        applications=voucher_application_lines(receipt.get("aplicaciones"), "pagado"),
        amount_column="Pagado",
        payments=payments,
        total=total,
        total_words=importe_en_letras(receipt["importe"], receipt["moneda_codigo"], precision).upper(),
        signature_block=True,
        back_url=url_for("supplier_payment", item=item),
        back_label="Volver al pago",
    )


def save_supplier_payment(receipt, actor):
    company = g.user["empresa"]
    supplier = request.form.get("proveedor",type=int)
    branch = request.form.get("sucursal",type=int)
    if security_visibility("pagos_proveedores","finanzas") == "sucursal" and (
        not g.user["sucursal"] or branch != g.user["sucursal"]
    ):
        abort(403)
    currency_id = request.form.get("moneda",type=int)
    issued = date.fromisoformat(field("fecha") or "")
    required(one("SELECT id FROM proveedores WHERE id=%s AND activo",supplier),"Seleccioná el proveedor.")
    required(one("SELECT id FROM sucursales WHERE id=%s AND empresa=%s AND activo",branch,company),"Seleccioná la sucursal.")
    currency = required(next((m for m in company_currencies() if m["id"]==currency_id),None),"Seleccioná la moneda.")
    rate,secondary = supplier_payment_rates(currency_id,issued)
    if not rate or not secondary:
        raise ValueError("Falta una cotización aplicable al pago.")
    available = {(r["factura"],r["cuota"]):r for r in supplier_invoice_rows(supplier,issued)}
    applications = []
    seen = set()
    for invoice,quota,amount in line_sets("factura","cuota","aplicado"):
        if not amount:
            continue
        raw = money(amount, 8)
        if not raw:
            continue
        key = (int(invoice),int(quota) if quota else None)
        source = required(available.get(key),"Una factura o cuota ya no está disponible.")
        if key in seen:
            raise ValueError("Hay una factura o cuota duplicada.")
        seen.add(key)
        precision = source["decimales"]
        applied = money(amount,precision)
        if applied <= 0 or applied > Decimal(source["saldo"]):
            raise ValueError(f"Ingresá un importe positivo que no supere el saldo de {source['numero']}.")
        invoice_rate = rate if source["moneda_id"] == currency_id else supplier_payment_rates(source["moneda_id"],issued)[0]
        if not invoice_rate:
            raise ValueError(f"Falta una cotización para {source['moneda']}.")
        paid = rounded(applied*invoice_rate/rate,currency["decimales"])
        if paid <= 0:
            raise ValueError("El importe aplicado es demasiado pequeño en la moneda del pago.")
        applications.append(dict(source,aplicado=str(applied),pagado=str(paid),tasa=str(invoice_rate/rate)))
    payments = []
    for payment, amount, reference, cheque in line_sets("tipo_pago","importe","referencia_pago","cheque"):
        if not any((payment, amount, reference, cheque)):
            continue
        value = money(amount, currency["decimales"])
        if not payment or value <= 0:
            raise ValueError("Seleccioná una forma de pago válida y un importe positivo.")
        payments.append(dict(tipo_pago=int(payment), importe=str(value), referencia=reference.strip(),
                             cheque=int(cheque) if cheque else None))
    total = sum((Decimal(p["importe"]) for p in payments),Decimal(0))
    if not applications or not total:
        raise ValueError("Cargá al menos una aplicación y un pago.")
    if total != sum(Decimal(line["pagado"]) for line in applications):
        raise ValueError("El total de las formas de pago debe coincidir con el total pagado.")
    validate_supplier_payment_methods(payments, currency_id, supplier, issued)
    values = (issued,branch,supplier,currency_id,field("referencia"),total,Jsonb(applications),Jsonb(payments),rate,secondary)
    if receipt:
        item = receipt["id"]
        sql("""UPDATE pagos_proveedores SET (fecha,sucursal,proveedor,moneda,referencia,importe,aplicaciones,pagos,tasa_local,tasa_secundaria)
            =(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s),actualizado_en=now(),actualizado_por=%s,
            version=version+1 WHERE id=%s""",*values,actor,item)
    else:
        item = one("""INSERT INTO pagos_proveedores(fecha,sucursal,proveedor,moneda,referencia,importe,aplicaciones,pagos,
            tasa_local,tasa_secundaria,pagador,creado_por) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            *values,actor,actor)["id"]
    sql("DELETE FROM pagos_proveedores_cheques WHERE pago=%s",item)
    for payment in payments:
        if payment["cheque"]:
            if not one("""INSERT INTO pagos_proveedores_cheques(cheque,pago)
                VALUES(%s,%s) ON CONFLICT DO NOTHING RETURNING cheque""",payment["cheque"],item):
                raise ValueError("El cheque propio ya está vinculado a otro pago.")
    return item


def change_supplier_payment_state(receipt,action,actor):
    item = receipt["id"]
    company = g.user["empresa"]
    if g.get("supplier_credits"):
        sql("SELECT pg_advisory_xact_lock(%s,%s)", 29132219, company)
    applications = receipt["aplicaciones"] or []
    payments = receipt["pagos"] or []
    sql("SELECT id FROM documentos WHERE id=ANY(%s::bigint[]) ORDER BY id FOR UPDATE",
        sorted({a["factura"] for a in applications}))
    args = ("PP",item,action,receipt["fecha"],receipt["sucursal"])
    state = receipt["estado"]
    cheque_ids = sorted({p["cheque"] for p in payments if p.get("cheque")})
    if cheque_ids and (action == "aprobar" or state == "aprobado"):
        expected, new_state = ("En Chequera", "Emitido") if action == "aprobar" else ("Emitido", "En Chequera")
        cheques = rows("""SELECT c.id,c.numero_cheque,c.estado
            FROM cheques_propios c JOIN pagos_proveedores_cheques pc ON pc.cheque=c.id
            WHERE pc.pago=%s AND c.empresa_id=%s AND c.id=ANY(%s::bigint[])
            ORDER BY c.id FOR UPDATE OF c""", item,company,cheque_ids)
        if len(cheques) != len(cheque_ids):
            raise ValueError("Revisá la vinculación de los cheques propios del pago.")
        for cheque in cheques:
            if cheque["estado"] != expected:
                raise ValueError(f"El cheque propio N.º {cheque['numero_cheque']} debe estar en estado {expected}.")
    if action=="aprobar" and state=="pendiente":
        post_supplier_payment(receipt,applications,payments,args)
        target = "aprobado"
    elif state=="aprobado" and action in ("anular","desaprobar"):
        apply_automatic_purchase_journal(*args)
        target = "anulado" if action=="anular" else "pendiente"
    else:
        require_approved_to_annul(action, state=="aprobado")
        raise ValueError("El estado del pago no permite esta acción.")
    if cheque_ids:
        sql("""UPDATE cheques_propios SET estado=%s,
            fecha_emision=CASE WHEN %s='Emitido' THEN coalesce(fecha_emision,%s) ELSE fecha_emision END
            WHERE empresa_id=%s AND id=ANY(%s::bigint[])""",
            new_state,new_state,receipt["fecha"],company,cheque_ids)
    if target=="anulado":
        sql("DELETE FROM pagos_proveedores_cheques WHERE pago=%s",item)
    sql("""UPDATE pagos_proveedores SET estado=%s,actualizado_en=now(),actualizado_por=%s,version=version+1
           WHERE id=%s AND empresa_id=%s""",target,actor,item,company)



def settlement_exchange_lines(entry, amount, historical, rate, secondary, currency, base):
    if (historical["moneda_principal"], historical["moneda_secundaria"]) != (
        currency["moneda_principal"], currency["moneda_secundaria"]
    ):
        raise ValueError("Las monedas contables del asiento de la factura difieren de las del pago o recibo.")
    places = currency["dec_principal"], currency["dec_secundaria"]
    settled, = convert_posting_entries([(dict(entry), amount)], rate, secondary, *places, base)
    historical_base = 2 if historical["moneda_origen"] == currency["moneda_secundaria"] else 1
    original, = convert_posting_entries([(dict(entry), historical["aplicado"])],
        historical["tasa_origen"], historical["tasa_secundaria"], *places, historical_base)
    result = []
    for suffix in ("principal", "secundaria"):
        debit, credit = f"debe_{suffix}", f"haber_{suffix}"
        delta = (settled[debit] - settled[credit]) - (original[debit] - original[credit])
        if not delta:
            continue
        adjustment_side, result_side = (credit, debit) if delta > 0 else (debit, credit)
        kind = "cuenta_cambio_perdida" if delta > 0 else "cuenta_cambio_ganancia"
        label = EXCHANGE_RESULT_ACCOUNTS[kind][0]
        account = journal_rounding_settings().get(kind)
        if not account or account not in {row["id"] for row in rounding_account_choices(kind)}:
            raise ValueError(f"Configurá {label} en Opciones → Contabilidad.")
        adjustment = dict(entry, base=base)
        exchange = dict.fromkeys(JOURNAL_COLUMNS)
        exchange.update(cuenta=account, base=base, comentario=label)
        for line in (adjustment, exchange):
            line.update({f"{side}_{unit}": Decimal(0)
                         for side in ("debe", "haber") for unit in ("principal", "secundaria")})
        adjustment[adjustment_side] = abs(delta)
        exchange[result_side] = abs(delta)
        result.extend((adjustment, exchange))
    return result


def post_supplier_payment(receipt,applications,payments,args):
    if not applications or not payments or sum(Decimal(a["pagado"]) for a in applications)!=sum(Decimal(p["importe"]) for p in payments):
        raise ValueError("El total aplicado debe coincidir con el total pagado.")
    available = {(r["factura"],r["cuota"]):r for r in supplier_invoice_rows(receipt["proveedor"],receipt["fecha"])}
    config = required(journal_currencies(g.user["empresa"],None),"Configurá las monedas contables.")
    entries = []
    settlements = []
    for line in applications:
        invoice = line["factura"]
        current = available.get((invoice,line["cuota"]))
        if not current or Decimal(line["aplicado"])>Decimal(current["saldo"]):
            raise ValueError(f"La factura {invoice} ya no tiene saldo suficiente para esta aplicación.")
        accounts = rows("""SELECT DISTINCT p.cuenta,j.moneda_principal,j.moneda_secundaria,
                j.moneda_origen,j.tasa_origen,j.tasa_secundaria FROM asiento_partidas p JOIN asientos_contables j
            ON (j.empresa_id,j.id)=(p.empresa_id,p.asiento)
            JOIN cuentas_contables c ON (c.empresa_id,c.id)=(p.empresa_id,p.cuenta)
            WHERE j.transaccion_origen='FC' AND j.numero_origen=%s AND j.estado IN ('aprobado','registrado')
            AND p.proveedor=%s AND c.clase='pasivo' AND (p.haber_principal>0 OR p.haber_secundaria>0)""",
            invoice,receipt["proveedor"])
        if len(accounts) > 1:
            raise ValueError(f"La factura {invoice} tiene más de una cuenta por pagar en su asiento.")
        if accounts:
            account = accounts[0]["cuenta"]
            historical = dict(accounts[0])
        else:
            supplier = required(one("""SELECT p.cuenta_pagar,g.cuenta_pagar AS grupo FROM proveedores p
                LEFT JOIN grupos_proveedores g ON g.id=p.grupo WHERE p.id=%s""",
                receipt["proveedor"]), "Proveedor inexistente.")
            account = validate_purchase_account(
                supplier["cuenta_pagar"] or supplier["grupo"] or purchase_account_defaults().get("cuenta_pagar"),
                "la cuenta por pagar del proveedor")
            historical = one("""SELECT moneda_principal,moneda_secundaria,moneda_origen,tasa_origen,tasa_secundaria
                FROM asientos_contables WHERE empresa_id=%s AND transaccion_origen='FC'
                AND numero_origen=%s AND estado IN ('aprobado','registrado')""",g.user["empresa"],invoice)
            if not historical:
                document = required(one("SELECT * FROM documentos WHERE id=%s",invoice), "Factura inexistente.")
                rate, secondary = purchase_journal_rates(document,config,document["emision"])
                historical = dict(moneda_principal=config["moneda_principal"],
                    moneda_secundaria=config["moneda_secundaria"], moneda_origen=document["moneda"],
                    tasa_origen=rate,tasa_secundaria=secondary)
        entry,amount = purchase_posting_line(account,Decimal(line["pagado"]),f"Factura {current['numero']}",
                                             supplier=receipt["proveedor"])
        entries.append((entry,amount))
        historical = dict(historical, aplicado=Decimal(line["aplicado"]))
        if historical["moneda_origen"] != current["moneda_id"]:
            raise ValueError(f"El asiento de la factura {current['numero']} tiene otra moneda de origen.")
        settlements.append((entry, amount, historical))
    for payment, info in validate_supplier_payment_methods(payments, receipt["moneda"], receipt["proveedor"], receipt["fecha"]):
        account = validate_purchase_account(info["cuenta_forma_pago"], info["descripcion"])
        entries.append(purchase_posting_line(account, -Decimal(payment["importe"]), "Pago a proveedor"))
    apply_automatic_purchase_journal(*args,receipt["moneda"],entries,config,receipt["tasa_local"],
                                     receipt["tasa_secundaria"],description="Pago a proveedor",settlement_entries=settlements)

def receipt_multi_installed():
    return sales_receipts_installed() and one(
        "SELECT to_regclass('public.recibos_cheques') IS NOT NULL AS listo")["listo"]


def receipt_applied(invoice, quota=None):
    if not sales_receipts_installed() or (quota is not None and not receipt_multi_installed()):
        return Decimal(0)
    if not receipt_multi_installed():
        return one("SELECT coalesce(sum(importe),0) AS total FROM recibos_venta WHERE factura=%s AND estado='aprobado'",invoice)["total"]
    return one("""SELECT coalesce(sum((a->>'aplicado')::numeric),0) AS total
        FROM recibos_venta r CROSS JOIN LATERAL jsonb_array_elements(r.aplicaciones) a
        WHERE r.estado='aprobado' AND (a->>'factura')::bigint=%s
          AND (%s::integer IS NULL OR (a->>'cuota')::integer=%s)""",invoice,quota,quota)["total"]


def sale_installment_balances(invoice, schedule, remaining):
    balances = [(q, max(Decimal(0), q["importe"] - receipt_applied(invoice["id"], q["numero_cuota"])))
                for q in sorted(schedule, key=lambda q: (q["vencimiento"], q["numero_cuota"]))]
    unallocated = max(Decimal(0), sum(value for _, value in balances) - remaining)
    for quota, value in balances:
        offset = min(unallocated, value)
        unallocated -= offset
        yield quota, value - offset


def receipt_invoice_rows(client, issued):
    result = []
    for invoice in rows("""SELECT d.*,m.codigo,m.decimales FROM documentos d JOIN monedas m ON m.id=d.moneda
        WHERE d.tipo='Venta' AND d.cliente=%s AND d.aprobado AND NOT d.anulado
        AND d.condicion IN ('Crédito','Cuotas') ORDER BY d.emision,d.id""",client):
        remaining = sale_balance(invoice)
        if not remaining:
            continue
        schedule = rows("SELECT * FROM documento_vencimientos WHERE documento=%s ORDER BY vencimiento,numero_cuota",
                        invoice["id"]) if invoice["condicion"] == "Cuotas" else []
        if invoice["condicion"] == "Cuotas" and not schedule:
            continue
        if not schedule:
            result.append(dict(factura=invoice["id"],cuota=None,numero=invoice["numero_legal"] or str(invoice["id"]),
                moneda=invoice["codigo"],moneda_id=invoice["moneda"],decimales=invoice["decimales"],saldo=str(remaining),
                vencimiento=str(invoice["vencimiento"] or invoice["emision"])))
            continue
        for quota, value in sale_installment_balances(invoice, schedule, remaining):
            if not value:
                continue
            result.append(dict(factura=invoice["id"],cuota=quota["numero_cuota"],
                numero=invoice["numero_legal"] or str(invoice["id"]),moneda=invoice["codigo"],
                moneda_id=invoice["moneda"],decimales=invoice["decimales"],saldo=str(value),vencimiento=str(quota["vencimiento"])))
            if quota["vencimiento"] >= issued:
                break
    return result


def receipt_rates(currency_id, issued):
    company = g.user["empresa"]
    config = required(journal_currencies(company,None),"Configurá las monedas contables.")
    secondary = journal_exchange_rate(company,config,issued)
    if currency_id == config["moneda_principal"]:
        rate = Decimal(1)
    elif currency_id == config["moneda_secundaria"]:
        rate = secondary
    else:
        quote = invoice_exchange_rates(company,config["moneda_principal"],"Venta",issued).get(currency_id)
        rate = normalized_invoice_rate(quote["tasa"],quote["para_convertir"]) if quote else None
    return rate,secondary


@app.get("/ventas/recibos/datos")
def sales_receipt_data():
    administrator()
    if not receipt_multi_installed():
        abort(404)
    try:
        issued = date.fromisoformat(request.args.get("fecha", ""))
    except ValueError:
        abort(400)
    client = request.args.get("cliente",type=int)
    currency = request.args.get("moneda",type=int)
    item = request.args.get("recibo",type=int)
    rate,secondary = receipt_rates(currency,issued)
    cheques = rows("""SELECT c.id,c.numero_cheque,c.monto::text AS monto
        FROM cheques_clientes c LEFT JOIN recibos_cheques rc ON rc.cheque=c.id
        WHERE c.cliente=%s AND c.moneda=%s AND c.estado='Registrado'
        AND (rc.recibo IS NULL OR rc.recibo=%s) AND NOT EXISTS
        (SELECT 1 FROM documento_pagos p WHERE (to_jsonb(p)->>'cheque_cliente')::bigint=c.id)"""
        + finance_cheque_exclusion("cheque_cliente") + """
        ORDER BY c.numero_cheque""",client,currency,item)
    invoices = receipt_invoice_rows(client,issued)
    conversions = {}
    if rate:
        for origin in {row["moneda_id"] for row in invoices}:
            invoice_rate = rate if origin == currency else receipt_rates(origin,issued)[0]
            if invoice_rate:
                conversions[origin] = str(invoice_rate/rate)
    return {"facturas":invoices,"cheques":cheques,"conversiones":conversions,
            "tasa":str(rate) if rate else "", "secundaria":str(secondary) if secondary else ""}


@app.route("/ventas/recibos/nuevo", defaults={"item":None}, methods=["GET","POST"])
@app.route("/ventas/recibos/<int:item>", methods=["GET","POST"])
def sales_receipt(item):
    administrator()
    if not receipt_multi_installed():
        abort(404, description="Ejecutá actualizar-recibos-venta.")
    company = g.user["empresa"]
    posting = request.method == "POST"
    receipt = one("SELECT * FROM recibos_venta WHERE empresa_id=%s AND id=%s"+
                  (" FOR UPDATE" if posting else ""),company,item) if item else None
    if item and not receipt:
        abort(404)
    if posting:
        action = field("accion")
        actor = g.user["usuario"]
        if receipt and request.form.get("version",type=int) != receipt["version"]:
            raise ValueError("El recibo cambió. Volvé a abrirlo.")
        if action == "guardar" and (not receipt or receipt["estado"]=="pendiente"):
            item = save_sales_receipt(receipt,actor)
        elif receipt and action in ("aprobar","desaprobar","anular","borrar"):
            if action == "borrar" and receipt["estado"]=="pendiente" and not transaction_journal("RV",item):
                sql("DELETE FROM recibos_venta WHERE id=%s",item)
                g.db.commit()
                return redirect(url_for("sales_receipts"),code=303)
            change_sales_receipt_state(receipt,action,actor)
        else:
            abort(400)
        g.db.commit()
        flash({"guardar":"Recibo guardado.","aprobar":"Recibo aprobado.","desaprobar":"Recibo desaprobado.",
               "anular":"Recibo anulado."}[action], {"aprobar":"success","desaprobar":"disapproved",
               "anular":"annulled"}.get(action,"saved"))
        return redirect(url_for("sales_receipt",item=item),code=303)
    clock = one("SELECT current_date AS fecha, localtime(0)::text AS hora")
    base = required(journal_currencies(company,None),"Configurá las monedas contables.")
    draft = dict(receipt or {},hora=receipt["creado_en"].strftime("%H:%M:%S") if receipt else clock["hora"])
    if not receipt:
        draft.update(fecha=clock["fecha"],sucursal=g.user["sucursal"],moneda=base["moneda_principal"],cobrador=g.user["usuario"])
        if copied := request.args.get("copiar",type=int):
            source = required(one("SELECT cliente,referencia FROM recibos_venta WHERE empresa_id=%s AND id=%s",company,copied),
                              "Recibo inexistente.")
            draft.update(source)
    return render_template("sales_receipt.html",item=item,d=draft,
        editing=not item or (receipt["estado"]=="pendiente" and request.args.get("editar")=="1"),
        branches=option_rows("sucursales"),currencies=company_currencies(),
        clients=rows("SELECT id,nombre,documento FROM clientes WHERE activo OR id=%s ORDER BY nombre",draft.get("cliente")),
        payments=rows("""SELECT t.id,t.descripcion AS nombre,t.moneda,m.nombre AS medio
             FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio WHERE t.activo AND m.activo ORDER BY t.descripcion"""),
        journal=transaction_journal("RV",item) if item else None)


@app.get("/ventas/recibos/<int:item>/imprimir")
def sales_receipt_print(item):
    administrator()
    if not receipt_multi_installed():
        abort(404, description="Ejecutá actualizar-recibos-venta.")
    receipt = required(one("""SELECT r.*,c.nombre AS cliente_nombre,c.documento AS cliente_documento,
            m.codigo AS moneda_codigo,m.decimales AS moneda_decimales
            FROM recibos_venta r JOIN clientes c ON c.id=r.cliente JOIN monedas m ON m.id=r.moneda
            WHERE r.empresa_id=%s AND r.id=%s""", g.user["empresa"], item), "Recibo inexistente.")
    precision = receipt["moneda_decimales"]
    total = app.jinja_env.filters["decimal_places"](receipt["importe"], precision)
    payments = voucher_payment_print_lines(receipt.get("pagos"), "cheques_clientes")
    for line in payments:
        line["importe"] = app.jinja_env.filters["decimal_places"](Decimal(line["importe"]), precision)
    return render_template(
        "voucher_a4.html",
        title="Recibo de venta",
        number=item,
        issued=receipt["fecha"].strftime("%d/%m/%Y"),
        status=receipt["estado"],
        currency=receipt["moneda_codigo"],
        company=voucher_company_print(receipt["sucursal"]),
        party_label="Cliente",
        party={"nombre": receipt["cliente_nombre"], "documento": receipt["cliente_documento"]},
        actor_label="Cobrador",
        actor=receipt.get("cobrador") or receipt["creado_por"],
        reference=receipt.get("referencia"),
        created_at=receipt["creado_en"].strftime("%d/%m/%Y %H:%M"),
        applications_title="Facturas aplicadas",
        applications=voucher_application_lines(receipt.get("aplicaciones"), "cobrado"),
        amount_column="Cobrado",
        payments=payments,
        total=total,
        total_words=importe_en_letras(receipt["importe"], receipt["moneda_codigo"], precision).upper(),
        back_url=url_for("sales_receipt", item=item),
        back_label="Volver al recibo",
    )


def save_sales_receipt(receipt, actor):
    company = g.user["empresa"]
    client = request.form.get("cliente",type=int)
    branch = request.form.get("sucursal",type=int)
    currency_id = request.form.get("moneda",type=int)
    issued = date.fromisoformat(field("fecha") or "")
    required(one("SELECT id FROM clientes WHERE id=%s AND activo",client),"Seleccioná el cliente.")
    required(one("SELECT id FROM sucursales WHERE id=%s AND empresa=%s AND activo",branch,company),"Seleccioná la sucursal.")
    currency = required(next((m for m in company_currencies() if m["id"]==currency_id),None),"Seleccioná la moneda.")
    rate,secondary = receipt_rates(currency_id,issued)
    if not rate or not secondary:
        raise ValueError("Falta una cotización aplicable al recibo.")
    available = {(r["factura"],r["cuota"]):r for r in receipt_invoice_rows(client,issued)}
    applications = []
    seen = set()
    for invoice,quota,amount in line_sets("factura","cuota","aplicado"):
        if not amount:
            continue
        raw = money(amount, 8)
        if not raw:
            continue
        key = (int(invoice),int(quota) if quota else None)
        source = required(available.get(key),"Una factura o cuota ya no está disponible.")
        if key in seen:
            raise ValueError("Hay una factura o cuota duplicada.")
        seen.add(key)
        precision = one("SELECT decimales FROM monedas WHERE id=%s",source["moneda_id"])["decimales"]
        applied = money(amount,precision)
        if applied > Decimal(source["saldo"]):
            raise ValueError(f"El importe supera el saldo de {source['numero']}.")
        invoice_rate = rate if source["moneda_id"] == currency_id else receipt_rates(source["moneda_id"],issued)[0]
        if not invoice_rate:
            raise ValueError(f"Falta una cotización para {source['moneda']}.")
        collected = rounded(applied*invoice_rate/rate,currency["decimales"])
        if collected <= 0:
            raise ValueError("El importe aplicado es demasiado pequeño en la moneda del recibo.")
        applications.append(dict(source,aplicado=str(applied),cobrado=str(collected),tasa=str(invoice_rate/rate)))
    payments = []
    for payment,amount,reference,cheque in line_sets("tipo_pago","importe","referencia_pago","cheque"):
        if not any((payment,amount,reference,cheque)):
            continue
        value = money(amount,currency["decimales"])
        if not payment or value <= 0:
            raise ValueError("Seleccioná un tipo de pago y un importe positivo.")
        payments.append(dict(tipo_pago=int(payment),importe=str(value),referencia=reference.strip(),
                             cheque=int(cheque) if cheque else None))
    total = sum((Decimal(p["importe"]) for p in payments),Decimal(0))
    if not applications or not total:
        raise ValueError("Cargá al menos una aplicación y un pago.")
    values = (issued,branch,client,currency_id,field("referencia"),total,Jsonb(applications),Jsonb(payments),rate,secondary)
    if receipt:
        item = receipt["id"]
        sql("""UPDATE recibos_venta SET (fecha,sucursal,cliente,moneda,referencia,importe,aplicaciones,pagos,tasa_local,tasa_secundaria)
            =(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s),actualizado_en=now(),actualizado_por=%s,
            version=version+1,factura=NULL,tipo_pago=NULL,cheque=NULL WHERE id=%s""",*values,actor,item)
        sql("DELETE FROM recibos_cheques WHERE recibo=%s",item)
    else:
        item = one("""INSERT INTO recibos_venta(fecha,sucursal,cliente,moneda,referencia,importe,aplicaciones,pagos,
            tasa_local,tasa_secundaria,cobrador,creado_por) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            *values,actor,actor)["id"]
    for payment in payments:
        if cheque := payment["cheque"]:
            record = validate_receipt_cheque(cheque,client,currency_id,Decimal(payment["importe"]),"Registrado")
            payment["referencia"] = f"Cheque Nro. {record['numero_cheque']}"
            if one("SELECT 1 FROM recibos_cheques WHERE cheque=%s",cheque):
                raise ValueError("Un cheque ya está vinculado a otro pago.")
            sql("INSERT INTO recibos_cheques(cheque,recibo) VALUES(%s,%s)",cheque,item)
    sql("UPDATE recibos_venta SET pagos=%s WHERE id=%s", Jsonb(payments), item)
    return item


def validate_receipt_cheque(cheque,client,currency,amount,expected):
    row = required(one("SELECT * FROM cheques_clientes WHERE id=%s FOR UPDATE",cheque),"Cheque inexistente.")
    if expected == "En Cartera" and row["estado"] != expected:
        raise ValueError(f"El cheque {row['numero_cheque']} ya figura {row['estado']}. "
                         "No se puede revertir un recibo con cheques que cambiaron de estado.")
    if (row["cliente"],row["moneda"],row["monto"],row["estado"]) != (client,currency,amount,expected):
        raise ValueError(f"El cheque {row['numero_cheque']} debe coincidir con el cliente, moneda e importe y estar en {expected}.")
    if expected=="Registrado" and sale_cheques_installed() and one(
        "SELECT 1 FROM documento_pagos WHERE cheque_cliente=%s",cheque):
        raise ValueError("El cheque está vinculado a una factura.")
    if expected=="Registrado" and finance_cheques_installed() and one(
        "SELECT 1 FROM movimiento_financiero_pagos WHERE cheque_cliente=%s",cheque):
        raise ValueError("El cheque está vinculado a un movimiento financiero.")
    return row


def change_sales_receipt_state(receipt,action,actor):
    item = receipt["id"]
    company = g.user["empresa"]
    applications = receipt["aplicaciones"] or []
    payments = receipt["pagos"] or []
    sql("SELECT id FROM documentos WHERE id=ANY(%s::bigint[]) ORDER BY id FOR UPDATE",
        sorted({a["factura"] for a in applications}))
    args = ("RV",item,action,receipt["fecha"],receipt["sucursal"])
    state = receipt["estado"]
    if action=="aprobar" and state=="pendiente":
        post_sales_receipt(receipt,applications,payments,args)
        target = "aprobado"
    elif state=="aprobado" and action in ("anular","desaprobar"):
        apply_automatic_purchase_journal(*args)
        target = "anulado" if action=="anular" else "pendiente"
    else:
        require_approved_to_annul(action, state=="aprobado")
        raise ValueError("El estado del recibo no permite esta acción.")
    for payment in sorted((p for p in payments if p["cheque"]),key=lambda p:p["cheque"]):
        expected, next_state = ("Registrado","En Cartera") if action=="aprobar" else ("En Cartera","Registrado")
        validate_receipt_cheque(payment["cheque"],receipt["cliente"],receipt["moneda"],Decimal(payment["importe"]),expected)
        sql("UPDATE cheques_clientes SET estado=%s WHERE id=%s",next_state,payment["cheque"])
    if target=="anulado":
        sql("DELETE FROM recibos_cheques WHERE recibo=%s",item)
    sql("""UPDATE recibos_venta SET estado=%s,actualizado_en=now(),actualizado_por=%s,version=version+1
           WHERE id=%s AND empresa_id=%s""",target,actor,item,company)


def post_sales_receipt(receipt,applications,payments,args):
    if not applications or not payments or sum(Decimal(a["cobrado"]) for a in applications)!=sum(Decimal(p["importe"]) for p in payments):
        raise ValueError("El total aplicado debe coincidir con el total recibido.")
    available = {(r["factura"],r["cuota"]):r for r in receipt_invoice_rows(receipt["cliente"],receipt["fecha"])}
    entries = []
    settlements = []
    for line in applications:
        invoice = line["factura"]
        current = available.get((invoice,line["cuota"]))
        if not current or Decimal(line["aplicado"])>Decimal(current["saldo"]):
            raise ValueError(f"La factura {invoice} ya no tiene saldo suficiente para esta aplicación.")
        accounts = rows("""SELECT DISTINCT p.cuenta,j.moneda_principal,j.moneda_secundaria,
                j.moneda_origen,j.tasa_origen,j.tasa_secundaria FROM asiento_partidas p JOIN asientos_contables j
            ON (j.empresa_id,j.id)=(p.empresa_id,p.asiento)
            JOIN cuentas_contables c ON (c.empresa_id,c.id)=(p.empresa_id,p.cuenta)
            WHERE j.transaccion_origen='FV' AND j.numero_origen=%s AND j.estado IN ('aprobado','registrado')
            AND p.cliente=%s AND c.clase='activo' AND (p.debe_principal>0 OR p.debe_secundaria>0)""",
            invoice,receipt["cliente"])
        if len(accounts)!=1:
            raise ValueError(f"La factura {invoice} debe tener una cuenta por cobrar identificable en su asiento.")
        entry,amount = purchase_posting_line(accounts[0]["cuenta"],-Decimal(line["cobrado"]),f"Factura {current['numero']}")
        entry["cliente"] = receipt["cliente"]
        entries.append((entry,amount))
        historical = dict(accounts[0], aplicado=-Decimal(line["aplicado"]))
        if historical["moneda_origen"] != current["moneda_id"]:
            raise ValueError(f"El asiento de la factura {current['numero']} tiene otra moneda de origen.")
        settlements.append((entry, amount, historical))
    for payment in payments:
        info = required(one("""SELECT t.cuenta_forma_pago,t.descripcion,m.nombre AS medio
            FROM tipos_pago t JOIN medios_pago m ON m.id=t.medio
            WHERE t.id=%s AND t.moneda=%s AND t.activo AND m.activo""",payment["tipo_pago"],receipt["moneda"]),
            "Seleccioná tipos de pago activos de la moneda del recibo.")
        if info["medio"] in ("Tarjeta de crédito","Tarjeta de débito","Transferencia") and not payment["referencia"].strip():
            raise ValueError(f"Completá la referencia de {info['descripcion']}.")
        if (info["medio"]=="Cheque") != bool(payment["cheque"]):
            raise ValueError("Seleccioná un cheque para cada pago de tipo Cheque.")
        account = validate_purchase_account(info["cuenta_forma_pago"],info["descripcion"])
        entries.append(purchase_posting_line(account,Decimal(payment["importe"]),"Cobranza"))
    config = required(journal_currencies(g.user["empresa"],None),"Configurá las monedas contables.")
    apply_automatic_purchase_journal(*args,receipt["moneda"],entries,config,receipt["tasa_local"],
                                     receipt["tasa_secundaria"],description="Recibo de venta",settlement_entries=settlements)


SALE_POSTING_ACCOUNTS = {
    "cuenta_cobrar_ventas": "Cuentas por cobrar de ventas",
    "cuenta_iva_venta_5": "IVA débito fiscal 5 %",
    "cuenta_iva_venta_10": "IVA débito fiscal 10 %",
}


def sales_posting_installed():
    return bool(g.get("multi_company") and one(
        "SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' "
        "AND table_name='opciones' AND column_name='cuenta_cobrar_ventas') AS listo")["listo"])


def post_commercial_sale(item):
    if not sales_posting_installed():
        return
    doc = one("SELECT * FROM documentos WHERE id=%s",item)
    if not doc["total"]:
        return
    company = g.user["empresa"]
    currency = required(journal_currencies(company,None),"Configurá ambas monedas contables.")
    rate,secondary = purchase_journal_rates(doc,currency,doc["emision"])
    defaults = one("SELECT * FROM opciones WHERE empresa_id=%s",company) or {}
    entries = []
    for line in rows("""SELECT l.total,l.importe_iva,l.iva,l.descripcion,a.cuenta_ventas,
        g.cuenta_ventas AS cuenta_grupo FROM documento_articulos l JOIN articulos a ON a.id=l.articulo
        LEFT JOIN grupos_articulos g ON g.id=a.grupo WHERE l.documento=%s ORDER BY l.id""",item):
        net = line["total"]-line["importe_iva"]
        if net:
            account = validate_purchase_account(line["cuenta_ventas"] or line["cuenta_grupo"] or defaults.get("cuenta_ventas"),
                                               f"ventas de {line['descripcion']}")
            entries.append(purchase_posting_line(account,-net,"Venta", benefit=doc.get("cebe_costo_ventas")))
        if line["importe_iva"]:
            tax_rate = line["iva"]
            key = {5: "cuenta_iva_venta_5", 10: "cuenta_iva_venta_10"}.get(tax_rate)
            if key is None:
                raise ValueError(f"La tasa de IVA {tax_rate} % no está contemplada para el asiento de venta.")
            account = validate_purchase_account(defaults.get(key), f"IVA débito fiscal {tax_rate:g} %")
            entries.append(purchase_posting_line(account,-line["importe_iva"],"IVA débito fiscal"))
    paid = Decimal(0)
    for payment in rows("""SELECT p.importe,t.cuenta_forma_pago,t.descripcion FROM documento_pagos p
        JOIN tipos_pago t ON t.id=p.tipo_pago WHERE p.documento=%s AND p.movimiento='Cobro' ORDER BY p.id""",item):
        paid += payment["importe"]
        if payment["importe"]:
            account = validate_purchase_account(payment["cuenta_forma_pago"],payment["descripcion"])
            entries.append(purchase_posting_line(account,payment["importe"],"Cobro"))
    balance = doc["total"]-paid
    if balance < 0 or (doc["condicion"]=="Contado" and balance):
        raise ValueError("Los pagos no concilian con el total de la factura.")
    if balance:
        if not doc["cliente"]:
            raise ValueError("Seleccioná el cliente de la factura con saldo.")
        account = validate_purchase_account(
            snapshot_sale_customer_accounts(item) if customer_posting_installed()
            else defaults.get("cuenta_cobrar_ventas"),
            "cuentas por cobrar de ventas (Cliente → Grupo de clientes → Opciones de Contabilidad)")
        line,amount = purchase_posting_line(account,balance,"Saldo de factura")
        line["cliente"] = doc["cliente"]
        entries.append((line,amount))
    apply_automatic_purchase_journal("FV",item,"aprobar",doc["emision"],doc["sucursal"],
                                     doc["moneda"],entries,currency,rate,secondary,description="Factura de venta",
                                     local_entries=post_direct_sale_cost(item, collect=True))


@app.cli.command("actualizar-contabilidad-ventas")
def update_sales_posting():
    with connection() as db:
        for column in SALE_POSTING_ACCOUNTS:
            db.execute(f"ALTER TABLE public.opciones ADD COLUMN IF NOT EXISTS {column} bigint REFERENCES public.cuentas_contables(id)")
        db.execute("""INSERT INTO public.registros_transaccionales(codigo,nombre) VALUES ('CV','Costo de factura de venta')
                      ON CONFLICT (codigo) DO NOTHING""")


@app.cli.command("actualizar-pos-diferir-asientos")
def update_pos_defer_journals():
    """Opción para diferir asientos del POS y marca asiento_generado en facturas."""
    with connection() as db:
        db.execute(Path(__file__).with_name("migracion_pos_diferir_asientos.sql").read_text(encoding="utf-8"))
    click.echo("Diferir asientos POS e indicador asiento_generado instalados.")


@app.cli.command("actualizar-pos-ux")
def update_pos_ux_bundle():
    """Instala en orden: tipos de pago POS, diferir asientos y causa salida por venta."""
    root = Path(__file__).resolve().parent
    scripts = (
        ("actualizar-tipos-pago-pos", "migracion_tipos_pago_pos.sql",
         "Tipos de Pago: opción Mostrar en factura POS instalada."),
        ("actualizar-pos-diferir-asientos", "migracion_pos_diferir_asientos.sql",
         "Diferir asientos POS e indicador asiento_generado instalados."),
        ("actualizar-causa-salida-venta", "migracion_causa_salida_venta.sql",
         "Causa Salida por Venta instalada en Opciones → Stock."),
    )
    with connection() as db:
        for _name, filename, message in scripts:
            db.execute((root / filename).read_text(encoding="utf-8"))
            click.echo(message)
    try:
        from migraciones import record
        for name, _filename, _message in scripts:
            record(connection, name)
    except Exception as exc:
        click.echo(f"Aviso: no se pudo registrar migraciones hijas: {exc}", err=True)
    click.echo("Actualización POS UX completa (tipos de pago, asientos y stock).")


def customer_posting_installed():
    return bool(g.get("multi_company") and one("""SELECT EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='documentos' AND column_name='cuenta_anticipo_clientes') AS listo""")["listo"])


def snapshot_sale_customer_accounts(item):
    account = one("""SELECT d.cuenta_cobrar_ventas,d.cuenta_anticipo_clientes,
        COALESCE(c.cuenta_cobrar_ventas,gc.cuenta_cobrar_ventas,o.cuenta_cobrar_ventas) AS cobrar,
        COALESCE(c.cuenta_anticipo_clientes,gc.cuenta_anticipo_clientes,o.cuenta_anticipo_clientes) AS anticipo
        FROM documentos d LEFT JOIN clientes c ON c.id=d.cliente
        LEFT JOIN grupos_clientes gc ON (gc.empresa_id,gc.id)=(c.empresa_id,c.grupo)
        LEFT JOIN opciones o ON o.empresa_id=%s
        WHERE d.id=%s AND d.tipo='Venta'""", g.user["empresa"],item)
    receivable = account["cuenta_cobrar_ventas"] or account["cobrar"]
    advance = account["cuenta_anticipo_clientes"] or account["anticipo"]
    if (receivable,advance)!=(account["cuenta_cobrar_ventas"],account["cuenta_anticipo_clientes"]):
        sql("UPDATE documentos SET cuenta_cobrar_ventas=%s,cuenta_anticipo_clientes=%s WHERE id=%s",
            receivable,advance,item)
    return receivable


@app.cli.command("actualizar-cuentas-clientes")
def update_customer_posting():
    with connection() as db:
        for table in ("clientes","grupos_clientes","opciones","documentos"):
            for column in CUSTOMER_POSTING_ACCOUNTS:
                db.execute(f"ALTER TABLE public.{table} ADD COLUMN IF NOT EXISTS {column} bigint REFERENCES public.cuentas_contables(id)")

def exchange_valuation(company, currency, issued, outgoing, incoming, sent, received):
    local, other = currency["moneda_principal"], currency["moneda_secundaria"]
    if outgoing == local:
        rate = Decimal(1)
    elif incoming == local:
        rate = received / sent
    elif outgoing == other:
        rate = journal_exchange_rate(company, currency, issued)
    else:
        quote = invoice_exchange_rates(company, local, "Venta", issued).get(outgoing)
        rate = normalized_invoice_rate(quote["tasa"], quote["para_convertir"]) if quote else None
    if not rate or rate <= 0:
        raise ValueError("Falta una cotización válida para la moneda entregada.")
    if {outgoing, incoming} == {local, other}:
        secondary = sent / received if outgoing == local else rate
    else:
        secondary = rate if outgoing == other else journal_exchange_rate(company, currency, issued)
    if not secondary or secondary <= 0:
        raise ValueError("Falta la cotización de la moneda secundaria.")
    value = rounded(sent * rate, currency["dec_principal"])
    if not value:
        raise ValueError("El equivalente en moneda local debe ser mayor que cero.")
    return rate, secondary, value


def display_exchange_rate(sent, received, incoming, local):
    if incoming == local and local is not None:
        return received / sent
    return sent / received


@app.get("/finanzas/cambio-divisas/cotizar")
def exchange_quote():
    administrator()
    company = g.user["empresa"]
    currency = required(journal_currencies(company,None), "Configurá ambas monedas contables.")
    try:
        outgoing = int(request.args["entrega"])
        incoming = int(request.args["recibe"])
        if outgoing == incoming:
            raise ValueError("Seleccioná monedas distintas.")
        issued = date.fromisoformat(request.args["fecha"])
        sent = money(request.args["entregado"], 8)
        received = money(request.args["recibido"], 8)
        if min(sent, received) <= 0:
            raise ValueError("Ingresá importes positivos.")
        rate, secondary, value = exchange_valuation(company,currency,issued,outgoing,incoming,sent,received)
        return {"local":str(rate),"secundaria":str(secondary),"valor":str(value),"pactada":str(display_exchange_rate(sent,received,incoming,currency["moneda_principal"]))}
    except (KeyError,ValueError) as exc:
        return {"error":str(exc)}, 400

from security_profiles import configure_catalog, install as install_security_profiles

configure_catalog(ACCOUNTING_CATALOGS, PLAN_CATALOGS)

security_guard, security_visibility, security_record_allowed, security_scope_filter, security_installed = install_security_profiles(app, one, rows, sql, connection, is_admin, Jsonb)

from record_history import install as install_record_history

install_record_history(app, one, rows, sql, connection, is_admin, security_guard, Jsonb)

from migraciones import install as install_migrations

install_migrations(app, connection)
