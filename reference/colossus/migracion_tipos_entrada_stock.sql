-- El esquema anterior podía dejar este CHECK con un nombre automático.
DO $$
DECLARE
    definicion text;
BEGIN
    SELECT pg_get_expr(conbin, conrelid) INTO definicion
    FROM pg_constraint
    WHERE conrelid = 'documentos_stock'::regclass
      AND conname = 'documentos_stock_check2' AND contype = 'c';

    IF regexp_replace(definicion, '[[:space:]]', '', 'g') =
        '((tipo_transaccionISNULL)OR((tipo=''Entrada''::text)AND(tipo_transaccion=ANY(ARRAY[''EntradaporAjustes''::text,''EntradaporCompras''::text,''DevolucióndeClientes''::text]))AND((orden_compraISNULL)OR(tipo_transaccion=''EntradaporCompras''::text))))'
    THEN
        ALTER TABLE documentos_stock DROP CONSTRAINT documentos_stock_check2;
    END IF;
END $$;

ALTER TABLE documentos_stock
    ADD COLUMN IF NOT EXISTS tipo_transaccion text,
    DROP CONSTRAINT IF EXISTS documentos_stock_tipo_transaccion_check;

ALTER TABLE documentos_stock
    ADD CONSTRAINT documentos_stock_tipo_transaccion_check CHECK (
        tipo_transaccion IS NULL
        OR (
            tipo = 'Entrada'
            AND tipo_transaccion IN ('Entrada por Ajustes', 'Entrada por Compras', 'Devolución de Clientes')
            AND (orden_compra IS NULL OR tipo_transaccion = 'Entrada por Compras')
        )
        OR (
            tipo = 'Salida'
            AND tipo_transaccion IN ('Salida por Ajustes', 'Salida por Compras', 'Salida por Ventas', 'Devolución a Proveedores')
        )
    );
