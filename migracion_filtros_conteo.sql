ALTER TABLE public.conteos
    ADD COLUMN IF NOT EXISTS filtros_articulos jsonb;
