CREATE OR REPLACE FUNCTION public.nawa_general_alta_empresa(
    nombre_empresa text, ruc_empresa text, direccion_empresa text, cuenta text,
    nombre_admin text, hash_admin text, actor text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
    empresa_nueva bigint;
BEGIN
    INSERT INTO public.empresas(nombre,ruc,direccion,moneda_local,moneda_venta,creado_en,creado_por)
    SELECT nombre_empresa,ruc_empresa,direccion_empresa,id,id,now(),actor
    FROM public.monedas WHERE codigo='PYG' AND activo RETURNING id INTO empresa_nueva;
    IF empresa_nueva IS NULL THEN
        RAISE EXCEPTION 'Falta la moneda base PYG activa.';
    END IF;
    INSERT INTO public.usuarios(empresa_id,nombre,usuario,clave_hash,rol,creado_en,creado_por)
    VALUES (empresa_nueva,nombre_admin,cuenta,hash_admin,'Administrador',now(),actor);
    RETURN empresa_nueva;
END $$;

CREATE OR REPLACE FUNCTION public.nawa_general_alta_moneda(
    cod text, descripcion_moneda text, precision_moneda smallint, conversion text, actor text
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    INSERT INTO public.monedas(codigo,descripcion,decimales,para_convertir,creado_en,creado_por)
    VALUES (cod,descripcion_moneda,precision_moneda,conversion,now(),actor)
$$;

CREATE OR REPLACE FUNCTION public.nawa_general_alta_unidad(
    cod text, descripcion_unidad text, precision_unidad smallint, actor text
) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    INSERT INTO public.unidades_medida(codigo,descripcion,decimales,creado_en,creado_por)
    VALUES (cod,descripcion_unidad,precision_unidad,now(),actor)
$$;

CREATE OR REPLACE FUNCTION public.nawa_general_alta_transaccion(cod text, etiqueta text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    INSERT INTO public.registros_transaccionales(codigo,nombre) VALUES (cod,etiqueta)
$$;

REVOKE ALL ON FUNCTION public.nawa_general_alta_empresa(text,text,text,text,text,text,text),
    public.nawa_general_alta_moneda(text,text,smallint,text,text),
    public.nawa_general_alta_unidad(text,text,smallint,text),
    public.nawa_general_alta_transaccion(text,text) FROM PUBLIC;
