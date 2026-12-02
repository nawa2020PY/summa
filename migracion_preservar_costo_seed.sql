-- Si el recálculo de movimientos no obtiene capas valuadas (w/prox NULL),
-- no pisar un costo ya cargado (p. ej. seed 2000 PYG).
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
    UPDATE costos_articulos SET nombre=a.nombre,tipo_costeo=metodo,
        costo_promedio=COALESCE(w, costo_promedio),
        costo_fifo=COALESCE(prox_fifo, costo_fifo),
        costo_lifo=COALESCE(prox_lifo, costo_lifo),
        cantidad_costeada=saldo,
        valor_fifo=COALESCE(monto_fifo, valor_fifo),
        valor_lifo=COALESCE(monto_lifo, valor_lifo),
        valor_promedio=CASE
            WHEN saldo=0 THEN 0
            WHEN saldo>0 AND COALESCE(w, costo_promedio) IS NOT NULL
                THEN saldo * COALESCE(w, costo_promedio)
            ELSE valor_promedio
        END
    WHERE empresa=p_empresa AND articulo=a.id AND unidad=a.unidad;
END $$;
