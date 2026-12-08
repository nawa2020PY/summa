CREATE TABLE IF NOT EXISTS ordenes_venta (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL REFERENCES empresas(id),
    fecha date NOT NULL,
    cliente bigint REFERENCES clientes(id),
    deposito bigint NOT NULL REFERENCES depositos(id),
    lista bigint NOT NULL REFERENCES listas_precios(id),
    moneda bigint NOT NULL REFERENCES monedas(id),
    condicion text NOT NULL CHECK (condicion IN ('Contado','Crédito','Cuotas')),
    termino_pago bigint REFERENCES terminos_pago(id),
    total numeric(24,6) NOT NULL CHECK (total >= 0),
    aprobado boolean NOT NULL DEFAULT false,
    anulado boolean NOT NULL DEFAULT false,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por bigint NOT NULL REFERENCES usuarios(id),
    modificado_en timestamptz,
    modificado_por bigint REFERENCES usuarios(id),
    aprobado_en timestamptz,
    aprobado_por bigint REFERENCES usuarios(id),
    anulado_en timestamptz,
    anulado_por bigint REFERENCES usuarios(id),
    version integer NOT NULL DEFAULT 1,
    UNIQUE (empresa_id,id),
    CHECK ((condicion = 'Contado') = (termino_pago IS NULL))
);

CREATE TABLE IF NOT EXISTS orden_venta_articulos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL,
    orden bigint NOT NULL,
    articulo bigint NOT NULL REFERENCES articulos(id),
    codigo text NOT NULL,
    nombre text NOT NULL,
    unidad text NOT NULL,
    cantidad numeric(18,3) NOT NULL CHECK (cantidad > 0),
    costo numeric(24,6) NOT NULL CHECK (costo >= 0),
    total numeric(24,6) NOT NULL CHECK (total >= 0),
    FOREIGN KEY (empresa_id,orden) REFERENCES ordenes_venta(empresa_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS orden_venta_articulos_orden ON orden_venta_articulos(orden);
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS orden_venta bigint REFERENCES ordenes_venta(id);
DROP INDEX IF EXISTS documentos_orden_venta_unica;
CREATE INDEX IF NOT EXISTS documentos_orden_venta ON documentos(orden_venta) WHERE orden_venta IS NOT NULL;

CREATE OR REPLACE VIEW orden_venta_avance WITH (security_invoker=true) AS
WITH facturado AS (
    SELECT d.orden_venta, a.articulo, a.unidad, sum(a.cantidad) AS cantidad
    FROM documentos d JOIN documento_articulos a ON a.documento=d.id
    WHERE d.orden_venta IS NOT NULL AND d.tipo='Venta' AND d.aprobado AND NOT d.anulado
    GROUP BY d.orden_venta,a.articulo,a.unidad
), avance AS (
    SELECT l.id,l.empresa_id,l.orden,l.articulo,l.codigo,l.nombre,l.unidad,l.cantidad,l.costo,l.total, least(l.cantidad, greatest(0, coalesce(f.cantidad,0) - coalesce(
        sum(l.cantidad) OVER (PARTITION BY l.orden,l.articulo,l.unidad ORDER BY l.id
                             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) AS facturado
    FROM orden_venta_articulos l
    LEFT JOIN facturado f ON f.orden_venta=l.orden AND f.articulo=l.articulo AND f.unidad=l.unidad
)
SELECT avance.*, cantidad-facturado AS pendiente FROM avance;

DO $$
BEGIN
    IF to_regprocedure('public.nawa_empresa()') IS NOT NULL THEN
        ALTER TABLE ordenes_venta ENABLE ROW LEVEL SECURITY;
        ALTER TABLE orden_venta_articulos ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS nawa_empresa ON ordenes_venta;
        DROP POLICY IF EXISTS nawa_empresa ON orden_venta_articulos;
        CREATE POLICY nawa_empresa ON ordenes_venta TO nawa_operativo USING (empresa_id=public.nawa_empresa());
        CREATE POLICY nawa_empresa ON orden_venta_articulos TO nawa_operativo USING (empresa_id=public.nawa_empresa());
        GRANT SELECT ON orden_venta_avance TO nawa_operativo;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ordenes_venta, orden_venta_articulos TO nawa_operativo;
        GRANT USAGE ON SEQUENCE ordenes_venta_id_seq, orden_venta_articulos_id_seq TO nawa_operativo;
    END IF;
END $$;
