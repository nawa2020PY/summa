ALTER TABLE public.conceptos_financieros
    ADD COLUMN IF NOT EXISTS cuenta_contable bigint REFERENCES public.cuentas_contables(id);

INSERT INTO public.registros_transaccionales(codigo,nombre)
VALUES ('MF','Movimiento financiero') ON CONFLICT (codigo) DO NOTHING;
