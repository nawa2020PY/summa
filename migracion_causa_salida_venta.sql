ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS causa_salida_venta bigint REFERENCES public.causas_stock(id);

COMMENT ON COLUMN public.opciones.causa_salida_venta IS
    'Causa de stock usada en salidas por venta (incluidas las generadas automáticamente desde el POS).';

UPDATE public.opciones o
SET causa_salida_venta = c.id
FROM public.causas_stock c
WHERE o.causa_salida_venta IS NULL
  AND c.activo
  AND c.permite_salida
  AND lower(c.descripcion) = lower('Salida por Venta');
