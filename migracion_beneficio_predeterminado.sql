ALTER TABLE public.centros_costos
    ADD COLUMN IF NOT EXISTS beneficio_predeterminado bigint;

DO $estructura$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid='public.centros_costos'::regclass
                     AND conname='centros_costos_beneficio_pred_fk') THEN
        ALTER TABLE public.centros_costos
            ADD CONSTRAINT centros_costos_beneficio_pred_fk FOREIGN KEY (empresa_id,beneficio_predeterminado)
                REFERENCES public.centros_beneficios(empresa_id,id),
            ADD CONSTRAINT centros_costos_beneficio_pred_imputable
                CHECK (beneficio_predeterminado IS NULL OR imputable);
    END IF;
END
$estructura$;

CREATE INDEX IF NOT EXISTS centros_costos_beneficio_pred_idx
    ON public.centros_costos (empresa_id,beneficio_predeterminado)
    WHERE beneficio_predeterminado IS NOT NULL;
