-- Conserva la auditoría existente y completa únicamente las fechas vacías.
DO $$
DECLARE
    tabla text;
BEGIN
    FOREACH tabla IN ARRAY ARRAY[
        'documentos','documentos_stock','ordenes_compra','ordenes_venta',
        'movimientos_financieros','conteos','sesiones','asientos_contables','cierres_contables'
    ] LOOP
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema='public' AND table_name=tabla AND column_name='creado_en') THEN
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN creado_en SET DEFAULT now()',tabla);
            EXECUTE format('UPDATE public.%I SET creado_en=now() WHERE creado_en IS NULL',tabla);
        END IF;
    END LOOP;
END $$;
