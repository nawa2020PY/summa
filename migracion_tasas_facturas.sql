ALTER TABLE public.documentos
    ADD COLUMN IF NOT EXISTS moneda_secundaria bigint REFERENCES public.monedas(id),
    ADD COLUMN IF NOT EXISTS tasa_secundaria numeric(20,8) CHECK (tasa_secundaria > 0);
