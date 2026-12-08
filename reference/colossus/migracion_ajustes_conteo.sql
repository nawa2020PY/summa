ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS causa_ajuste_entrada bigint REFERENCES public.causas_stock(id),
    ADD COLUMN IF NOT EXISTS causa_ajuste_salida bigint REFERENCES public.causas_stock(id);

ALTER TABLE public.documentos_stock
    ADD COLUMN IF NOT EXISTS conteo_origen bigint REFERENCES public.conteos(id);

CREATE UNIQUE INDEX IF NOT EXISTS documentos_stock_conteo_tipo_idx
    ON public.documentos_stock(conteo_origen,tipo) WHERE conteo_origen IS NOT NULL;

ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS conteo_actualiza_stock boolean NOT NULL DEFAULT true;

ALTER TABLE public.conteos
    ADD COLUMN IF NOT EXISTS aplica_stock_directo boolean;
