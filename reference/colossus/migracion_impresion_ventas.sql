ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS venta_domicilio_fiscal text,
    ADD COLUMN IF NOT EXISTS venta_actividad_economica text,
    ADD COLUMN IF NOT EXISTS venta_genera_cdc boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS venta_tipo_contribuyente smallint NOT NULL DEFAULT 2
        CHECK (venta_tipo_contribuyente IN (1, 2));
ALTER TABLE public.documentos
    ADD COLUMN IF NOT EXISTS impresiones integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS impreso_en timestamptz,
    ADD COLUMN IF NOT EXISTS impreso_por bigint;
ALTER TABLE public.documentos
    ADD COLUMN IF NOT EXISTS sifen_cdc text,
    ADD COLUMN IF NOT EXISTS sifen_estado text,
    ADD COLUMN IF NOT EXISTS sifen_comentario text,
    ADD COLUMN IF NOT EXISTS sifen_qr_url text;
ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS venta_copias smallint CHECK (venta_copias IN (1, 2)),
    ADD COLUMN IF NOT EXISTS venta_papel text CHECK (venta_papel IN ('ticket80', 'ticket58', 'a4'));
ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS venta_imprime_actividades text NOT NULL DEFAULT 'todas'
        CHECK (venta_imprime_actividades IN ('ninguna', 'todas', 'principal'));
ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS venta_cliente_ocasional bigint REFERENCES public.clientes(id);
