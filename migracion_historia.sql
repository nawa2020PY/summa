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

CREATE OR REPLACE FUNCTION public.nawa_historia_registro() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
 previo jsonb; actual jsonb; fila jsonb; empresa bigint; modo text; operacion text;
BEGIN
 IF TG_OP <> 'INSERT' THEN previo := to_jsonb(OLD); END IF;
 IF TG_OP <> 'DELETE' THEN actual := to_jsonb(NEW); END IF;
 fila := coalesce(actual,previo);
 empresa := (fila->>'empresa_id')::bigint;
 SELECT modos->>TG_TABLE_NAME INTO modo FROM public.historia_config WHERE empresa_id=empresa AND activo;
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
  VALUES(empresa,TG_TABLE_NAME,(fila->>'id')::bigint,operacion,
         nullif(current_setting('nawa.usuario',true),'')::bigint,
         CASE WHEN modo='versiones' THEN previo END,CASE WHEN modo='versiones' THEN actual END);
 END IF;
 RETURN NULL;
END $$;
DO $$
DECLARE tabla text;
BEGIN
 FOREACH tabla IN ARRAY ARRAY['pagos_proveedores','seguridad_perfiles','recibos_venta','documentos','documentos_stock',
  'asientos_contables','ordenes_venta','ordenes_compra','movimientos_financieros'] LOOP
  IF to_regclass('public.' || tabla) IS NOT NULL THEN
   EXECUTE format('DROP TRIGGER IF EXISTS nawa_historia ON public.%I',tabla);
   EXECUTE format('CREATE TRIGGER nawa_historia AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.nawa_historia_registro()',tabla);
  END IF;
 END LOOP;
END $$;
