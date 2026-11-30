-- Ejecutar dentro de la transacción del comando ensayar-multiempresa.
-- Los cambios de este ensayo siempre se revierten.
SET LOCAL search_path = public, pg_catalog;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    empresa_legado bigint;
    tabla text;
    relacion record;
    nombre_fk text;
BEGIN
    LOCK TABLE empresas IN SHARE ROW EXCLUSIVE MODE;
    IF (SELECT count(*) FROM empresas) <> 1 THEN
        RAISE EXCEPTION 'El ensayo requiere exactamente una empresa. Con varias empresas hace falta asignar explícitamente los catálogos y usuarios compartidos.';
    END IF;
    SELECT id INTO STRICT empresa_legado FROM empresas;

    CREATE TEMP TABLE alcance_multiempresa (tabla text PRIMARY KEY, columna text NOT NULL) ON COMMIT DROP;
    INSERT INTO alcance_multiempresa VALUES
        ('empresas', 'id'), ('sucursales', 'empresa'),
        ('tasas_cambio', 'empresa'), ('costos_articulos', 'empresa');

    FOREACH tabla IN ARRAY ARRAY[
        'computadoras','depositos','cajas','articulos','clientes','proveedores',
        'medios_pago','medios_sucursal','listas_precios','precios','descuentos',
        'sesiones','arqueos','documentos','documento_articulos','documento_pagos',
        'movimientos_caja','stock','conteos','conteo_articulos','movimientos_stock',
        'tipos_pago','terminos_pago','termino_cuotas','documento_vencimientos',
        'rangos_seriales','causas_stock','documentos_stock','documentos_stock_detalle',
        'ordenes_compra','orden_compra_articulos','grupos_articulos',
        'tipos_clasificacion','clasificaciones'
    ] LOOP
        -- El valor constante rellena filas existentes sin ejecutar triggers de negocio.
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN empresa_id bigint NOT NULL DEFAULT %L REFERENCES public.empresas(id)', tabla, empresa_legado);
        EXECUTE format('ALTER TABLE public.%I ALTER COLUMN empresa_id DROP DEFAULT', tabla);
        INSERT INTO alcance_multiempresa VALUES (tabla, 'empresa_id');
    END LOOP;

    -- Las tablas fuera del inventario requieren una decisión explícita de alcance.
    SELECT c.relname INTO tabla
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN alcance_multiempresa a ON a.tabla = c.relname
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND a.tabla IS NULL
      -- La migración de costos conserva esta tabla histórica como respaldo.
      AND c.relname NOT IN ('usuarios','monedas','unidades_medida','registros_transaccionales',
                            'costos_articulos_anterior','descuento_articulos')
    ORDER BY c.relname LIMIT 1;
    IF tabla IS NOT NULL THEN
        RAISE EXCEPTION 'Tabla pendiente de clasificar: %', tabla;
    END IF;

    FOR relacion IN SELECT a.* FROM alcance_multiempresa a WHERE a.tabla <> 'empresas' ORDER BY a.tabla LOOP
        IF EXISTS (
            SELECT 1 FROM pg_attribute
            WHERE attrelid = to_regclass(format('public.%I', relacion.tabla))
              AND attname = 'id' AND NOT attisdropped
        ) THEN
            EXECUTE format('ALTER TABLE public.%I ADD UNIQUE (%I, id)', relacion.tabla, relacion.columna);
        ELSE
            EXECUTE format('CREATE INDEX ON public.%I (%I)', relacion.tabla, relacion.columna);
        END IF;
    END LOOP;

    -- Complementa las FK originales (que mantienen sus acciones de borrado).
    -- Las cadenas sucursal-depósito y clasificación-padre conservan sus FK compuestas.
    FOR relacion IN
        SELECT fk.oid, origen.tabla AS tabla_origen, origen.columna AS empresa_origen,
               destino.tabla AS tabla_destino, destino.columna AS empresa_destino,
               att.attname AS columna_origen
        FROM pg_constraint fk
        JOIN alcance_multiempresa origen ON to_regclass(format('public.%I', origen.tabla)) = fk.conrelid
        JOIN alcance_multiempresa destino ON to_regclass(format('public.%I', destino.tabla)) = fk.confrelid
        JOIN pg_attribute att ON att.attrelid = fk.conrelid AND att.attnum = fk.conkey[1]
        JOIN pg_attribute ref ON ref.attrelid = fk.confrelid AND ref.attnum = fk.confkey[1]
        WHERE fk.contype = 'f' AND destino.tabla <> 'empresas' AND ref.attname = 'id'
        ORDER BY fk.oid
    LOOP
        nombre_fk := format('multiempresa_%s_fk', relacion.oid);
        EXECUTE format(
            'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I, %I) REFERENCES public.%I (%I, id) DEFERRABLE INITIALLY IMMEDIATE',
            relacion.tabla_origen, nombre_fk, relacion.empresa_origen, relacion.columna_origen,
            relacion.tabla_destino, relacion.empresa_destino
        );
    END LOOP;

    CREATE TABLE public.usuarios_empresas (
        usuario_id bigint NOT NULL REFERENCES public.usuarios(id),
        empresa_id bigint NOT NULL REFERENCES public.empresas(id),
        rol text NOT NULL CHECK (rol IN ('Administrador','Cajero')),
        activo boolean NOT NULL DEFAULT true,
        sucursal bigint,
        deposito_venta bigint,
        PRIMARY KEY (usuario_id, empresa_id),
        FOREIGN KEY (empresa_id, sucursal) REFERENCES public.sucursales(empresa,id),
        FOREIGN KEY (empresa_id, deposito_venta) REFERENCES public.depositos(empresa_id,id),
        CHECK (deposito_venta IS NULL OR sucursal IS NOT NULL),
        FOREIGN KEY (deposito_venta, sucursal) REFERENCES public.depositos(id,sucursal)
    );

    INSERT INTO public.usuarios_empresas (usuario_id, empresa_id, rol, activo, sucursal, deposito_venta)
    SELECT id, empresa_legado, rol, activo, sucursal, deposito_venta FROM public.usuarios;
END $$;
