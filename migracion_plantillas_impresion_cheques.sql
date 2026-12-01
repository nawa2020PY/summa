CREATE TABLE IF NOT EXISTS public.plantillas_impresion_cheques (
    chequera bigint PRIMARY KEY REFERENCES public.chequeras(id) ON DELETE CASCADE,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    ancho_mm numeric(8,2) NOT NULL CHECK (ancho_mm > 20 AND ancho_mm <= 400),
    alto_mm numeric(8,2) NOT NULL CHECK (alto_mm > 20 AND alto_mm <= 300),
    campos jsonb NOT NULL DEFAULT '[]'::jsonb,
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL,
    editado_en timestamptz,
    editado_por text,
    CHECK (jsonb_typeof(campos) = 'array')
);

DO $$
BEGIN
    IF to_regrole('nawa_operativo') IS NOT NULL AND to_regprocedure('public.nawa_empresa()') IS NOT NULL THEN
        ALTER TABLE public.plantillas_impresion_cheques ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS nawa_empresa ON public.plantillas_impresion_cheques;
        CREATE POLICY nawa_empresa ON public.plantillas_impresion_cheques
            TO nawa_operativo
            USING (empresa_id = public.nawa_empresa())
            WITH CHECK (
                empresa_id = public.nawa_empresa()
                AND EXISTS (
                    SELECT 1 FROM public.chequeras q
                    WHERE q.id = plantillas_impresion_cheques.chequera
                      AND q.empresa_id = public.nawa_empresa()
                )
            );
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.plantillas_impresion_cheques TO nawa_operativo;
    END IF;
END $$;
