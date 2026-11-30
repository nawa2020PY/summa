ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_modalidad_fiscal text
    CHECK (venta_modalidad_fiscal IN ('autoimpresor', 'sifen', 'preimpresa'));
