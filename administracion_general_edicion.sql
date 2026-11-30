CREATE OR REPLACE FUNCTION public.nawa_general_editar_moneda(
    cod text, detalle text, precision_moneda smallint, conversion text, habilitada boolean, actor text
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    WITH editada AS (
        UPDATE public.monedas
        SET descripcion=detalle,
            decimales=CASE WHEN cod='PYG' THEN 0 ELSE precision_moneda END,
            para_convertir=conversion, activo=habilitada OR cod='PYG',
            editado_en=now(), editado_por=actor, version=version+1,
            inactivado_en=CASE WHEN habilitada OR cod='PYG' THEN NULL WHEN activo THEN now() ELSE inactivado_en END,
            inactivado_por=CASE WHEN habilitada OR cod='PYG' THEN NULL WHEN activo THEN actor ELSE inactivado_por END
        WHERE codigo=cod RETURNING 1
    )
    SELECT EXISTS (SELECT FROM editada)
$$;

CREATE OR REPLACE FUNCTION public.nawa_general_editar_unidad(
    cod text, detalle text, precision_unidad smallint, habilitada boolean, actor text
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    WITH editada AS (
        UPDATE public.unidades_medida
        SET descripcion=detalle, decimales=precision_unidad, activo=habilitada OR cod='UN',
            editado_en=now(), editado_por=actor, version=version+1,
            inactivado_en=CASE WHEN habilitada OR cod='UN' THEN NULL WHEN activo THEN now() ELSE inactivado_en END,
            inactivado_por=CASE WHEN habilitada OR cod='UN' THEN NULL WHEN activo THEN actor ELSE inactivado_por END
        WHERE codigo=cod RETURNING 1
    )
    SELECT EXISTS (SELECT FROM editada)
$$;

CREATE OR REPLACE FUNCTION public.nawa_general_editar_transaccion(cod text, etiqueta text)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    WITH editada AS (
        UPDATE public.registros_transaccionales SET nombre=etiqueta WHERE codigo=cod RETURNING 1
    )
    SELECT EXISTS (SELECT FROM editada)
$$;

REVOKE ALL ON FUNCTION public.nawa_general_editar_moneda(text,text,smallint,text,boolean,text),
    public.nawa_general_editar_unidad(text,text,smallint,boolean,text),
    public.nawa_general_editar_transaccion(text,text) FROM PUBLIC;
