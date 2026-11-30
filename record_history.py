from pathlib import Path

from flask import abort, g, redirect, render_template, request, url_for

RECORDS = {"pagos_proveedores": "Pagos a Proveedores", "seguridad_perfiles": "Perfiles de Acceso",
           "recibos_venta": "Recibos de Venta", "documentos": "Facturas y Notas",
           "documentos_stock": "Movimientos de Stock", "asientos_contables": "Asientos Contables",
           "ordenes_venta": "Pedidos de Venta", "ordenes_compra": "Órdenes de Compra",
           "movimientos_financieros": "Movimientos Financieros"}
REPORTS = {"own_cheques_report": "Listado de Cheques Propios", "bank_ledger_report": "Mayor de Bancos",
           "purchase_invoice_report": "Listado de Facturas de Compra", "sale_invoice_report": "Listado de Facturas de Venta"}


def install(app, one, rows, sql, connection, admin, guard, jsonb):
    def config():
        if "history_config" not in g:
            g.history_config = one("SELECT activo,modos FROM historia_config WHERE empresa_id=%s",g.user["empresa"]) if (
                g.get("multi_company") and one(
                    "SELECT to_regclass('public.historia_config') IS NOT NULL AS ok")["ok"]
            ) else None
        return g.history_config

    def installed():
        if "history_schema" not in g:
            g.history_schema = bool(g.get("user") and g.get("multi_company") and one(
                "SELECT to_regclass('public.historia_config') IS NOT NULL AS ok")["ok"])
        return g.history_schema

    @app.cli.command("actualizar-historia")
    def update_history():
        with connection() as db:
            db.execute(Path(__file__).with_name("migracion_historia.sql").read_text(encoding="utf-8"))
            for table in ("historia_config", "historia_eventos"):
                checked = db.execute("""SELECT relrowsecurity AND
                    has_table_privilege('nawa_operativo',oid,'SELECT') AS ok
                    FROM pg_class WHERE oid=to_regclass(%s)""",("public."+table,)).fetchone()
                if not checked or not checked["ok"]:
                    raise RuntimeError(f"No se verificó la política de {table}.")
        print("Historia de registros instalada.")

    @app.route("/seguridad/historia/opciones", methods=["GET", "POST"])
    def history_options():
        if not g.get("multi_company") or not admin():
            abort(403)
        if not one("SELECT to_regclass('public.historia_config') IS NOT NULL AS ok")["ok"]:
            abort(404, description="Ejecutá actualizar-historia.")
        available = {key:label for key,label in RECORDS.items() if one(
            "SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass(%s) AND tgname='nawa_historia') AS ok",
            ("public."+key))["ok"]}
        if request.method == "POST":
            modes = {key:request.form.get(key,"") for key in (*available,*REPORTS)}
            if any(mode not in ("","eventos","versiones") for mode in modes.values()):
                abort(400)
            sql("""INSERT INTO historia_config(empresa_id,activo,modos) VALUES(%s,%s,%s)
                ON CONFLICT(empresa_id) DO UPDATE SET activo=excluded.activo,modos=excluded.modos""",
                g.user["empresa"],"activo" in request.form,jsonb(modes))
            g.db.commit()
            return redirect(url_for("history_options"),code=303)
        return render_template("history_options.html", records=available,reports=REPORTS,
                               config=config() or {"activo":False,"modos":{}})

    @app.get("/seguridad/historia/<resource>/<int:item>")
    def record_history(resource,item):
        guard("especiales","consultar_historia","ejecutar")
        if resource not in RECORDS or not installed():
            abort(404)
        events = rows("""SELECT h.*,u.nombre AS autor FROM historia_eventos h
            LEFT JOIN usuarios u ON (u.empresa_id,u.id)=(h.empresa_id,h.usuario)
            WHERE h.empresa_id=%s AND h.recurso=%s AND h.registro=%s ORDER BY h.id DESC""",
            g.user["empresa"],resource,item)
        for event in events:
            old, new = event["anterior"] or {}, event["nuevo"] or {}
            event["changes"] = [(key,old.get(key),new.get(key))
                                for key in sorted(old.keys() | new.keys()) if old.get(key)!=new.get(key)]
        return render_template("record_history.html", title=RECORDS[resource], item=item, events=events)

    @app.get("/seguridad/historia/reportes")
    def history_reports():
        guard("especiales","consultar_historia","ejecutar")
        if not installed():
            abort(403)
        events = rows("""SELECT h.*,u.nombre AS autor FROM historia_eventos h
            LEFT JOIN usuarios u ON (u.empresa_id,u.id)=(h.empresa_id,h.usuario)
            WHERE h.empresa_id=%s AND h.registro IS NULL ORDER BY h.id DESC LIMIT 200""",g.user["empresa"])
        for event in events:
            event["changes"] = [("Reporte",None,REPORTS.get(event["recurso"],event["recurso"]))]
        return render_template("record_history.html", title="Reportes", item="", events=events)

    @app.after_request
    def log_report(response):
        resource = request.endpoint
        if resource not in REPORTS or not g.get("user") or response.status_code != 200:
            return response
        export = request.args.get("exportar")
        if not export and request.args.get("imprimir") != "1":
            return response
        setting = config()
        if setting and setting["activo"] and setting["modos"].get(resource):
            filters = {key:values for key,values in request.args.lists() if key not in {"csrf"}}
            sql("""INSERT INTO historia_eventos(empresa_id,recurso,accion,usuario,nuevo)
                VALUES(%s,%s,%s,%s,%s)""",g.user["empresa"],resource,
                "Exportar" if export else "Ejecutar",g.user["id"],jsonb(filters))
            g.db.commit()
        return response

    @app.context_processor
    def history_context():
        return {"history_installed":installed}
