BEGIN;

SELECT id FROM public.empresas WHERE id = 1 FOR UPDATE;
LOCK TABLE public.centros_costos IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.centros_beneficios IN SHARE MODE;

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

DO $asignar$
DECLARE
    empresa_destino constant bigint := 1;
    vinculo record;
    costo record;
    beneficio_id bigint;
    asignados integer := 0;
BEGIN
    FOR vinculo IN SELECT * FROM (VALUES
            ('DIR-SW-MED', 'SW-MED'),
            ('DIR-SW-SAAS', 'SW-SAAS'),
            ('DIR-SW-SOP', 'SW-SOP'),
            ('DIR-CON-PROC', 'CON-PROC'),
            ('DIR-CON-ERP', 'CON-ERP'),
            ('DIR-CON-SEG', 'CON-SEG'),
            ('DIR-TEC-HW', 'TEC-HW'),
            ('DIR-TEC-LIC', 'TEC-LIC'),
            ('DIR-TEC-GAR', 'TEC-GAR')
    ) AS propuesta(codigo_costo,codigo_beneficio)
    LOOP
        SELECT id,beneficio_predeterminado INTO costo
        FROM public.centros_costos
        WHERE empresa_id=empresa_destino AND codigo=vinculo.codigo_costo AND imputable AND activo;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Falta un centro de costo activo e imputable: %.', vinculo.codigo_costo;
        END IF;

        SELECT id INTO beneficio_id FROM public.centros_beneficios
        WHERE empresa_id=empresa_destino AND codigo=vinculo.codigo_beneficio AND imputable AND activo;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Falta un centro de beneficio activo e imputable: %.', vinculo.codigo_beneficio;
        END IF;

        IF costo.beneficio_predeterminado IS NOT NULL AND costo.beneficio_predeterminado <> beneficio_id THEN
            RAISE EXCEPTION 'El centro % ya tiene otro beneficio predeterminado.', vinculo.codigo_costo;
        END IF;

        IF costo.beneficio_predeterminado IS NULL THEN
            UPDATE public.centros_costos
            SET beneficio_predeterminado=beneficio_id, version=version+1,
                editado_en=now(), editado_por=current_user
            WHERE empresa_id=empresa_destino AND id=costo.id;
            asignados := asignados+1;
        END IF;
    END LOOP;
    RAISE NOTICE 'Empresa %. Vínculos nuevos: %. Vínculos ya asignados: %.', empresa_destino, asignados, 9-asignados;
END
$asignar$;

COMMIT;
