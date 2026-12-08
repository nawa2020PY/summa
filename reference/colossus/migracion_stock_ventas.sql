ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS venta_actualiza_stock boolean NOT NULL DEFAULT true;

-- Recognize earlier sales that were set to deduct stock or already did so.
UPDATE public.documentos d
SET actualiza_stock = true
WHERE d.tipo = 'Venta' AND NOT d.actualiza_stock
  AND EXISTS (
    SELECT 1 FROM public.documento_articulos l
    WHERE l.documento = d.id AND (
        l.repone OR EXISTS (
            SELECT 1 FROM public.movimientos_stock m
            WHERE m.linea_documento = l.id AND m.cantidad < 0
        )
    )
  );
