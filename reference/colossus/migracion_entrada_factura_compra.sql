ALTER TABLE documentos_stock ADD COLUMN IF NOT EXISTS factura_compra bigint REFERENCES documentos(id);
CREATE UNIQUE INDEX IF NOT EXISTS documentos_stock_factura_compra_vigente
    ON documentos_stock(factura_compra) WHERE factura_compra IS NOT NULL AND NOT anulado;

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

CREATE OR REPLACE FUNCTION validar_recepcion_factura_compra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    factura documentos%ROWTYPE;
BEGIN
    IF TG_OP='UPDATE' AND OLD.factura_compra IS DISTINCT FROM NEW.factura_compra THEN
        RAISE EXCEPTION 'La factura de origen de la entrada no se puede cambiar.';
    END IF;
    IF NEW.factura_compra IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO STRICT factura FROM documentos WHERE id=NEW.factura_compra FOR UPDATE;
    IF NEW.tipo = 'Salida' THEN
        IF NEW.tipo_transaccion IS DISTINCT FROM 'Devolución a Proveedores'
           OR factura.tipo <> 'Compra' OR factura.tipo_compra <> 'Nota de crédito'
           OR NEW.deposito <> factura.deposito OR NEW.sucursal <> factura.sucursal
           OR NEW.orden_compra IS NOT NULL THEN
            RAISE EXCEPTION 'La devolución debe corresponder a la nota de crédito de compra y su depósito.';
        END IF;
        IF TG_OP='INSERT' OR (NEW.aprobado AND NOT OLD.aprobado) THEN
            IF NOT factura.aprobado OR factura.anulado OR factura.actualiza_stock THEN
                RAISE EXCEPTION 'La nota de crédito debe estar aprobada, vigente y sin Actualiza stock.';
            END IF;
        END IF;
        IF TG_OP='UPDATE' AND NEW.aprobado AND NOT OLD.aprobado THEN
            IF NOT EXISTS (SELECT 1 FROM documentos_stock_detalle WHERE documento=NEW.id)
               OR EXISTS (
                   SELECT 1 FROM documentos_stock_detalle l JOIN articulos a ON a.id=l.articulo
                   WHERE l.documento=NEW.id AND (
                       NOT a.activo OR NOT a.controla_stock OR l.unidad IS DISTINCT FROM a.unidad
                       OR l.cantidad > coalesce((
                           SELECT sum(nc.cantidad) FROM documento_articulos nc
                           WHERE nc.documento=factura.id AND (nc.articulo,nc.unidad)=(l.articulo,l.unidad)
                       ),0)
                   )
               ) THEN
                RAISE EXCEPTION 'La devolución contiene artículos ajenos a la nota o excede las cantidades acreditadas.';
            END IF;
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.tipo <> 'Entrada' OR NEW.deposito <> factura.deposito
       OR NEW.orden_compra IS DISTINCT FROM factura.orden_compra
       OR factura.tipo <> 'Compra' OR factura.tipo_compra <> 'Factura' THEN
        RAISE EXCEPTION 'La entrada debe corresponder a la factura de compra y su depósito.';
    END IF;

    IF TG_OP='UPDATE' AND NEW.aprobado AND NOT OLD.aprobado THEN
        IF NOT factura.aprobado OR factura.anulado OR factura.actualiza_stock THEN
            RAISE EXCEPTION 'La factura debe estar aprobada, vigente y sin Actualiza stock.';
        END IF;
        IF NEW.orden_compra IS NOT NULL THEN
            PERFORM 1 FROM ordenes_compra WHERE id=NEW.orden_compra FOR UPDATE;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM documentos_stock_detalle WHERE documento=NEW.id)
           OR EXISTS (
               SELECT 1 FROM documentos_stock_detalle l
               LEFT JOIN LATERAL (
                   SELECT sum(a.cantidad) cantidad FROM documento_articulos a
                   WHERE a.documento=factura.id AND a.articulo=l.articulo AND a.unidad=l.unidad
               ) f ON true
               WHERE l.documento=NEW.id AND (f.cantidad IS NULL OR l.cantidad>f.cantidad)
           ) THEN
            RAISE EXCEPTION 'La entrada contiene artículos ajenos a la factura o supera la cantidad facturada.';
        END IF;
        IF NEW.orden_compra IS NOT NULL AND EXISTS (
            SELECT 1 FROM documentos_stock_detalle l
            LEFT JOIN LATERAL (
                SELECT sum(o.cantidad) AS cantidad FROM orden_compra_articulos o
                WHERE o.orden=NEW.orden_compra AND o.articulo=l.articulo AND o.unidad=l.unidad
            ) ordenado ON true
            LEFT JOIN LATERAL (
                SELECT sum(x.cantidad) AS cantidad
                FROM documentos_stock e JOIN documentos_stock_detalle x ON x.documento=e.id
                WHERE e.id<>NEW.id AND e.orden_compra=NEW.orden_compra
                  AND e.tipo='Entrada' AND e.aprobado AND NOT e.anulado
                  AND x.articulo=l.articulo AND x.unidad=l.unidad
            ) recibido ON true
            WHERE l.documento=NEW.id AND (
                ordenado.cantidad IS NULL OR l.cantidad>ordenado.cantidad-coalesce(recibido.cantidad,0)
            )
        ) THEN
            RAISE EXCEPTION 'La entrada supera la cantidad pendiente de recibir en la orden. Revisá el Estado de la Orden.';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS validar_recepcion_factura_compra ON documentos_stock;
CREATE TRIGGER validar_recepcion_factura_compra BEFORE INSERT OR UPDATE ON documentos_stock
FOR EACH ROW EXECUTE FUNCTION validar_recepcion_factura_compra();
