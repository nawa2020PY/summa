CREATE TABLE IF NOT EXISTS public.historia_config (
 empresa_id bigint PRIMARY KEY DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
 activo boolean NOT NULL, modos jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.historia_eventos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 empresa_id bigint NOT NULL REFERENCES public.empresas(id),
 recurso text NOT NULL, registro bigint, accion text NOT NULL,
 usuario bigint, fecha timestamptz NOT NULL DEFAULT clock_timestamp(),
 anterior jsonb, nuevo jsonb
);
CREATE INDEX IF NOT EXISTS historia_recurso_idx ON public.historia_eventos(empresa_id,recurso,registro,id DESC);
ALTER TABLE public.historia_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historia_eventos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS historia_empresa ON public.historia_config;
CREATE POLICY historia_empresa ON public.historia_config TO nawa_operativo USING (empresa_id=public.nawa_empresa());
DROP POLICY IF EXISTS historia_empresa ON public.historia_eventos;
CREATE POLICY historia_empresa ON public.historia_eventos TO nawa_operativo USING (empresa_id=public.nawa_empresa());
GRANT SELECT,INSERT,UPDATE ON public.historia_config TO nawa_operativo;
GRANT SELECT,INSERT ON public.historia_eventos TO nawa_operativo;
GRANT USAGE ON SEQUENCE public.historia_eventos_id_seq TO nawa_operativo;

ALTER TABLE public.historia_eventos ADD COLUMN IF NOT EXISTS detalle text;
ALTER TABLE public.historia_eventos ADD COLUMN IF NOT EXISTS transaccion bigint;
ALTER TABLE public.historia_eventos ALTER COLUMN transaccion SET DEFAULT txid_current();
CREATE OR REPLACE FUNCTION public.nawa_historia_clave(tabla text, fila jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
 SELECT CASE tabla
  WHEN 'documentos' THEN CASE fila->>'tipo' WHEN 'Venta' THEN 'ventas' WHEN 'Compra' THEN 'compras'
    WHEN 'Nota de crédito' THEN 'notas' ELSE tabla END
  WHEN 'documentos_stock' THEN CASE fila->>'tipo' WHEN 'Entrada' THEN 'entradas_stock'
    WHEN 'Salida' THEN 'salidas_stock' WHEN 'Traslado' THEN 'traslados_stock' ELSE tabla END
  ELSE tabla END
$$;
CREATE OR REPLACE FUNCTION public.nawa_historia_registro() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 previo jsonb; actual jsonb; fila jsonb; empresa bigint; modo text; operacion text; clave text;
BEGIN
 IF TG_OP <> 'INSERT' THEN previo := to_jsonb(OLD) - 'clave_hash'; END IF;
 IF TG_OP <> 'DELETE' THEN actual := to_jsonb(NEW) - 'clave_hash'; END IF;
 fila := coalesce(actual,previo);
 empresa := coalesce((fila->>'empresa_id')::bigint,(fila->>'empresa')::bigint,
   CASE WHEN TG_TABLE_NAME='empresas' THEN (fila->>'id')::bigint END,
   nullif(current_setting('nawa.empresa',true),'')::bigint);
 IF empresa IS NULL OR (fila->>'id') IS NULL THEN RETURN NULL; END IF;
 clave := public.nawa_historia_clave(TG_TABLE_NAME,fila);
 SELECT modos->>clave INTO modo FROM public.historia_config WHERE empresa_id=empresa AND activo;
 IF modo IN ('eventos','versiones') AND previo IS DISTINCT FROM actual THEN
  operacion := CASE TG_OP WHEN 'INSERT' THEN 'Crear' WHEN 'DELETE' THEN 'Borrar' ELSE
    CASE
      WHEN previo ? 'estado' AND previo->>'estado' IS DISTINCT FROM actual->>'estado' THEN
        CASE actual->>'estado' WHEN 'aprobado' THEN 'Aprobar' WHEN 'anulado' THEN 'Anular'
          WHEN 'pendiente' THEN 'Desaprobar' ELSE 'Editar' END
      WHEN coalesce((actual->>'anulado')::boolean,false) AND NOT coalesce((previo->>'anulado')::boolean,false) THEN 'Anular'
      WHEN coalesce((actual->>'aprobado')::boolean,false) AND NOT coalesce((previo->>'aprobado')::boolean,false) THEN 'Aprobar'
      WHEN coalesce((previo->>'aprobado')::boolean,false) AND NOT coalesce((actual->>'aprobado')::boolean,false) THEN 'Desaprobar'
      ELSE 'Editar' END END;
  INSERT INTO public.historia_eventos(empresa_id,recurso,registro,accion,usuario,anterior,nuevo)
  VALUES(empresa,clave,(fila->>'id')::bigint,operacion,
         nullif(current_setting('nawa.usuario',true),'')::bigint,
         CASE WHEN modo='versiones' THEN previo END,CASE WHEN modo='versiones' THEN actual END);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.nawa_historia_registro() FROM PUBLIC;
DO $$
DECLARE tabla text;
BEGIN
 FOREACH tabla IN ARRAY ARRAY[
  'pagos_proveedores','seguridad_perfiles','recibos_venta','documentos','documentos_stock','asientos_contables',
  'ordenes_venta','ordenes_compra','movimientos_financieros','canales_venta','clientes','grupos_clientes',
  'listas_precios','precios','descuentos','articulos','grupos_articulos','tipos_clasificacion','clasificaciones',
  'causas_stock','conteos','proveedores','grupos_proveedores','solicitudes_nc_proveedor','tasas_cambio','bancos',
  'cuentas_bancarias','chequeras','cheques_propios','cheques_clientes','causas_movimientos_financieros','depositos_bancarios','conciliaciones_bancarias',
  'cambios_divisas','conceptos_financieros','cierres_contables','centros_costos','centros_beneficios',
  'cuentas_contables','modelos_presentacion_contable','rubros_presentacion_contable','cuentas_rubros_presentacion',
  'empresas','sucursales','depositos','computadoras','cajas','rangos_seriales','usuarios','monedas',
  'unidades_medida','medios_pago','tipos_pago','medios_sucursal','terminos_pago'] LOOP
  IF to_regclass('public.' || tabla) IS NOT NULL AND EXISTS (
     SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=tabla AND column_name='id') THEN
   EXECUTE format('DROP TRIGGER IF EXISTS nawa_historia ON public.%I',tabla);
   EXECUTE format('CREATE TRIGGER nawa_historia AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.nawa_historia_registro()',tabla);
  END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.nawa_historia_limpiar(fila jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) FROM jsonb_each(fila)
 WHERE key !~ '^(id|empresa_id|empresa|creado_.*|editado_.*|modificado_.*|actualizado_.*|revision|cuenta_.*|.*_aplicad[ao]|inventario_devolucion|iva_recuperable.*|centro_costo_compra|costo_unitario_pyg|costo_sin_iva_pyg)$'
$$;
CREATE OR REPLACE FUNCTION public.nawa_historia_detalle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 previo jsonb; actual jsonb; fila jsonb; padre bigint; empresa bigint; clave text; modo text;
BEGIN
 IF TG_OP <> 'INSERT' THEN previo := to_jsonb(OLD); END IF;
 IF TG_OP <> 'DELETE' THEN actual := to_jsonb(NEW); END IF;
 fila := coalesce(actual,previo);
 IF previo IS NOT NULL THEN previo := public.nawa_historia_limpiar(previo); END IF;
 IF actual IS NOT NULL THEN actual := public.nawa_historia_limpiar(actual); END IF;
 IF previo IS NOT DISTINCT FROM actual THEN RETURN NULL; END IF;
 padre := (fila->>TG_ARGV[1])::bigint;
 empresa := coalesce((fila->>'empresa_id')::bigint,nullif(current_setting('nawa.empresa',true),'')::bigint);
 IF padre IS NULL OR empresa IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.historia_config WHERE empresa_id=empresa AND activo) THEN RETURN NULL; END IF;
 EXECUTE format('SELECT public.nawa_historia_clave(%L,to_jsonb(p)) FROM public.%I p WHERE p.id=$1',TG_ARGV[0],TG_ARGV[0])
   INTO clave USING padre;
 IF clave IS NULL THEN RETURN NULL; END IF;
 SELECT modos->>clave INTO modo FROM public.historia_config WHERE empresa_id=empresa;
 IF modo IN ('eventos','versiones') THEN
  INSERT INTO public.historia_eventos(empresa_id,recurso,registro,accion,usuario,anterior,nuevo,detalle)
  VALUES(empresa,clave,padre,CASE TG_OP WHEN 'INSERT' THEN 'Crear' WHEN 'DELETE' THEN 'Borrar' ELSE 'Editar' END,
         nullif(current_setting('nawa.usuario',true),'')::bigint,
         CASE WHEN modo='versiones' THEN previo END,CASE WHEN modo='versiones' THEN actual END,TG_TABLE_NAME);
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.nawa_historia_detalle() FROM PUBLIC;
DO $$
DECLARE detalle record;
BEGIN
 FOR detalle IN SELECT * FROM (VALUES
  ('documento_articulos','documentos','documento'),('documento_pagos','documentos','documento'),
  ('documento_vencimientos','documentos','documento'),('documentos_stock_detalle','documentos_stock','documento'),
  ('orden_compra_articulos','ordenes_compra','orden'),('orden_venta_articulos','ordenes_venta','orden'),
  ('movimiento_financiero_conceptos','movimientos_financieros','movimiento'),
  ('movimiento_financiero_pagos','movimientos_financieros','movimiento'),
  ('depositos_bancarios_valores','depositos_bancarios','deposito'),
  ('conciliacion_partidas','conciliaciones_bancarias','conciliacion'),
  ('plantillas_impresion_cheques','chequeras','chequera'),
  ('asiento_partidas','asientos_contables','asiento'),('conteo_articulos','conteos','conteo'),
  ('recibos_cheques','recibos_venta','recibo'),('pagos_proveedores_cheques','pagos_proveedores','pago'),
  ('descuento_articulos','descuentos','descuento'),('seguridad_asignaciones','seguridad_perfiles','perfil')
 ) AS t(tabla,padre,columna) LOOP
  IF to_regclass('public.' || detalle.tabla) IS NOT NULL AND to_regclass('public.' || detalle.padre) IS NOT NULL THEN
   EXECUTE format('DROP TRIGGER IF EXISTS nawa_historia_detalle ON public.%I',detalle.tabla);
   EXECUTE format('CREATE TRIGGER nawa_historia_detalle AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.nawa_historia_detalle(%L,%L)',
     detalle.tabla,detalle.padre,detalle.columna);
  END IF;
 END LOOP;
END $$;
