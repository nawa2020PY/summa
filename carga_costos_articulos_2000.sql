-- Carga inicial de costos: 2000 PYG a artículos sin registro en costos_articulos.
-- No modifica filas existentes.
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
