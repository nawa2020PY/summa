ALTER TABLE documentos_stock ADD COLUMN IF NOT EXISTS orden_compra bigint REFERENCES ordenes_compra;
CREATE INDEX IF NOT EXISTS documentos_stock_orden_compra ON documentos_stock(orden_compra)
    WHERE orden_compra IS NOT NULL;

CREATE OR REPLACE VIEW orden_compra_recepcion AS
SELECT l.orden,l.articulo,l.unidad,sum(l.cantidad) ordenado,
       coalesce(r.recibido,0) recibido,
       sum(l.cantidad)-coalesce(r.recibido,0) pendiente
FROM orden_compra_articulos l
LEFT JOIN (
    SELECT d.orden_compra,l.articulo,l.unidad,sum(l.cantidad) recibido
    FROM documentos_stock d JOIN documentos_stock_detalle l ON l.documento=d.id
    WHERE d.orden_compra IS NOT NULL AND d.aprobado AND NOT d.anulado
    GROUP BY d.orden_compra,l.articulo,l.unidad
) r ON (r.orden_compra,r.articulo,r.unidad)=(l.orden,l.articulo,l.unidad)
GROUP BY l.orden,l.articulo,l.unidad,r.recibido;

CREATE OR REPLACE FUNCTION validar_recepcion_compra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    orden ordenes_compra%ROWTYPE;
BEGIN
    IF TG_OP='UPDATE' AND OLD.orden_compra IS DISTINCT FROM NEW.orden_compra THEN
        RAISE EXCEPTION 'La orden de origen de la entrada no se puede cambiar.';
    END IF;
    IF to_jsonb(NEW)->>'factura_compra' IS NOT NULL THEN RETURN NEW; END IF;
    IF NEW.orden_compra IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO STRICT orden FROM ordenes_compra WHERE id=NEW.orden_compra FOR UPDATE;
    IF NEW.tipo <> 'Entrada' OR NEW.deposito <> orden.deposito OR NOT orden.aprobado OR orden.anulado THEN
        RAISE EXCEPTION 'La entrada debe corresponder al depósito de una orden aprobada y vigente.';
    END IF;
    IF TG_OP='UPDATE' AND NEW.aprobado AND NOT OLD.aprobado THEN
        IF EXISTS (
            SELECT 1 FROM documentos d WHERE d.orden_compra=orden.id AND d.tipo='Compra'
            AND d.tipo_compra='Factura' AND d.actualiza_stock AND d.aprobado AND NOT d.anulado
        ) THEN
            RAISE EXCEPTION 'La orden ya tiene facturas aprobadas que actualizan stock.';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM documentos_stock_detalle WHERE documento=NEW.id)
           OR EXISTS (
                SELECT 1 FROM documentos_stock_detalle l
                LEFT JOIN orden_compra_recepcion r ON (r.orden,r.articulo,r.unidad)=(orden.id,l.articulo,l.unidad)
                WHERE l.documento=NEW.id AND (r.orden IS NULL OR l.cantidad>r.pendiente)
           ) THEN
            RAISE EXCEPTION 'La entrada contiene artículos ajenos a la orden o supera la cantidad pendiente de recibir.';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS validar_recepcion_compra ON documentos_stock;
CREATE TRIGGER validar_recepcion_compra BEFORE INSERT OR UPDATE ON documentos_stock
FOR EACH ROW EXECUTE FUNCTION validar_recepcion_compra();

CREATE OR REPLACE FUNCTION validar_stock_factura_orden() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM ordenes_compra WHERE id=NEW.orden_compra FOR UPDATE;
    IF NEW.aprobado AND NOT OLD.aprobado AND NOT NEW.anulado AND EXISTS (
        SELECT 1 FROM documentos_stock WHERE orden_compra=NEW.orden_compra AND aprobado AND NOT anulado
    ) THEN
        RAISE EXCEPTION 'La orden ya tiene entradas de stock aprobadas. Guardá la factura sin Actualiza stock.';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS validar_stock_factura_orden ON documentos;
CREATE TRIGGER validar_stock_factura_orden BEFORE UPDATE OF aprobado,anulado ON documentos
FOR EACH ROW WHEN (NEW.orden_compra IS NOT NULL AND NEW.tipo='Compra' AND NEW.tipo_compra='Factura'
    AND NEW.actualiza_stock AND (OLD.aprobado,OLD.anulado) IS DISTINCT FROM (NEW.aprobado,NEW.anulado))
EXECUTE FUNCTION validar_stock_factura_orden();
