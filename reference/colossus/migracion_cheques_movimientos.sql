ALTER TABLE public.movimiento_financiero_pagos
    ADD COLUMN IF NOT EXISTS cheque_cliente bigint REFERENCES public.cheques_clientes(id),
    ADD COLUMN IF NOT EXISTS cheque_propio bigint REFERENCES public.cheques_propios(id);

CREATE UNIQUE INDEX IF NOT EXISTS movimiento_financiero_pagos_cheque_cliente_uidx
    ON public.movimiento_financiero_pagos (cheque_cliente) WHERE cheque_cliente IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS movimiento_financiero_pagos_cheque_propio_uidx
    ON public.movimiento_financiero_pagos (cheque_propio) WHERE cheque_propio IS NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='movimiento_financiero_pagos_un_cheque_check') THEN
        ALTER TABLE public.movimiento_financiero_pagos
            ADD CONSTRAINT movimiento_financiero_pagos_un_cheque_check
            CHECK (cheque_cliente IS NULL OR cheque_propio IS NULL);
    END IF;
END $$;
