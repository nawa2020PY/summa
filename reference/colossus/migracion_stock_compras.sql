ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS compra_actualiza_stock boolean NOT NULL DEFAULT true;
