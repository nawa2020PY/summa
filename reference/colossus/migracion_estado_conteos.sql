ALTER TABLE public.conteos
    ADD COLUMN IF NOT EXISTS ultima_aprobacion_en timestamptz,
    ADD COLUMN IF NOT EXISTS ultima_aprobacion_por bigint REFERENCES public.usuarios(id),
    ADD COLUMN IF NOT EXISTS desaprobado_en timestamptz,
    ADD COLUMN IF NOT EXISTS desaprobado_por bigint REFERENCES public.usuarios(id),
    ADD COLUMN IF NOT EXISTS anulado_en timestamptz,
    ADD COLUMN IF NOT EXISTS anulado_por bigint REFERENCES public.usuarios(id);

ALTER TABLE public.movimientos_stock
    DROP CONSTRAINT IF EXISTS movimientos_stock_linea_conteo_key;
CREATE INDEX IF NOT EXISTS movimientos_stock_linea_conteo_idx
    ON public.movimientos_stock(linea_conteo) WHERE linea_conteo IS NOT NULL;
