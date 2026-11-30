-- Se ejecuta en la misma transacción que ensayo_multiempresa.sql.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nawa_operativo') THEN
        RAISE EXCEPTION 'Falta el rol nawa_operativo. Prepará los roles con la cuenta administradora de PostgreSQL.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='nawa_operativo'
        AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
        RAISE EXCEPTION 'El rol nawa_operativo tiene atributos incompatibles.';
    END IF;
END $$;
GRANT USAGE ON SCHEMA public TO nawa_operativo;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO nawa_operativo;

CREATE FUNCTION public.nawa_empresa() RETURNS bigint LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('nawa.empresa', true), '')::bigint $$;

CREATE FUNCTION public.nawa_usuario() RETURNS bigint LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('nawa.usuario', true), '')::bigint $$;

CREATE FUNCTION public.nawa_credencial(login text)
RETURNS TABLE (id bigint, clave_hash text) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
    SELECT u.id,u.clave_hash FROM public.usuarios u WHERE u.usuario=login AND u.activo
$$;

CREATE FUNCTION public.nawa_accesos(cuenta bigint)
RETURNS TABLE (id bigint, nombre text, rol text, sucursal bigint, deposito_venta bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
    SELECT e.id,e.nombre,a.rol,a.sucursal,a.deposito_venta
    FROM public.usuarios_empresas a JOIN public.empresas e ON e.id=a.empresa_id
    JOIN public.usuarios u ON u.id=a.usuario_id
    WHERE a.usuario_id=cuenta AND e.activo AND a.activo AND u.activo
$$;

REVOKE ALL ON FUNCTION public.nawa_credencial(text), public.nawa_accesos(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nawa_credencial(text), public.nawa_accesos(bigint) TO nawa_operativo;

DO $$
DECLARE
    registro record;
BEGIN
    FOR registro IN SELECT * FROM alcance_multiempresa LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', registro.tabla);
        EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo USING (%I = public.nawa_empresa())', registro.tabla, registro.columna);
        IF registro.tabla = 'empresas' THEN
            GRANT SELECT, UPDATE ON public.empresas TO nawa_operativo;
        ELSE
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO nawa_operativo', registro.tabla);
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I SET DEFAULT public.nawa_empresa()', registro.tabla, registro.columna);
        END IF;
    END LOOP;

    FOR registro IN
        SELECT r.relname tabla, c.conname restriccion, a.attname columna
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid
        JOIN pg_namespace n ON n.oid=r.relnamespace
        JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum=c.conkey[1]
        WHERE n.nspname='public' AND c.contype='u' AND cardinality(c.conkey)=1
          AND (r.relname,a.attname) IN (
            ('articulos','codigo'),('articulos','barras'),('clientes','documento'),
            ('proveedores','documento'),('medios_pago','nombre'),('listas_precios','nombre'),
            ('computadoras','codigo'),('cajas','codigo'),('tipos_pago','codigo'),
            ('terminos_pago','codigo'),('causas_stock','codigo'),
            ('grupos_articulos','codigo'),('clasificaciones','codigo')
          )
    LOOP
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I, ADD UNIQUE (empresa_id,%I)',
                       registro.tabla, registro.restriccion, registro.columna);
    END LOOP;
END $$;

ALTER TABLE public.usuarios_empresas ENABLE ROW LEVEL SECURITY;
CREATE POLICY nawa_membresia ON public.usuarios_empresas FOR SELECT TO nawa_operativo
    USING (empresa_id=public.nawa_empresa());
GRANT SELECT ON public.usuarios_empresas TO nawa_operativo;

ALTER TABLE public.usuarios ENABLE ROW LEVEL SECURITY;
CREATE POLICY nawa_usuarios_lectura ON public.usuarios FOR SELECT TO nawa_operativo
    USING (EXISTS (SELECT 1 FROM public.usuarios_empresas a WHERE a.usuario_id=usuarios.id));
CREATE POLICY nawa_usuarios_clave ON public.usuarios FOR UPDATE TO nawa_operativo
    USING (id=public.nawa_usuario());
GRANT SELECT ON public.usuarios TO nawa_operativo;
GRANT UPDATE (clave_hash,version,editado_en,editado_por) ON public.usuarios TO nawa_operativo;

GRANT SELECT ON public.monedas, public.unidades_medida, public.registros_transaccionales TO nawa_operativo;

ALTER VIEW public.orden_compra_avance SET (security_invoker=true);
ALTER VIEW public.orden_compra_recepcion SET (security_invoker=true);
GRANT SELECT ON public.orden_compra_avance, public.orden_compra_recepcion TO nawa_operativo;

-- Una empresa nueva empieza con sus propios artículos y costos.
DROP TRIGGER inicializar_costos_empresa ON public.empresas;
CREATE OR REPLACE FUNCTION public.inicializar_costos_articulo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.costos_articulos (
        empresa, articulo, nombre, unidad, barras, tipo_costeo,
        costo_promedio, costo_fifo, costo_lifo, precio_ultima_compra,
        cantidad_costeada, valor_promedio, valor_fifo, valor_lifo
    )
    SELECT e.id, NEW.id, NEW.nombre, NEW.unidad, NEW.barras, e.tipo_costeo, 0,0,0,0,0,0,0,0
    FROM public.empresas e WHERE e.id = NEW.empresa_id
    ON CONFLICT (empresa, articulo, unidad) DO NOTHING;
    RETURN NEW;
END $$;
