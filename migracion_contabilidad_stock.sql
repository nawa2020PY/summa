ALTER TABLE public.causas_stock ADD COLUMN IF NOT EXISTS cuenta_costo bigint;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.causas_stock'::regclass
                   AND conname='causas_stock_cuenta_costo_fk') THEN
        ALTER TABLE public.causas_stock ADD CONSTRAINT causas_stock_cuenta_costo_fk
            FOREIGN KEY (empresa_id,cuenta_costo) REFERENCES public.cuentas_contables(empresa_id,id);
    END IF;
END $$;

ALTER TABLE public.causas_stock ADD COLUMN IF NOT EXISTS cuenta_contrapartida_entrada bigint;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.causas_stock'::regclass
                   AND conname='causas_stock_contrapartida_entrada_fk') THEN
        ALTER TABLE public.causas_stock ADD CONSTRAINT causas_stock_contrapartida_entrada_fk
            FOREIGN KEY (empresa_id,cuenta_contrapartida_entrada) REFERENCES public.cuentas_contables(empresa_id,id);
    END IF;
END $$;

ALTER TABLE public.documentos_stock_detalle
    ADD COLUMN IF NOT EXISTS cuenta_costo_aplicada bigint,
    ADD COLUMN IF NOT EXISTS cuenta_inventario_aplicada bigint;
DO $$
DECLARE campo text;
BEGIN
    FOREACH campo IN ARRAY ARRAY['cuenta_costo_aplicada','cuenta_inventario_aplicada'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.documentos_stock_detalle'::regclass
            AND conname='stock_detalle_'||campo||'_fk') THEN
            EXECUTE format('ALTER TABLE public.documentos_stock_detalle ADD CONSTRAINT %I
                FOREIGN KEY (empresa_id,%I) REFERENCES public.cuentas_contables(empresa_id,id)',
                'stock_detalle_'||campo||'_fk',campo);
        END IF;
    END LOOP;
END $$;
