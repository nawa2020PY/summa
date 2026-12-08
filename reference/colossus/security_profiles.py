from flask import abort, g, redirect, render_template, request, url_for

CATALOG = {
    "ventas": {"label": "Ventas", "registros": {}, "reportes": {}},
    "cajas": {"label": "Cajas", "registros": {}, "reportes": {}},
    "stock": {"label": "Stock", "registros": {}, "reportes": {}},
    "compras": {"label": "Compras", "registros": {}, "reportes": {}},
    "contabilidad": {"label": "Contabilidad", "registros": {}, "reportes": {}},
    "configuracion": {"label": "Configuración", "registros": {}, "reportes": {}},
    "finanzas": {
        "label": "Finanzas",
        "registros": {"pagos_proveedores": ("Pagos a Proveedores", ("ver","crear","editar","aprobar","desaprobar","anular","borrar"))},
        "reportes": {"cheques_propios": ("Listado de Cheques Propios", ("ver","imprimir"))},
    },
    "seguridad": {
        "label": "Seguridad",
        "registros": {"perfiles": ("Perfiles", ("ver","crear","editar","borrar")),
                      "asignaciones": ("Asignación de perfiles", ("ver","editar"))},
        "reportes": {},
    },
}
# Catalog entries can be prepared before their endpoints are integrated.
REGISTER_ACTIONS = ("ver","crear","editar","aprobar","desaprobar","anular","borrar")
MASTER_ACTIONS = ("ver","crear","editar","borrar")
RECORDS = {
    "ventas": {"recibos_venta":"Recibos de Venta","canales_venta":"Canales de venta","pos":"Nueva Venta / POS",
               "ventas":"Facturas de Venta","ordenes_venta":"Órdenes de Venta","notas":"Notas de Crédito de Venta",
               "vales":"Vales","clientes":"Clientes","grupos_clientes":"Grupos de Clientes",
               "listas_precios":"Listas de Precios","precios":"Precios","descuentos":"Descuentos"},
    "cajas": {"mi_caja":"Mi Caja","movimientos_caja":"Movimientos de Caja","sesiones":"Historial de Turnos"},
    "stock": {"articulos":"Artículos","stock":"Existencias","costos_articulos":"Costo de Artículos",
              "entradas_stock":"Entradas de Stock","salidas_stock":"Salidas de Stock","traslados_stock":"Traslados de Stock",
              "grupos_articulos":"Grupos de Artículos","tipos_clasificacion":"Tipos de Clasificación",
              "clasificaciones":"Clasificaciones","causas_stock":"Causas de Stock",
              "unidades_medida":"Unidades de Medida","conteos":"Conteos de Stock",
              "movimientos_stock":"Movimientos de Stock","cierre_stock":"Cierre logístico mensual"},
    "compras": {"ordenes_compra":"Órdenes de Compra","compras":"Facturas de Compra",
                "solicitudes_nc":"Solicitudes de Notas de Crédito","grupos_proveedores":"Grupos de Proveedores","proveedores":"Proveedores"},
    "finanzas": {"tasas_cambio":"Tasas de Cambio","bancos":"Bancos","cuentas_bancarias":"Cuentas Bancarias",
                 "chequeras":"Chequeras","cheques_propios":"Cheques Propios","cheques_clientes":"Cheques de Clientes",
                 "causas_movimientos_financieros":"Causas Financieras","movimientos_financieros":"Movimientos Financieros",
                 "depositos_bancarios":"Depósitos Bancarios","conciliaciones_bancarias":"Conciliaciones Bancarias",
                 "cambio_divisas":"Cambio de Divisas","conceptos_financieros":"Conceptos Financieros"},
    "contabilidad": {"asientos_contables":"Asientos Contables","cierres_contables":"Cierre de períodos"},
    "configuracion": {"opciones_generales":"Opciones Generales","empresas":"Empresas","sucursales":"Sucursales",
                      "depositos":"Depósitos","computadoras":"Computadoras","cajas":"Cajas",
                      "rangos_seriales":"Rangos Seriales","usuarios":"Usuarios","monedas":"Monedas",
                      "medios_pago":"Medios de Pago","tipos_pago":"Tipos de Pago",
                      "medios_sucursal":"Medios por Sucursal","terminos_pago":"Términos de Pago"},
}
TRANSACTIONS = set("recibos_venta ventas ordenes_venta notas vales entradas_stock salidas_stock traslados_stock conteos cierre_stock ordenes_compra compras solicitudes_nc chequeras movimientos_financieros depositos_bancarios conciliaciones_bancarias cambio_divisas asientos_contables cierres_contables".split())
READ_ONLY = {"mi_caja","movimientos_caja","sesiones","stock","costos_articulos","movimientos_stock"}


def configure_catalog(accounting, plans):
    for module, records in RECORDS.items():
        for key,label in records.items():
            actions = REGISTER_ACTIONS if key in TRANSACTIONS else MASTER_ACTIONS
            if key in READ_ONLY:
                actions = ("ver",)
            elif key == "pos":
                actions = ("ver","crear")
            elif key == "opciones_generales":
                actions = ("ver","editar")
            CATALOG[module]["registros"][key] = (label,actions)
    for key,label in accounting.items():
        CATALOG["contabilidad"]["registros"][key] = (label,MASTER_ACTIONS)
    for key,spec in plans.items():
        CATALOG["contabilidad"]["registros"][key] = (spec[0],MASTER_ACTIONS)


REPORTS = {
    "ventas": {"sale_invoice_report": ("Listado de Facturas de Venta", ("ver","imprimir","exportar"))},
    "compras": {"purchase_invoice_report": ("Listado de Facturas de Compra", ("ver","imprimir","exportar"))},
    "finanzas": {
        "bank_ledger_report": ("Mayor de Bancos", ("ver","imprimir")),
        "accounts_receivable": ("Cuentas a Cobrar", ("ver","imprimir","exportar")),
        "accounts_payable": ("Cuentas a Pagar", ("ver","imprimir","exportar")),
    },
    "contabilidad": {
        "journal_report": ("Libro Diario", ("ver","imprimir")),
        "ledger_report": ("Libro Mayor", ("ver","imprimir")),
        "vat_ventas": ("Libro Ventas IVA", ("ver","imprimir")),
        "vat_compras": ("Libro Compras IVA", ("ver","imprimir")),
        "dnit_balance": ("Balance General", ("ver","imprimir")),
        "dnit_analitico": ("Balance Analítico", ("ver","imprimir")),
        "dnit_resultados": ("Estado de Resultados", ("ver","imprimir")),
        "fiscal_inventory_articulos": ("Planilla de Inventario (Artículos)", ("ver","imprimir")),
        "fiscal_inventory_clientes": ("Planilla de Inventario (Clientes)", ("ver","imprimir")),
        "fiscal_inventory_proveedores": ("Planilla de Inventario (Proveedores)", ("ver","imprimir")),
        "marangatu_report": ("Registro de Comprobantes", ("ver","exportar")),
    },
}
for module, reports in REPORTS.items():
    CATALOG[module]["reportes"].update(reports)

RECORD_ENDPOINTS = {
    "accounting_closure":"cierres_contables", "manual_journal":"asientos_contables", "journal_quote":"asientos_contables",
    "supplier_credit_requests":"solicitudes_nc", "my_box":"mi_caja", "box_movements":"movimientos_caja",
    "opening":"mi_caja", "shift":"mi_caja", "cheque_book_state":"chequeras", "cheque_print_template":"chequeras",
    "own_cheque_print":"cheques_propios", "article_options":"opciones_generales",
    "financial_movement":"movimientos_financieros", "bank_deposit":"depositos_bancarios",
    "bank_reconciliation":"conciliaciones_bancarias", "bank_reconciliation_lines":"conciliaciones_bancarias", "purchase_edit":"compras", "purchase_state":"compras",
    "sale_order":"ordenes_venta", "purchase_order":"ordenes_compra", "quick_sale":"pos",
    "sale_edit":"ventas", "delete_sale":"ventas", "approve_sale":"ventas", "sale_state":"ventas",
    "credit_edit":"notas", "delete_credit":"notas", "approve_credit":"notas", "credit_state":"notas",
    "credit_invoice_choices":"notas", "sale_cheque_choices":"ventas",
    "count_articles":"conteos", "count_new":"conteos", "count_pdf":"conteos", "count_edit":"conteos",
    "logistics_closure":"cierre_stock", "currency_exchange":"cambio_divisas",
    "currency_exchange_list":"cambio_divisas", "currency_exchange_new":"cambio_divisas", "exchange_quote":"cambio_divisas",
    "sales_receipts":"recibos_venta", "sales_receipt":"recibos_venta", "sales_receipt_data":"recibos_venta",
    "sales_receipt_print":"recibos_venta",
    "purchase_vouchers":"vales", "purchase_voucher":"vales",
}
SECTION_ENDPOINTS = {"listing","blank_record","inventory_view","invoice_rate_preview","document_new","stock_document",
                     "confirm_sale_print"}
FIXED_ACTIONS = {"catalog_delete":"borrar","delete_sale":"borrar","delete_credit":"borrar",
                 "approve_sale":"aprobar","approve_credit":"aprobar","opening":"crear","count_new":"crear",
                 "currency_exchange_new":"crear","document_new":"crear",
                 "document_print_direct":"ver","confirm_sale_print":"ver"}
CREATE_ENDPOINTS = {"accounting_closure","manual_journal","financial_movement","bank_deposit","bank_reconciliation","sale_order","purchase_order",
                    "sales_receipt","stock_document"}
EDIT_ENDPOINTS = {"edit","purchase_edit","sale_edit","credit_edit","article_options","cheque_print_template"}
# Only hard-coded table names and columns are used for matching individual records.
OWNERSHIP = {
    "ventas": ("documentos","sucursal","creado_por"), "compras": ("documentos","sucursal","creado_por"),
    "notas": ("documentos","sucursal","creado_por"),
    "ordenes_venta": ("ordenes_venta","sucursal","creado_por"),
    "ordenes_compra": ("ordenes_compra","sucursal","creado_por"),
    "recibos_venta": ("recibos_venta","sucursal","creado_por"),
    "vales": ("vales","sucursal","creado_por"),
    "movimientos_financieros": ("movimientos_financieros","sucursal","creado_por"),
    "cambio_divisas": ("cambios_divisas","sucursal","creado_por"),
    "asientos_contables": ("asientos_contables","sucursal","creado_por"),
    "conteos": ("conteos","sucursal","creado_por"),
}
STOCK_RECORDS = {"entradas_stock","salidas_stock","traslados_stock"}
for key in STOCK_RECORDS:
    OWNERSHIP[key] = ("documentos_stock","sucursal","creado_por")

INTEGRATED = {"pagos_proveedores", "perfiles", "asignaciones"}
ROUTINES = {"limpieza_datos": "Limpieza de datos"}
SPECIAL = {"consultar_historia": "Consultar historia de registros"}
OPERATION_MODULES = {"rutinas": {"limpieza_datos": "configuracion"}, "especiales": {}}
VISIBILITY = {"todos": "Todos los registros", "sucursal": "Solo registros de la sucursal",
              "usuario": "Solo registros del usuario"}


def effective_policy(profiles, group, key, module=None):
    result, scope = set(), "todos"
    if group in OPERATION_MODULES:
        module = OPERATION_MODULES[group].get(key)
    ordinary = group in ("registros","reportes")
    all_actions = CATALOG[module][group][key][1] if ordinary else ("ejecutar",)
    for profile in profiles:
        policy = profile["politica"].get(group, {})
        module_total = (module in profile["politica"].get("modulos", [])
                        and profile["politica"].get("modo_modulos", {}).get(module) == "total")
        if module_total or (ordinary and profile["modo"] == "total"):
            result, scope = set(all_actions), "todos"
        elif key in policy and (group in ("rutinas","especiales") or module in profile["politica"].get("modulos", [])):
            resource_total = ordinary and profile["politica"].get("modo_"+group, {}).get(key) == "total"
            result = set(all_actions if resource_total else policy[key])
            scope = profile["politica"].get("visibilidad", {}).get(key,"todos") if group == "registros" else "todos"
        elif group == "rutinas" and key not in policy and key in profile["politica"].get("especiales", {}):
            result = set(profile["politica"]["especiales"][key])
    return result, scope


def effective(profiles, group, key, module=None):
    return effective_policy(profiles,group,key,module)[0]


def install(app, one, rows, sql, connection, admin, csrf_json):
    def installed():
        return g.get("multi_company") and one(
            "SELECT to_regclass('public.seguridad_perfiles') IS NOT NULL AS ok")["ok"]

    def profiles():
        if "security_profiles" not in g:
            g.security_profiles = rows("""SELECT p.modo,p.politica FROM seguridad_perfiles p
                JOIN seguridad_asignaciones a ON (a.empresa_id,a.perfil)=(p.empresa_id,p.id)
                WHERE a.usuario=%s AND p.activo ORDER BY a.prioridad""", g.user["id"]) if installed() else []
        return g.security_profiles

    def allowed(group, key, action, module=None):
        return bool(g.get("user") and (admin() or action in effective(profiles(), group, key, module)))

    def guard(group, key, action, module=None):
        if not allowed(group,key,action,module):
            abort(403)

    def visibility(key, module):
        return "todos" if admin() else effective_policy(profiles(),"registros",key,module)[1]

    def principal():
        if not g.get("user"):
            return ""
        for profile in reversed(profiles()):
            key = profile["politica"].get("principal")
            if key in CATALOG and (admin() or any(
                allowed(group, resource, "ver", key)
                for group in ("registros","reportes") for resource in CATALOG[key][group]
                if resource not in {"empresas","usuarios"}
            )):
                return key
        return ""

    def resource_module(group,key):
        return next((module for module,data in CATALOG.items() if key in data[group]),None)

    def record_allowed(key, action="ver"):
        module = resource_module("registros",key)
        return bool(module and allowed("registros",key,action,module))

    def scope_filter(key, alias):
        module = resource_module("registros",key)
        scope = visibility(key,module)
        if scope == "todos":
            return "true", []
        if key not in OWNERSHIP:
            return "false", []
        table, branch, creator = OWNERSHIP[key]
        column, value = (branch,g.user["sucursal"]) if scope == "sucursal" else (creator,g.user["usuario"])
        return f"EXISTS (SELECT 1 FROM {table} scope_row WHERE scope_row.id={alias}.id AND scope_row.{column}=%s)", [value]

    @app.before_request
    def enforce_profiles():
        if not g.get("user") or admin() or not installed():
            return
        endpoint = request.endpoint
        if endpoint in {None,"home","home_image","module_menu","dashboard","logout","change_password","company_logo",
                        "configure_box","release_box","security_profile_list","security_profile","security_assignments",
                        "supplier_payments","supplier_payment","supplier_payment_data","supplier_payment_print",
                        "own_cheques_report","cleanup_data","record_history","history_reports"}:
            return
        args = request.view_args or {}
        report = endpoint if any(endpoint in reports for reports in REPORTS.values()) else None
        if endpoint == "vat_book":
            report = "vat_" + args["section"]
        if endpoint == "dnit_statement":
            report = "dnit_" + args["kind"]
        if endpoint == "fiscal_auxiliary_inventory":
            report = "fiscal_inventory_" + args["kind"]
        if endpoint == "accounts_balance_report":
            report = {"cobrar": "accounts_receivable", "pagar": "accounts_payable"}.get(args.get("kind"))
        if report:
            module = resource_module("reportes",report)
            guard("reportes",report,"ver",module)
            if request.args.get("exportar"):
                guard("reportes",report,"exportar",module)
            g.profile_report_print = allowed("reportes",report,"imprimir",module)
            g.profile_authorized = True
            return
        key = RECORD_ENDPOINTS.get(endpoint)
        item = args.get("item") or args.get("sid")
        if endpoint in SECTION_ENDPOINTS:
            key = args.get("section")
        if endpoint in {"catalog_view","catalog_delete","edit"}:
            key = args.get("table")
        if endpoint in {"document_view","invoice_status","document_receipt","document_print_direct"}:
            doc = one("SELECT tipo FROM documentos WHERE id=%s",item)
            key = {"Compra":"compras","Venta":"ventas","Nota de crédito":"notas"}.get(doc["tipo"]) if doc else None
        if endpoint in {"article_search","pos_customers","sale_discount_preview"}:
            if not any(record_allowed(resource,action) for resource in ("pos","ventas","compras","ordenes_venta","ordenes_compra","notas")
                       for action in ("crear","editar")):
                abort(403)
            return
        if key in {"usuarios","empresas"} and request.method == "POST":
            abort(403)
        if not key or not record_allowed(key):
            abort(403)
        action = FIXED_ACTIONS.get(endpoint)
        if not action and (request.method == "POST" or endpoint in EDIT_ENDPOINTS
                           or endpoint in CREATE_ENDPOINTS and not item or request.args.get("editar") == "1"):
            submitted = request.form.get("accion", "")
            if endpoint not in EDIT_ENDPOINTS and submitted in ("aprobar","desaprobar","anular","borrar"):
                action = submitted
            else:
                action = "crear" if not item and (endpoint == "edit" or endpoint in CREATE_ENDPOINTS) else "editar"
                if endpoint == "quick_sale":
                    action = "crear"
        if action and not record_allowed(key,action):
            abort(403)
        if item:
            clause, params = scope_filter(key,"scoped")
            if clause != "true" and not one(f"SELECT 1 FROM (SELECT %s::bigint AS id) scoped WHERE {clause}",item,*params):
                abort(404)
        if request.args.get("copiar") and visibility(key,resource_module("registros",key)) != "todos":
            abort(403)
        if endpoint == "listing" and request.args.get("vista") == "arbol" and visibility(key,resource_module("registros",key)) != "todos":
            abort(403)
        if request.method == "POST" and visibility(key,resource_module("registros",key)) == "sucursal":
            if not g.user["sucursal"] or (request.form.get("sucursal") and request.form.get("sucursal",type=int) != g.user["sucursal"]):
                abort(403)
        g.profile_authorized = True

    @app.cli.command("actualizar-seguridad")
    def actualizar_seguridad():
        from pathlib import Path
        with connection() as db:
            db.execute(Path(__file__).with_name("migracion_seguridad.sql").read_text(encoding="utf-8"))
            for table in ("seguridad_perfiles", "seguridad_asignaciones", "seguridad_auditoria"):
                check = db.execute("""SELECT relrowsecurity AND has_table_privilege('nawa_operativo',oid,'SELECT') AS ok
                    FROM pg_class WHERE oid=to_regclass(%s)""", ("public."+table,)).fetchone()
                if not check or not check["ok"]:
                    raise RuntimeError(f"No se verificó la protección de {table}.")
        print("Seguridad instalada y verificada.")

    def audit(resource, subject, action, before, after):
        sql("""INSERT INTO seguridad_auditoria(recurso,registro,accion,actor,anterior,nuevo)
               VALUES(%s,%s,%s,%s,%s,%s)""",resource,subject,action,g.user["id"],csrf_json(before),csrf_json(after))

    @app.get("/seguridad/perfiles")
    def security_profile_list():
        if not installed():
            abort(404)
        guard("registros","perfiles","ver","seguridad")
        scope = visibility("perfiles","seguridad")
        records = rows("""SELECT * FROM seguridad_perfiles
            WHERE %s='todos' OR (%s='usuario' AND creado_por=%s) ORDER BY codigo""",
            scope,scope,g.user["id"])
        return render_template("security_profiles.html", records=records, allowed=allowed)

    @app.route("/seguridad/perfiles/nuevo", defaults={"item":None}, methods=["GET","POST"])
    @app.route("/seguridad/perfiles/<int:item>", methods=["GET","POST"])
    def security_profile(item):
        if not installed():
            abort(404)
        guard("registros","perfiles","ver","seguridad")
        current = one("SELECT * FROM seguridad_perfiles WHERE id=%s" +
                      (" FOR UPDATE" if request.method=="POST" else ""),item) if item else None
        scope = visibility("perfiles","seguridad")
        if current and (scope == "sucursal" or (scope == "usuario" and current["creado_por"] != g.user["id"])):
            abort(404)
        if item and not current:
            abort(404)
        if request.method=="POST":
            if not admin():
                abort(403)
            action = request.form.get("accion")
            if action == "borrar" and current:
                if one("SELECT 1 FROM seguridad_asignaciones WHERE perfil=%s",item):
                    raise ValueError("Retirá el perfil de sus usuarios antes de borrarlo.")
                audit("perfil",item,"borrar",current["politica"],None)
                sql("DELETE FROM seguridad_perfiles WHERE id=%s",item)
                g.db.commit()
                return redirect(url_for("security_profile_list"))
            code = request.form.get("codigo","").strip()
            name = request.form.get("nombre","").strip()
            mode = request.form.get("modo")
            if not code or not name or mode not in ("total","controlado"):
                raise ValueError("Completá código, nombre y tipo de acceso.")
            policy = {"modulos":[key for key in CATALOG if request.form.get("modulo."+key)],
                      "registros":{},"reportes":{},"rutinas":{},"especiales":{},"visibilidad":{}}
            module_modes = {key: request.form.get("modo_modulo."+key,"controlado") for key in CATALOG}
            if any(mode not in ("total","controlado") for mode in module_modes.values()):
                raise ValueError("Seleccioná un tipo de acceso válido para cada módulo.")
            policy["modo_modulos"] = module_modes
            principal_choices = request.form.getlist("principal")
            if len(principal_choices) > 1:
                raise ValueError("Seleccioná un solo módulo principal.")
            principal_key = next(iter(principal_choices), None)
            if principal_key in CATALOG:
                policy["principal"] = principal_key
            for module,data in CATALOG.items():
                for group in ("registros","reportes"):
                    for key,(_,actions) in data[group].items():
                        prefix = f"{group}.{key}"
                        if request.form.get(prefix):
                            policy[group][key] = [a for a in actions if request.form.get(prefix+"."+a)]
                            resource_mode = request.form.get(f"modo_{group}.{key}", "controlado")
                            if resource_mode not in ("total", "controlado"):
                                raise ValueError("Seleccioná un tipo de acceso válido.")
                            policy.setdefault("modo_"+group, {})[key] = resource_mode
                            if group == "registros":
                                scope = request.form.get("visibilidad."+key, "todos")
                                if scope not in VISIBILITY:
                                    raise ValueError("Seleccioná una visibilidad válida.")
                                policy["visibilidad"][key] = scope
            for group, items in (("rutinas", ROUTINES), ("especiales", SPECIAL)):
                for key in items:
                    decision = request.form.get(f"{group}.{key}", "")
                    if decision in ("permitido","denegado"):
                        policy[group][key] = ["ejecutar"] if decision == "permitido" else []
            active = "activo" in request.form
            old = dict(codigo=current["codigo"], nombre=current["nombre"], activo=current["activo"],
                       modo=current["modo"], politica=current["politica"]) if current else None
            actor = g.user["id"]
            if current:
                sql("""UPDATE seguridad_perfiles SET codigo=%s,nombre=%s,activo=%s,modo=%s,politica=%s,
                    actualizado_en=now(),actualizado_por=%s WHERE id=%s""",code,name,active,mode,csrf_json(policy),actor,item)
            else:
                item = one("""INSERT INTO seguridad_perfiles(codigo,nombre,activo,modo,politica,creado_por)
                    VALUES(%s,%s,%s,%s,%s,%s) RETURNING id""",code,name,active,mode,csrf_json(policy),actor)["id"]
            audit("perfil",item,"guardar",old,dict(codigo=code,nombre=name,activo=active,modo=mode,politica=policy))
            g.db.commit()
            return redirect(url_for("security_profile",item=item),code=303)
        if not item and not admin():
            abort(403)
        history = rows("""SELECT accion,actor,fecha,anterior,nuevo FROM seguridad_auditoria
            WHERE recurso='perfil' AND registro=%s ORDER BY id DESC""",item) if item else []
        return render_template("security_profile.html", profile=current or {}, catalog=CATALOG,
                               special=SPECIAL, routines=ROUTINES, visibility_choices=VISIBILITY, integrated=INTEGRATED, history=history, editable=admin() and (not item or request.args.get("editar") == "1"))

    @app.route("/seguridad/asignaciones", methods=["GET","POST"])
    def security_assignments():
        if not installed():
            abort(404)
        guard("registros","asignaciones","ver","seguridad")
        if visibility("asignaciones","seguridad") != "todos":
            abort(403)
        user = request.values.get("usuario",type=int)
        account = one("SELECT id FROM usuarios WHERE id=%s" +
                      (" FOR UPDATE" if request.method=="POST" else ""),user) if user else None
        if user and not account:
            abort(404)
        assigned = rows("SELECT perfil FROM seguridad_asignaciones WHERE usuario=%s ORDER BY prioridad",user)
        before = [row["perfil"] for row in assigned]
        if request.method=="POST":
            if not admin() or not account:
                abort(403)
            raw = request.form.getlist("perfiles")
            if any(not value.isascii() or not value.isdecimal() for value in raw):
                raise ValueError("Seleccioná perfiles válidos.")
            after = [int(value) for value in raw]
            if len(after)!=len(set(after)) or (after and len(rows(
                "SELECT id FROM seguridad_perfiles WHERE id=ANY(%s::bigint[]) AND (activo OR id=ANY(%s::bigint[])) FOR SHARE",after,before)) != len(after)):
                raise ValueError("Revisá los perfiles elegidos y quitá duplicados.")
            sql("DELETE FROM seguridad_asignaciones WHERE usuario=%s",user)
            for priority,profile in enumerate(after,1):
                sql("INSERT INTO seguridad_asignaciones(usuario,perfil,prioridad) VALUES(%s,%s,%s)",user,profile,priority)
            audit("usuario",user,"asignar",before,after)
            g.db.commit()
            return redirect(url_for("security_assignments",usuario=user),code=303)
        return render_template("security_assignments.html", users=rows("SELECT id,nombre FROM usuarios ORDER BY nombre"),
            records=rows("SELECT id,codigo,nombre,activo FROM seguridad_perfiles ORDER BY codigo"),
            user=user, assigned=before, editable=admin(), history=rows("""SELECT fecha,actor,anterior,nuevo
                FROM seguridad_auditoria WHERE recurso='usuario' AND registro=%s ORDER BY id DESC""",user) if user else [])

    @app.context_processor
    def security_context():
        return {"security_installed": installed, "security_allowed": allowed, "security_principal": principal, "security_record_allowed": record_allowed}

    return guard, visibility, record_allowed, scope_filter, installed
