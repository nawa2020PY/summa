ALTER TABLE public.tipos_pago
    ADD COLUMN IF NOT EXISTS mostrar_en_pos boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.tipos_pago.mostrar_en_pos IS
    'Si es verdadero, el tipo de pago aparece en la factura POS.';
