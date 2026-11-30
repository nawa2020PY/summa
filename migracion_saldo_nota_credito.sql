ALTER TABLE public.documentos
    ADD COLUMN IF NOT EXISTS aplicado_saldo_nc numeric(20,2) NOT NULL DEFAULT 0
    CHECK (aplicado_saldo_nc >= 0 AND aplicado_saldo_nc <= total);
