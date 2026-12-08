CREATE TABLE IF NOT EXISTS public.administradores_generales (
    usuario text PRIMARY KEY CHECK (usuario <> '' AND usuario = lower(usuario)),
    clave_hash text NOT NULL,
    activo boolean NOT NULL DEFAULT true
);

ALTER TABLE public.administradores_generales ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.administradores_generales FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.nawa_general_credencial(cuenta text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT clave_hash FROM public.administradores_generales
    WHERE usuario = cuenta AND activo
$$;

CREATE OR REPLACE FUNCTION public.nawa_general_empresas()
RETURNS TABLE(id bigint,nombre text,comercial text,ruc text,direccion text,telefono text,correo text,
              moneda_local text,tipo_costeo text,activo boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT e.id,e.nombre,e.comercial,e.ruc,e.direccion,e.telefono,e.correo,m.codigo,e.tipo_costeo,e.activo
    FROM public.empresas e LEFT JOIN public.monedas m ON m.id=e.moneda_local
$$;

REVOKE ALL ON FUNCTION public.nawa_general_credencial(text),public.nawa_general_empresas() FROM PUBLIC;

DO $instalar$
BEGIN
    IF to_regprocedure('public.metodo_costeo_empresa(bigint)') IS NOT NULL THEN
        EXECUTE $definicion$
CREATE OR REPLACE FUNCTION public.nawa_general_empresas()
RETURNS TABLE(id bigint,nombre text,comercial text,ruc text,direccion text,telefono text,correo text,
              moneda_local text,tipo_costeo text,activo boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT e.id,e.nombre,e.comercial,e.ruc,e.direccion,e.telefono,e.correo,m.codigo,COALESCE(o.tipo_costeo,'PROMEDIO PONDERADO'),e.activo
    FROM public.empresas e LEFT JOIN public.monedas m ON m.id=e.moneda_local
    LEFT JOIN public.opciones o ON o.empresa_id=e.id
$$;
$definicion$;
    END IF;
END $instalar$;
