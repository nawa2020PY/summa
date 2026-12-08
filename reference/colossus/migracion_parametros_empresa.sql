DO $$
BEGIN
    LOCK TABLE public.empresas, public.opciones IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (
        SELECT 1 FROM pg_attribute WHERE attrelid='public.opciones'::regclass
        AND attname='tipo_costeo' AND NOT attisdropped
    ) THEN
        ALTER TABLE public.opciones
            ADD COLUMN IF NOT EXISTS venta_tipo_contribuyente smallint NOT NULL DEFAULT 2
                CHECK (venta_tipo_contribuyente IN (1, 2)),
            ADD COLUMN moneda_venta bigint REFERENCES public.monedas(id),
            ADD COLUMN condicion_venta text NOT NULL DEFAULT 'Contado'
                CHECK (condicion_venta IN ('Contado','Crédito','Cuotas')),
            ADD COLUMN lista_precio bigint,
            ADD COLUMN tipo_costeo text NOT NULL DEFAULT 'PROMEDIO PONDERADO'
                CHECK (tipo_costeo IN ('FIFO','LIFO','PROMEDIO PONDERADO')),
            ADD CONSTRAINT opciones_lista_precio_fk
                FOREIGN KEY (empresa_id,lista_precio) REFERENCES public.listas_precios(empresa_id,id);

        ALTER TABLE public.empresas
            ADD COLUMN moneda_secundaria bigint REFERENCES public.monedas(id),
            ADD COLUMN venta_tipo_contribuyente smallint NOT NULL DEFAULT 2
                CHECK (venta_tipo_contribuyente IN (1, 2)),
            ADD COLUMN venta_actividad_economica text,
            ADD CONSTRAINT empresas_monedas_distintas
                CHECK (moneda_secundaria IS DISTINCT FROM moneda_local);

        INSERT INTO public.opciones(empresa_id,moneda_venta,condicion_venta,lista_precio,tipo_costeo)
        SELECT e.id,e.moneda_venta,e.condicion_venta,l.id,e.tipo_costeo
        FROM public.empresas e
        LEFT JOIN public.listas_precios l ON l.empresa_id=e.id AND l.id=e.lista_precio
        ON CONFLICT (empresa_id) DO UPDATE SET moneda_venta=excluded.moneda_venta,
            condicion_venta=excluded.condicion_venta,lista_precio=excluded.lista_precio,tipo_costeo=excluded.tipo_costeo;

        -- La lista anterior no debe bloquear el borrado de listas ya desvinculadas.
        UPDATE public.empresas SET lista_precio=NULL WHERE lista_precio IS NOT NULL;

        UPDATE public.empresas e
        SET venta_tipo_contribuyente=o.venta_tipo_contribuyente,
            venta_actividad_economica=o.venta_actividad_economica
        FROM public.opciones o WHERE o.empresa_id=e.id;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.metodo_costeo_empresa(p_empresa bigint) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(o.tipo_costeo, 'PROMEDIO PONDERADO')
    FROM empresas e LEFT JOIN opciones o ON o.empresa_id=e.id WHERE e.id=p_empresa
$$;


CREATE OR REPLACE FUNCTION public.recalcular_ultimo_precio_compra(
    p_empresa bigint, p_articulo bigint, p_unidad text
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    compra record;
    metodo text;
BEGIN
    PERFORM 1 FROM empresas WHERE id=p_empresa FOR SHARE;
    SELECT metodo_costeo_empresa(p_empresa) INTO metodo;
    INSERT INTO costos_articulos(empresa,articulo,nombre,unidad,barras,tipo_costeo)
    SELECT p_empresa,a.id,a.nombre,p_unidad,a.barras,metodo FROM articulos a WHERE a.id=p_articulo
    ON CONFLICT (empresa,articulo,unidad) DO NOTHING;
    PERFORM 1 FROM costos_articulos
     WHERE empresa=p_empresa AND articulo=p_articulo AND unidad=p_unidad FOR UPDATE;

    SELECT d.id,d.emision,costo_en_pyg(sum(l.total)/sum(l.cantidad),m.codigo,ml.codigo,
               d.tasa_aplicada,d.conversion) precio
      INTO compra
      FROM documentos d JOIN documento_articulos l ON l.documento=d.id
      JOIN monedas m ON m.id=d.moneda LEFT JOIN monedas ml ON ml.id=d.moneda_local
     WHERE EXISTS (SELECT 1 FROM sucursales s WHERE s.id=d.sucursal AND s.empresa=p_empresa)
       AND l.articulo=p_articulo AND l.unidad=p_unidad AND d.tipo='Compra'
       AND d.tipo_compra='Factura' AND d.aprobado AND NOT d.anulado
     GROUP BY d.id,m.codigo,ml.codigo ORDER BY d.emision DESC,d.id DESC LIMIT 1;

    UPDATE costos_articulos
       SET precio_ultima_compra=CASE WHEN compra.id IS NULL THEN 0 ELSE compra.precio END,
           fecha_ultima_compra=compra.emision,ultima_compra=compra.id
     WHERE empresa=p_empresa AND articulo=p_articulo AND unidad=p_unidad;
END $$;

CREATE OR REPLACE FUNCTION public.recalcular_costos_articulo(p_empresa bigint, p_articulo bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    a articulos%ROWTYPE;
    metodo text;
    mov record;
    fifo numeric[]; lifo numeric[]; costos numeric[];
    w numeric; saldo numeric; disponible numeric; por_consumir numeric; i integer; n integer;
    prox_fifo numeric; prox_lifo numeric; monto_fifo numeric; monto_lifo numeric;
BEGIN
    SELECT * INTO a FROM articulos WHERE id = p_articulo;
    IF NOT FOUND THEN RETURN; END IF;

    PERFORM 1 FROM empresas WHERE id=p_empresa FOR SHARE;
    SELECT metodo_costeo_empresa(p_empresa) INTO metodo;
    INSERT INTO costos_articulos(empresa,articulo,nombre,unidad,barras,tipo_costeo) VALUES(p_empresa,a.id,a.nombre,a.unidad,a.barras,metodo)
    ON CONFLICT (empresa,articulo,unidad) DO NOTHING;
    PERFORM 1 FROM costos_articulos WHERE empresa=p_empresa AND articulo=a.id AND unidad=a.unidad FOR UPDATE;

    fifo := ARRAY[]::numeric[]; lifo := ARRAY[]::numeric[]; costos := ARRAY[]::numeric[];
    w := NULL; saldo := 0;
    FOR mov IN
        WITH vigentes AS (
            SELECT m.*, row_number() OVER (
                PARTITION BY m.compra,m.documento_stock,m.deposito,
                             CASE WHEN m.compra IS NULL AND m.documento_stock IS NULL THEN m.id END
                ORDER BY m.id DESC) posicion
            FROM movimientos_stock m JOIN depositos dep ON dep.id=m.deposito
            JOIN sucursales suc ON suc.id=dep.sucursal
            WHERE suc.empresa=p_empresa AND m.articulo=a.id AND m.concepto NOT LIKE '% · Documento de stock borrado #%'
              AND m.concepto NOT LIKE '% · Compra borrada #%'
        )
        SELECT m.cantidad,
               CASE WHEN m.compra IS NOT NULL AND d.tipo_compra='Factura' THEN f.costo
                    WHEN s.tipo='Entrada' THEN sl.costo_sin_iva_pyg END costo,
               (m.compra IS NULL AND m.documento_stock IS NULL AND m.cantidad>0
                   AND (dl.id IS NULL OR venta.tipo='Nota de crédito')) usa_promedio
        FROM vigentes m
        LEFT JOIN documentos d ON d.id=m.compra
        LEFT JOIN monedas mo ON mo.id=d.moneda LEFT JOIN monedas ml ON ml.id=d.moneda_local
        LEFT JOIN documentos_stock s ON s.id=m.documento_stock
        LEFT JOIN documentos_stock_detalle sl ON sl.documento=s.id AND sl.articulo=a.id
        LEFT JOIN documento_articulos dl ON dl.id=m.linea_documento
        LEFT JOIN documentos venta ON venta.id=dl.documento
        LEFT JOIN conteo_articulos cl ON cl.id=m.linea_conteo
        LEFT JOIN LATERAL (
            SELECT costo_en_pyg(sum(l.total-l.importe_iva)/nullif(sum(l.cantidad),0),
                       mo.codigo,ml.codigo,d.tasa_aplicada,d.conversion) costo
            FROM documento_articulos l WHERE l.documento=d.id AND l.articulo=a.id AND l.unidad=a.unidad AND l.repone
        ) f ON true
        WHERE m.posicion=1 AND (d.id IS NULL OR (d.aprobado AND NOT d.anulado))
          AND (s.id IS NULL OR (s.aprobado AND NOT s.anulado AND s.tipo<>'Traslado'))
          AND coalesce(sl.unidad,dl.unidad,cl.unidad,a.unidad)=a.unidad
          AND (d.id IS NULL OR EXISTS(SELECT 1 FROM documento_articulos x WHERE x.documento=d.id
                                    AND x.articulo=a.id AND x.unidad=a.unidad AND x.repone))
        ORDER BY m.id
    LOOP
        IF mov.cantidad > 0 THEN
            IF mov.usa_promedio THEN mov.costo := w; END IF;
            disponible := greatest(0, mov.cantidad + least(0,saldo));
            IF disponible>0 THEN
                fifo := array_append(fifo,disponible);
                lifo := array_append(lifo,disponible);
                costos := array_append(costos,mov.costo);
                w := CASE WHEN saldo<=0 THEN mov.costo
                          ELSE (w*saldo + mov.costo*disponible)/(saldo+disponible) END;
            END IF;
            saldo := saldo+mov.cantidad;
        ELSE
            n := cardinality(costos);
            IF n > 0 THEN
                por_consumir := -mov.cantidad;
                FOR i IN 1..n LOOP
                    EXIT WHEN por_consumir=0;
                    IF fifo[i]>=por_consumir THEN
                        fifo[i] := fifo[i]-por_consumir; por_consumir := 0;
                    ELSE
                        por_consumir := por_consumir-fifo[i]; fifo[i] := 0;
                    END IF;
                END LOOP;
                por_consumir := -mov.cantidad;
                FOR i IN REVERSE n..1 LOOP
                    EXIT WHEN por_consumir=0;
                    IF lifo[i]>=por_consumir THEN
                        lifo[i] := lifo[i]-por_consumir; por_consumir := 0;
                    ELSE
                        por_consumir := por_consumir-lifo[i]; lifo[i] := 0;
                    END IF;
                END LOOP;
            END IF;
            saldo := saldo+mov.cantidad;
        END IF;
    END LOOP;
    SELECT costos[idx] INTO prox_fifo FROM generate_subscripts(fifo,1) AS lote(idx)
    WHERE fifo[idx]>0 ORDER BY idx LIMIT 1;
    SELECT costos[idx] INTO prox_lifo FROM generate_subscripts(lifo,1) AS lote(idx)
    WHERE lifo[idx]>0 ORDER BY idx DESC LIMIT 1;
    SELECT CASE WHEN count(*) FILTER (WHERE costos[idx] IS NULL) = 0
                THEN coalesce(sum(fifo[idx]*costos[idx]),0) END
    INTO monto_fifo FROM generate_subscripts(fifo,1) AS lote(idx) WHERE fifo[idx]>0;
    SELECT CASE WHEN count(*) FILTER (WHERE costos[idx] IS NULL) = 0
                THEN coalesce(sum(lifo[idx]*costos[idx]),0) END
    INTO monto_lifo FROM generate_subscripts(lifo,1) AS lote(idx) WHERE lifo[idx]>0;
    UPDATE costos_articulos SET nombre=a.nombre,tipo_costeo=metodo,costo_promedio=w,costo_fifo=prox_fifo,costo_lifo=prox_lifo,
        cantidad_costeada=saldo,valor_fifo=monto_fifo,valor_lifo=monto_lifo,
        valor_promedio=CASE WHEN saldo=0 THEN 0 WHEN saldo>0 THEN saldo*w END
    WHERE empresa=p_empresa AND articulo=a.id AND unidad=a.unidad;
END $$;

CREATE OR REPLACE FUNCTION public.inicializar_costos_articulo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO public.costos_articulos (
        empresa, articulo, nombre, unidad, barras, tipo_costeo,
        costo_promedio, costo_fifo, costo_lifo, precio_ultima_compra,
        cantidad_costeada, valor_promedio, valor_fifo, valor_lifo
    )
    SELECT e.id, NEW.id, NEW.nombre, NEW.unidad, NEW.barras, public.metodo_costeo_empresa(e.id), 0,0,0,0,0,0,0,0
    FROM public.empresas e WHERE e.id = NEW.empresa_id
    ON CONFLICT (empresa, articulo, unidad) DO NOTHING;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sincronizar_metodo_costeo_empresa ON public.empresas;

CREATE OR REPLACE FUNCTION public.sincronizar_metodo_costeo_opciones() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE costos_articulos SET tipo_costeo=NEW.tipo_costeo
    WHERE empresa=NEW.empresa_id AND tipo_costeo IS DISTINCT FROM NEW.tipo_costeo;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sincronizar_metodo_costeo_opciones ON public.opciones;
CREATE TRIGGER sincronizar_metodo_costeo_opciones AFTER INSERT OR UPDATE OF tipo_costeo ON public.opciones
    FOR EACH ROW EXECUTE FUNCTION public.sincronizar_metodo_costeo_opciones();


DO $actualizar$
BEGIN
    IF to_regprocedure('public.nawa_general_empresas()') IS NOT NULL THEN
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
END $actualizar$;
