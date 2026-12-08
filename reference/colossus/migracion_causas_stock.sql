ALTER TABLE causas_stock
    ADD COLUMN IF NOT EXISTS permite_entrada boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS permite_salida boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS permite_traslado boolean NOT NULL DEFAULT true;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_attribute
               WHERE attrelid = 'causas_stock'::regclass AND attname = 'tipo_uso' AND NOT attisdropped) THEN
        UPDATE causas_stock SET
            permite_entrada = tipo_uso IN ('Todos', 'Entrada'),
            permite_salida = tipo_uso IN ('Todos', 'Salida'),
            permite_traslado = tipo_uso IN ('Todos', 'Traslado')
        WHERE tipo_uso <> 'Todos';
        ALTER TABLE causas_stock DROP COLUMN tipo_uso;
    END IF;
END $$;
