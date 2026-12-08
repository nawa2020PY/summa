ALTER TABLE documentos_stock_detalle
    ADD COLUMN IF NOT EXISTS costo_sin_iva_pyg numeric(20,4) CHECK (costo_sin_iva_pyg >= 0);

ALTER TABLE empresas ADD COLUMN IF NOT EXISTS tipo_costeo text NOT NULL DEFAULT 'PROMEDIO PONDERADO'
    CHECK (tipo_costeo IN ('FIFO', 'LIFO', 'PROMEDIO PONDERADO'));

DO $$
BEGIN
    IF to_regclass('costos_articulos') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('costos_articulos')
          AND attname='empresa' AND NOT attisdropped
    ) THEN
        ALTER TABLE costos_articulos RENAME TO costos_articulos_anterior;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS costos_articulos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa bigint NOT NULL REFERENCES empresas(id),
    articulo bigint NOT NULL REFERENCES articulos(id) ON DELETE CASCADE,
    nombre text NOT NULL,
    unidad text NOT NULL REFERENCES unidades_medida(codigo),
    moneda text NOT NULL DEFAULT 'PYG' CHECK (moneda = 'PYG'),
    tipo_costeo text NOT NULL DEFAULT 'PROMEDIO PONDERADO'
        CHECK (tipo_costeo IN ('FIFO', 'LIFO', 'PROMEDIO PONDERADO')),
    costo_promedio numeric(20,4),
    costo_lifo numeric(20,4),
    costo_fifo numeric(20,4),
    costo_actual numeric(20,4) GENERATED ALWAYS AS (
        CASE tipo_costeo WHEN 'FIFO' THEN costo_fifo WHEN 'LIFO' THEN costo_lifo ELSE costo_promedio END
    ) STORED,
    cantidad_costeada numeric(20,3),
    valor_promedio numeric(24,4),
    valor_fifo numeric(24,4),
    valor_lifo numeric(24,4),
    precio_ultima_compra numeric(20,4),
    fecha_ultima_compra date,
    ultima_compra bigint REFERENCES documentos(id) ON DELETE SET NULL,
    UNIQUE (empresa, articulo, unidad)
);
ALTER TABLE costos_articulos ADD COLUMN IF NOT EXISTS barras text;
CREATE INDEX IF NOT EXISTS costos_articulos_barras ON costos_articulos(barras);

CREATE INDEX IF NOT EXISTS movimientos_stock_costos ON movimientos_stock(articulo, id);

CREATE OR REPLACE FUNCTION costo_en_pyg(valor numeric, moneda_codigo text, base_codigo text,
    tasa numeric, operacion text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN moneda_codigo = 'PYG' THEN valor
                WHEN base_codigo = 'PYG' AND tasa > 0 THEN
                    CASE operacion WHEN 'Multiplicar' THEN valor * tasa WHEN 'Dividir' THEN valor / tasa END
           END
$$;

CREATE OR REPLACE FUNCTION recalcular_ultimo_precio_compra(
    p_empresa bigint, p_articulo bigint, p_unidad text
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    compra record;
    metodo text;
BEGIN
    SELECT tipo_costeo INTO STRICT metodo FROM empresas WHERE id=p_empresa FOR SHARE;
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

CREATE OR REPLACE FUNCTION actualizar_ultimo_precio_compra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM recalcular_ultimo_precio_compra(s.empresa,l.articulo,l.unidad)
      FROM sucursales s CROSS JOIN (
          SELECT DISTINCT articulo,unidad FROM documento_articulos WHERE documento=NEW.id
      ) l
     WHERE s.id=NEW.sucursal ORDER BY l.articulo,l.unidad;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ultimo_precio_compra_estado ON documentos;
CREATE TRIGGER ultimo_precio_compra_estado AFTER UPDATE OF aprobado,anulado ON documentos
    FOR EACH ROW WHEN (NEW.tipo='Compra' AND NEW.tipo_compra='Factura'
       AND (OLD.aprobado,OLD.anulado) IS DISTINCT FROM (NEW.aprobado,NEW.anulado))
    EXECUTE FUNCTION actualizar_ultimo_precio_compra();

CREATE OR REPLACE FUNCTION recalcular_costos_articulo(p_empresa bigint, p_articulo bigint) RETURNS void LANGUAGE plpgsql AS $$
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

    SELECT tipo_costeo INTO STRICT metodo FROM empresas WHERE id=p_empresa FOR SHARE;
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

CREATE OR REPLACE FUNCTION actualizar_costos_movimiento() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM recalcular_costos_articulo(s.empresa, NEW.articulo)
      FROM depositos d JOIN sucursales s ON s.id=d.sucursal WHERE d.id=NEW.deposito;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS actualizar_costos_movimiento ON movimientos_stock;
CREATE TRIGGER actualizar_costos_movimiento AFTER INSERT ON movimientos_stock
    FOR EACH ROW EXECUTE FUNCTION actualizar_costos_movimiento();

DROP FUNCTION IF EXISTS recalcular_costos_articulo(bigint);

CREATE OR REPLACE FUNCTION sincronizar_metodo_costeo_empresa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE costos_articulos SET tipo_costeo=NEW.tipo_costeo WHERE empresa=NEW.id;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sincronizar_metodo_costeo_empresa ON empresas;
CREATE TRIGGER sincronizar_metodo_costeo_empresa AFTER UPDATE OF tipo_costeo ON empresas
    FOR EACH ROW WHEN (OLD.tipo_costeo IS DISTINCT FROM NEW.tipo_costeo)
    EXECUTE FUNCTION sincronizar_metodo_costeo_empresa();

CREATE OR REPLACE FUNCTION inicializar_costos_articulo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO costos_articulos (
        empresa, articulo, nombre, unidad, barras, tipo_costeo,
        costo_promedio, costo_fifo, costo_lifo, precio_ultima_compra,
        cantidad_costeada, valor_promedio, valor_fifo, valor_lifo
    )
    SELECT e.id, NEW.id, NEW.nombre, NEW.unidad, NEW.barras, e.tipo_costeo, 0,0,0,0,0,0,0,0
    FROM empresas e
    ON CONFLICT (empresa, articulo, unidad) DO NOTHING;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS inicializar_costos_articulo ON articulos;
CREATE TRIGGER inicializar_costos_articulo AFTER INSERT ON articulos
    FOR EACH ROW EXECUTE FUNCTION inicializar_costos_articulo();

CREATE OR REPLACE FUNCTION inicializar_costos_empresa() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO costos_articulos (
        empresa, articulo, nombre, unidad, barras, tipo_costeo,
        costo_promedio, costo_fifo, costo_lifo, precio_ultima_compra,
        cantidad_costeada, valor_promedio, valor_fifo, valor_lifo
    )
    SELECT NEW.id, a.id, a.nombre, a.unidad, a.barras, NEW.tipo_costeo, 0,0,0,0,0,0,0,0
    FROM articulos a
    ON CONFLICT (empresa, articulo, unidad) DO NOTHING;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS inicializar_costos_empresa ON empresas;
CREATE TRIGGER inicializar_costos_empresa AFTER INSERT ON empresas
    FOR EACH ROW EXECUTE FUNCTION inicializar_costos_empresa();

INSERT INTO costos_articulos (
    empresa, articulo, nombre, unidad, barras, tipo_costeo,
    costo_promedio, costo_fifo, costo_lifo, precio_ultima_compra,
    cantidad_costeada, valor_promedio, valor_fifo, valor_lifo
)
SELECT e.id, a.id, a.nombre, a.unidad, a.barras, e.tipo_costeo, 0,0,0,0,0,0,0,0
FROM empresas e CROSS JOIN articulos a
ON CONFLICT (empresa, articulo, unidad) DO NOTHING;

SELECT recalcular_costos_articulo(empresa,articulo)
FROM (
    SELECT DISTINCT s.empresa,m.articulo FROM movimientos_stock m
    JOIN depositos d ON d.id=m.deposito JOIN sucursales s ON s.id=d.sucursal
) historial ORDER BY empresa,articulo;

CREATE OR REPLACE FUNCTION sincronizar_barras_costos_articulo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE costos_articulos SET barras=NEW.barras WHERE articulo=NEW.id;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sincronizar_barras_costos_articulo ON articulos;
CREATE TRIGGER sincronizar_barras_costos_articulo AFTER UPDATE OF barras ON articulos
    FOR EACH ROW WHEN (OLD.barras IS DISTINCT FROM NEW.barras)
    EXECUTE FUNCTION sincronizar_barras_costos_articulo();

UPDATE costos_articulos c SET barras=a.barras
FROM articulos a WHERE a.id=c.articulo AND c.barras IS DISTINCT FROM a.barras;

SELECT recalcular_ultimo_precio_compra(empresa,articulo,unidad)
FROM (
    SELECT s.empresa,l.articulo,l.unidad FROM documentos d
    JOIN sucursales s ON s.id=d.sucursal JOIN documento_articulos l ON l.documento=d.id
    WHERE d.tipo='Compra' AND d.tipo_compra='Factura' AND d.aprobado AND NOT d.anulado
    UNION
    SELECT empresa,articulo,unidad FROM costos_articulos WHERE ultima_compra IS NOT NULL
) historial ORDER BY empresa,articulo,unidad;
