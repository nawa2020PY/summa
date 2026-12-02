-- Terminal POS por computadora + detalle de pagos con tarjeta.
ALTER TABLE public.computadoras
    ADD COLUMN IF NOT EXISTS utiliza_pos boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS utilizar_pos_bancard boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS url_pos_bancard text,
    ADD COLUMN IF NOT EXISTS utilizar_pos_dinelco boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS url_pos_dinelco text;

ALTER TABLE public.documento_pagos
    ADD COLUMN IF NOT EXISTS metodo_tarjeta text
        CHECK (metodo_tarjeta IS NULL OR metodo_tarjeta IN ('Bancard', 'Dinelco', 'Manual')),
    ADD COLUMN IF NOT EXISTS cuotas_tarjeta integer NOT NULL DEFAULT 0
        CHECK (cuotas_tarjeta = 0 OR cuotas_tarjeta >= 2),
    ADD COLUMN IF NOT EXISTS tarjeta_ultimos text,
    ADD COLUMN IF NOT EXISTS nro_cupon text;
