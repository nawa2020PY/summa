ALTER TABLE sucursales ADD COLUMN IF NOT EXISTS deposito_venta bigint;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid='sucursales'::regclass AND conname='sucursales_deposito_venta_fk'
    ) THEN
        ALTER TABLE sucursales ADD CONSTRAINT sucursales_deposito_venta_fk
            FOREIGN KEY (deposito_venta, id) REFERENCES depositos(id, sucursal);
    END IF;
END $$;
