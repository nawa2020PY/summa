-- Canje de vales de compras en cobros (documento_pagos ↔ vales).
ALTER TABLE public.documento_pagos
    ADD COLUMN IF NOT EXISTS vale bigint;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.documento_pagos'::regclass
          AND conname = 'documento_pagos_vale_fk'
    ) THEN
        ALTER TABLE public.documento_pagos
            ADD CONSTRAINT documento_pagos_vale_fk
            FOREIGN KEY (vale) REFERENCES public.vales(id);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS documento_pagos_vale_uidx
    ON public.documento_pagos (vale)
    WHERE vale IS NOT NULL;

ALTER TABLE public.vales
    ADD COLUMN IF NOT EXISTS canje_documento bigint,
    ADD COLUMN IF NOT EXISTS canje_pago bigint,
    ADD COLUMN IF NOT EXISTS canjeado_en timestamptz,
    ADD COLUMN IF NOT EXISTS canjeado_por text;

COMMENT ON COLUMN public.vales.canje_documento IS
    'Factura de venta donde se canjeó el vale.';
COMMENT ON COLUMN public.documento_pagos.vale IS
    'Vale de compras aplicado en este cobro.';
