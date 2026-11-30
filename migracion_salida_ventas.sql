ALTER TABLE documentos_stock
    ADD COLUMN IF NOT EXISTS orden_venta bigint REFERENCES ordenes_venta(id),
    ADD COLUMN IF NOT EXISTS factura_venta bigint REFERENCES documentos(id),
    DROP CONSTRAINT IF EXISTS documentos_stock_origen_venta_check;

ALTER TABLE documentos_stock ADD CONSTRAINT documentos_stock_origen_venta_check CHECK (
    (orden_venta IS NULL AND factura_venta IS NULL)
    OR (tipo = 'Salida' AND tipo_transaccion IS NOT DISTINCT FROM 'Salida por Ventas'
        AND orden_compra IS NULL AND factura_compra IS NULL)
);

CREATE INDEX IF NOT EXISTS documentos_stock_orden_venta_idx ON documentos_stock(orden_venta) WHERE orden_venta IS NOT NULL;
CREATE INDEX IF NOT EXISTS documentos_stock_factura_venta_idx ON documentos_stock(factura_venta) WHERE factura_venta IS NOT NULL;
