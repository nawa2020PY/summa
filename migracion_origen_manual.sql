DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid = 'documentos'::regclass
        AND conname = 'documentos_numero_origen_valido'
    ) THEN
        ALTER TABLE documentos DROP COLUMN transaccion_origen, DROP COLUMN numero_transaccion_origen;
        ALTER TABLE documentos
            ADD COLUMN transaccion_origen text GENERATED ALWAYS AS (
                CASE WHEN orden_compra IS NOT NULL THEN 'OC'
                     WHEN origen IS NOT NULL AND tipo = 'Compra' THEN 'FC'
                     WHEN origen IS NOT NULL AND tipo = 'Nota de crédito' THEN 'FV'
                     WHEN tipo = 'Compra' AND tipo_compra = 'Nota de crédito' THEN 'NCC'
                     WHEN tipo = 'Compra' THEN 'FC'
                     WHEN tipo = 'Nota de crédito' THEN 'NCV'
                     WHEN tipo = 'Venta' THEN 'FV' END
            ) STORED NOT NULL REFERENCES registros_transaccionales(codigo),
            ADD COLUMN numero_transaccion_origen bigint GENERATED ALWAYS AS (
                coalesce(orden_compra, origen, 0)
            ) STORED NOT NULL,
            ADD CONSTRAINT documentos_numero_origen_valido CHECK (numero_transaccion_origen >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conrelid = 'documentos_stock'::regclass
        AND conname = 'documentos_stock_numero_origen_valido'
    ) THEN
        ALTER TABLE documentos_stock DROP COLUMN transaccion_origen, DROP COLUMN numero_transaccion_origen;
        ALTER TABLE documentos_stock
            ADD COLUMN transaccion_origen text GENERATED ALWAYS AS (
                CASE WHEN orden_compra IS NOT NULL THEN 'OC'
                     WHEN tipo = 'Entrada' THEN 'ES'
                     WHEN tipo = 'Salida' THEN 'SS'
                     WHEN tipo = 'Traslado' THEN 'TS' END
            ) STORED NOT NULL REFERENCES registros_transaccionales(codigo),
            ADD COLUMN numero_transaccion_origen bigint GENERATED ALWAYS AS (
                coalesce(orden_compra, 0)
            ) STORED NOT NULL,
            ADD CONSTRAINT documentos_stock_numero_origen_valido CHECK (numero_transaccion_origen >= 0);
    END IF;
END $$;
