ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS pos_diferir_asientos boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.opciones.pos_diferir_asientos IS
    'Si es verdadero, al aprobar una factura desde la ventana POS no se genera el asiento contable; quedará pendiente para el cierre de caja.';

ALTER TABLE public.documentos
    ADD COLUMN IF NOT EXISTS asiento_generado boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.documentos.asiento_generado IS
    'Indica si la factura de venta ya tiene asiento contable generado. Permite diferir y reprocesar asientos del POS.';

UPDATE public.documentos d
SET asiento_generado = true
WHERE d.tipo = 'Venta'
  AND d.aprobado
  AND NOT d.anulado
  AND NOT d.asiento_generado
  AND EXISTS (
        SELECT 1
        FROM public.asientos_contables a
        WHERE a.empresa_id = d.empresa_id
          AND a.numero_origen = d.id
          AND a.estado = 'aprobado'
          AND a.transaccion_origen IN ('FV', 'CV')
    );
