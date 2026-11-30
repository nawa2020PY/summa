ALTER TABLE public.descuentos
    ALTER COLUMN articulo DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'Lista' CHECK (tipo IN ('Filtro','Lista')),
    ADD COLUMN IF NOT EXISTS grupo bigint,
    ADD COLUMN IF NOT EXISTS area bigint,
    ADD COLUMN IF NOT EXISTS rubro bigint,
    ADD COLUMN IF NOT EXISTS subrubro bigint;

CREATE TABLE IF NOT EXISTS public.descuento_articulos (
    descuento bigint NOT NULL REFERENCES public.descuentos(id) ON DELETE CASCADE,
    articulo bigint NOT NULL REFERENCES public.articulos(id),
    porcentaje numeric(5,2) NOT NULL CHECK(porcentaje BETWEEN 0 AND 100),
    PRIMARY KEY(descuento,articulo)
);
CREATE INDEX IF NOT EXISTS descuento_articulos_articulo_idx ON public.descuento_articulos(articulo,descuento);

INSERT INTO public.descuento_articulos(descuento,articulo,porcentaje)
SELECT id,articulo,porcentaje FROM public.descuentos WHERE articulo IS NOT NULL
ON CONFLICT DO NOTHING;

ALTER TABLE public.orden_venta_articulos
    ADD COLUMN IF NOT EXISTS descuento_regla bigint REFERENCES public.descuentos(id),
    ADD COLUMN IF NOT EXISTS descuento_porcentaje numeric(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS descuento_monto numeric(24,6) NOT NULL DEFAULT 0;

ALTER TABLE public.documento_articulos
    ADD COLUMN IF NOT EXISTS descuento_porcentaje numeric(5,2);

ALTER TABLE IF EXISTS public.opciones
    ADD COLUMN IF NOT EXISTS venta_descuento_orden_pendiente boolean NOT NULL DEFAULT false;

DO $$
BEGIN
    IF to_regrole('nawa_operativo') IS NOT NULL AND to_regprocedure('public.nawa_empresa()') IS NOT NULL THEN
        ALTER TABLE public.descuento_articulos ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS nawa_empresa ON public.descuento_articulos;
        CREATE POLICY nawa_empresa ON public.descuento_articulos TO nawa_operativo
            USING (EXISTS(SELECT 1 FROM public.descuentos d WHERE d.id=descuento))
            WITH CHECK (EXISTS(SELECT 1 FROM public.descuentos d WHERE d.id=descuento)
                        AND EXISTS(SELECT 1 FROM public.articulos a WHERE a.id=articulo));
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.descuento_articulos TO nawa_operativo;
    END IF;
END $$;
