CREATE TABLE IF NOT EXISTS ordenes_compra (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha date NOT NULL,
    proveedor bigint NOT NULL REFERENCES proveedores,
    deposito bigint NOT NULL REFERENCES depositos,
    moneda bigint NOT NULL REFERENCES monedas,
    condicion text NOT NULL CHECK (condicion IN ('Contado','Crédito','Cuotas')),
    termino_pago bigint REFERENCES terminos_pago,
    total numeric(20,2) NOT NULL CHECK (total >= 0),
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por bigint NOT NULL REFERENCES usuarios,
    modificado_en timestamptz,
    modificado_por bigint REFERENCES usuarios,
    version integer NOT NULL DEFAULT 1,
    CHECK ((condicion = 'Contado') = (termino_pago IS NULL))
);

CREATE TABLE IF NOT EXISTS orden_compra_articulos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    orden bigint NOT NULL REFERENCES ordenes_compra ON DELETE CASCADE,
    articulo bigint NOT NULL REFERENCES articulos,
    codigo text NOT NULL,
    nombre text NOT NULL,
    unidad text NOT NULL,
    cantidad numeric(18,3) NOT NULL CHECK (cantidad > 0),
    costo numeric(20,2) NOT NULL CHECK (costo >= 0),
    total numeric(20,2) NOT NULL CHECK (total >= 0)
);

ALTER TABLE documentos ADD COLUMN IF NOT EXISTS orden_compra bigint REFERENCES ordenes_compra;
ALTER TABLE documento_articulos ADD COLUMN IF NOT EXISTS orden_compra_linea bigint REFERENCES orden_compra_articulos;
CREATE INDEX IF NOT EXISTS documentos_orden_compra ON documentos(orden_compra) WHERE orden_compra IS NOT NULL;
CREATE INDEX IF NOT EXISTS documento_articulos_orden ON documento_articulos(orden_compra_linea) WHERE orden_compra_linea IS NOT NULL;
CREATE INDEX IF NOT EXISTS orden_compra_articulos_orden ON orden_compra_articulos(orden);

-- Orders linked before the approval workflow was introduced are already in use.
ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS aprobado boolean;
ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS anulado boolean NOT NULL DEFAULT false;
ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS aprobado_en timestamptz;
ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS aprobado_por bigint REFERENCES usuarios;
ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS anulado_en timestamptz;
ALTER TABLE ordenes_compra ADD COLUMN IF NOT EXISTS anulado_por bigint REFERENCES usuarios;
UPDATE ordenes_compra o SET aprobado=EXISTS (SELECT 1 FROM documentos d WHERE d.orden_compra=o.id)
WHERE o.aprobado IS NULL;
ALTER TABLE ordenes_compra ALTER COLUMN aprobado SET DEFAULT false, ALTER COLUMN aprobado SET NOT NULL;

CREATE OR REPLACE VIEW orden_compra_avance AS
SELECT l.id,l.orden,l.articulo,l.codigo,l.nombre,l.unidad,l.cantidad,l.costo,l.total,
       coalesce(f.cantidad,0) facturado,l.cantidad-coalesce(f.cantidad,0) pendiente
FROM orden_compra_articulos l
LEFT JOIN LATERAL (
    SELECT sum(a.cantidad) cantidad FROM documento_articulos a
    JOIN documentos d ON d.id=a.documento
    WHERE a.orden_compra_linea=l.id AND d.orden_compra=l.orden
      AND d.tipo='Compra' AND d.tipo_compra='Factura' AND d.aprobado AND NOT d.anulado
) f ON true;

CREATE OR REPLACE FUNCTION validar_facturacion_orden() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    orden ordenes_compra%ROWTYPE;
BEGIN
    SELECT * INTO STRICT orden FROM ordenes_compra WHERE id=NEW.orden_compra FOR UPDATE;
    IF NOT orden.aprobado OR orden.anulado THEN
        RAISE EXCEPTION 'La orden debe estar aprobada y vigente para facturar.';
    END IF;
    IF NEW.tipo <> 'Compra' OR NEW.tipo_compra <> 'Factura' OR
       (NEW.proveedor,NEW.deposito,NEW.moneda) IS DISTINCT FROM (orden.proveedor,orden.deposito,orden.moneda) THEN
        RAISE EXCEPTION 'La factura debe conservar el proveedor, depósito y moneda de su orden.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM documento_articulos WHERE documento=NEW.id)
       OR EXISTS (
           SELECT 1 FROM documento_articulos a LEFT JOIN orden_compra_articulos l ON l.id=a.orden_compra_linea
           WHERE a.documento=NEW.id AND (l.orden IS DISTINCT FROM orden.id OR
                (a.articulo,a.unidad) IS DISTINCT FROM (l.articulo,l.unidad))
       ) THEN
        RAISE EXCEPTION 'Las líneas deben corresponder a los artículos y unidades de la orden.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM documento_articulos a JOIN orden_compra_avance l ON l.id=a.orden_compra_linea
        WHERE a.documento=NEW.id
        GROUP BY l.id,l.pendiente HAVING sum(a.cantidad)>l.pendiente
    ) THEN
        RAISE EXCEPTION 'La factura supera el saldo pendiente de una línea de la orden de compra.';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS documentos_validar_orden ON documentos;
CREATE TRIGGER documentos_validar_orden BEFORE UPDATE OF aprobado ON documentos
FOR EACH ROW WHEN (NEW.orden_compra IS NOT NULL AND NEW.aprobado AND NOT OLD.aprobado AND NOT NEW.anulado)
EXECUTE FUNCTION validar_facturacion_orden();
