ALTER TABLE public.asiento_partidas
    ADD COLUMN IF NOT EXISTS articulo bigint REFERENCES public.articulos(id),
    ADD COLUMN IF NOT EXISTS tipo_auxiliar text GENERATED ALWAYS AS (
        CASE WHEN cliente IS NOT NULL THEN 'cliente'
             WHEN proveedor IS NOT NULL THEN 'proveedor'
             WHEN articulo IS NOT NULL THEN 'articulo' END) STORED,
    ADD COLUMN IF NOT EXISTS auxiliar bigint GENERATED ALWAYS AS (
        coalesce(cliente,proveedor,articulo)) STORED;
ALTER TABLE public.asiento_partidas DROP CONSTRAINT IF EXISTS asiento_auxiliar_unico;
ALTER TABLE public.asiento_partidas ADD CONSTRAINT asiento_auxiliar_unico
    CHECK (num_nonnulls(cliente,proveedor,articulo)<=1);
CREATE INDEX IF NOT EXISTS asiento_partidas_auxiliar_idx
    ON public.asiento_partidas(empresa_id,cuenta,tipo_auxiliar,auxiliar);
