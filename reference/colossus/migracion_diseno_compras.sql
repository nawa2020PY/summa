DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute
                   WHERE attrelid='documentos'::regclass AND attname='tipo_emision_comprobante' AND NOT attisdropped) THEN
        ALTER TABLE documentos ADD COLUMN tipo_emision_comprobante text
            CHECK (tipo_emision_comprobante IN ('Manual','Virtual','Electrónico'));
        ALTER TABLE documentos DISABLE TRIGGER compra_proteger_update;
        UPDATE documentos SET vencimiento=emision
        WHERE tipo='Compra' AND condicion='Contado' AND vencimiento IS DISTINCT FROM emision;
        ALTER TABLE documentos ENABLE TRIGGER compra_proteger_update;
    END IF;
END $$;

ALTER TABLE documentos ADD COLUMN IF NOT EXISTS tipo_compra text NOT NULL DEFAULT 'Factura'
    CHECK (tipo_compra IN ('Factura','Nota de crédito'));
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS numero_legal_origen text;
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS saldo_compra numeric(20,2) NOT NULL DEFAULT 0
    CHECK (saldo_compra >= 0);

-- Backfill only once, without invoking purchase state transitions.
DO $$
BEGIN
    IF to_regclass('compra_legal_por_tipo') IS NULL THEN
        ALTER TABLE documentos DISABLE TRIGGER compra_proteger_update;
        UPDATE documentos SET saldo_compra=total WHERE tipo='Compra' AND condicion<>'Contado';
        ALTER TABLE documentos ENABLE TRIGGER compra_proteger_update;
        CREATE UNIQUE INDEX compra_legal_por_tipo
            ON documentos(proveedor,tipo_compra,coalesce(timbrado,''),numero) WHERE tipo='Compra';
    END IF;
END $$;
DROP INDEX IF EXISTS compra_unica;

CREATE OR REPLACE FUNCTION aplicar_stock_compra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE factor integer;
    linea record;
    etiqueta text;
BEGIN
    factor := (NEW.aprobado AND NOT NEW.anulado)::integer - (OLD.aprobado AND NOT OLD.anulado)::integer;
    IF factor=0 OR NOT NEW.actualiza_stock THEN RETURN NEW; END IF;
    etiqueta := 'Compra · ' || NEW.tipo_compra || ' · ' || CASE WHEN NEW.anulado THEN 'Anulación'
        WHEN factor<0 THEN 'Desaprobación' ELSE 'Aprobación' END;
    FOR linea IN SELECT articulo,min(codigo) codigo,sum(cantidad)*factor*TG_ARGV[0]::integer delta
                 FROM documento_articulos WHERE documento=NEW.id AND repone GROUP BY articulo ORDER BY articulo
    LOOP
        INSERT INTO stock(deposito,articulo) VALUES(NEW.deposito,linea.articulo) ON CONFLICT DO NOTHING;
        UPDATE stock SET cantidad=cantidad+linea.delta,revision=revision+1
        WHERE deposito=NEW.deposito AND articulo=linea.articulo AND cantidad+linea.delta>=0;
        IF NOT FOUND THEN RAISE EXCEPTION 'Stock insuficiente para el artículo %.',linea.codigo; END IF;
        INSERT INTO movimientos_stock(deposito,articulo,cantidad,usuario,concepto,compra)
        VALUES(NEW.deposito,linea.articulo,linea.delta,NEW.compra_editado_por,etiqueta,NEW.id);
    END LOOP;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS compra_aplicar_stock ON documentos;
CREATE TRIGGER compra_aplicar_stock AFTER UPDATE OF aprobado,anulado ON documentos
FOR EACH ROW WHEN (NEW.tipo='Compra' AND NEW.tipo_compra='Factura' AND
    (OLD.aprobado IS DISTINCT FROM NEW.aprobado OR OLD.anulado IS DISTINCT FROM NEW.anulado))
EXECUTE FUNCTION aplicar_stock_compra('1');

DROP TRIGGER IF EXISTS compra_nota_aplicar_stock ON documentos;
CREATE TRIGGER compra_nota_aplicar_stock AFTER UPDATE OF aprobado,anulado ON documentos
FOR EACH ROW WHEN (NEW.tipo='Compra' AND NEW.tipo_compra='Nota de crédito' AND
    (OLD.aprobado IS DISTINCT FROM NEW.aprobado OR OLD.anulado IS DISTINCT FROM NEW.anulado))
EXECUTE FUNCTION aplicar_stock_compra('-1');
