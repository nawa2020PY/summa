CREATE TABLE IF NOT EXISTS public.monedas_no_habilitadas (
    empresa_id bigint NOT NULL REFERENCES public.empresas(id),
    moneda bigint NOT NULL REFERENCES public.monedas(id),
    PRIMARY KEY (empresa_id, moneda)
);
ALTER TABLE public.monedas_no_habilitadas ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.monedas_no_habilitadas;
CREATE POLICY nawa_empresa ON public.monedas_no_habilitadas TO nawa_operativo
    USING (empresa_id=public.nawa_empresa());
GRANT SELECT, INSERT, DELETE ON public.monedas_no_habilitadas TO nawa_operativo;
