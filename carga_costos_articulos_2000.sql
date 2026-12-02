-- 1) Alta de filas faltantes en costos_articulos con costo 2000 PYG.
INSERT INTO public.costos_articulos (
    empresa, articulo, nombre, unidad, barras, tipo_costeo,
    costo_promedio, costo_fifo, costo_lifo, precio_ultima_compra,
    cantidad_costeada, valor_promedio, valor_fifo, valor_lifo
)
SELECT
    a.empresa_id,
    a.id,
    a.nombre,
    a.unidad,
    a.barras,
    public.metodo_costeo_empresa(a.empresa_id),
    2000, 2000, 2000, 2000,
    0, 0, 0, 0
FROM public.articulos a
WHERE NOT EXISTS (
    SELECT 1
    FROM public.costos_articulos c
    WHERE c.empresa = a.empresa_id
      AND c.articulo = a.id
      AND c.unidad = a.unidad
);

-- 2) Artículos con registro pero sin costo (0 o NULL) → 2000 PYG.
UPDATE public.costos_articulos c
SET
    costo_promedio = 2000,
    costo_fifo = 2000,
    costo_lifo = 2000,
    precio_ultima_compra = CASE
        WHEN coalesce(c.precio_ultima_compra, 0) = 0 THEN 2000
        ELSE c.precio_ultima_compra
    END,
    valor_promedio = CASE
        WHEN coalesce(c.cantidad_costeada, 0) > 0 THEN c.cantidad_costeada * 2000
        ELSE coalesce(c.valor_promedio, 0)
    END,
    valor_fifo = CASE
        WHEN coalesce(c.cantidad_costeada, 0) > 0 THEN c.cantidad_costeada * 2000
        ELSE coalesce(c.valor_fifo, 0)
    END,
    valor_lifo = CASE
        WHEN coalesce(c.cantidad_costeada, 0) > 0 THEN c.cantidad_costeada * 2000
        ELSE coalesce(c.valor_lifo, 0)
    END
WHERE coalesce(c.costo_actual, 0) = 0;
