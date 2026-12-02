-- Unidades de medida por empresa (módulo Stock). Idempotente.

ALTER TABLE public.unidades_medida
    ADD COLUMN IF NOT EXISTS empresa_id bigint REFERENCES public.empresas(id);

DO $$
DECLARE
    base_empresa bigint;
    constraint_name text;
BEGIN
    SELECT min(id) INTO base_empresa FROM public.empresas;
    IF base_empresa IS NULL THEN
        RAISE EXCEPTION 'Se necesita al menos una empresa para asociar unidades de medida.';
    END IF;

    UPDATE public.unidades_medida
       SET empresa_id = base_empresa
     WHERE empresa_id IS NULL;

    -- Quitar FK de artículos que apunta solo a codigo.
    IF EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.articulos'::regclass AND conname = 'articulos_unidad_fk'
    ) THEN
        ALTER TABLE public.articulos DROP CONSTRAINT articulos_unidad_fk;
    END IF;
END $$;

DO $$
DECLARE
    constraint_name text;
    target regclass;
BEGIN
    FOR target IN
        SELECT c.oid::regclass
          FROM unnest(ARRAY[
              'public.costos_articulos'::regclass,
              to_regclass('public.costos_articulos_anterior')
          ]) AS c(oid)
         WHERE c.oid IS NOT NULL
    LOOP
        FOR constraint_name IN
            SELECT c.conname
              FROM pg_constraint c
             WHERE c.conrelid = target
               AND c.contype = 'f'
               AND pg_get_constraintdef(c.oid) ILIKE '%REFERENCES unidades_medida%'
               AND c.conname NOT LIKE '%unidad_empresa_fk'
        LOOP
            EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', target, constraint_name);
        END LOOP;
    END LOOP;
END $$;

DO $$
DECLARE
    constraint_name text;
BEGIN
    FOR constraint_name IN
        SELECT c.conname
          FROM pg_constraint c
         WHERE c.conrelid = 'public.unidades_medida'::regclass
           AND c.contype = 'u'
           AND pg_get_constraintdef(c.oid) = 'UNIQUE (codigo)'
    LOOP
        EXECUTE format('ALTER TABLE public.unidades_medida DROP CONSTRAINT %I', constraint_name);
    END LOOP;
END $$;

DO $$
DECLARE
    base_empresa bigint;
BEGIN
    SELECT min(id) INTO base_empresa FROM public.empresas;

    INSERT INTO public.unidades_medida(
        empresa_id, codigo, descripcion, decimales, activo, version,
        creado_en, creado_por
    )
    SELECT e.id, u.codigo, u.descripcion, u.decimales, u.activo, 1,
           now(), 'Migración unidades por empresa'
      FROM public.empresas e
      CROSS JOIN public.unidades_medida u
     WHERE u.empresa_id = base_empresa
       AND e.id <> base_empresa
       AND NOT EXISTS (
           SELECT 1 FROM public.unidades_medida x
            WHERE x.empresa_id = e.id AND x.codigo = u.codigo
       );
END $$;

ALTER TABLE public.unidades_medida
    ALTER COLUMN empresa_id SET NOT NULL;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_proc WHERE proname = 'nawa_empresa'
    ) THEN
        ALTER TABLE public.unidades_medida
            ALTER COLUMN empresa_id SET DEFAULT public.nawa_empresa();
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.unidades_medida'::regclass
           AND conname = 'unidades_medida_empresa_codigo_key'
    ) THEN
        ALTER TABLE public.unidades_medida
            ADD CONSTRAINT unidades_medida_empresa_codigo_key UNIQUE (empresa_id, codigo);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.articulos'::regclass AND conname = 'articulos_unidad_empresa_fk'
    ) THEN
        ALTER TABLE public.articulos
            ADD CONSTRAINT articulos_unidad_empresa_fk
            FOREIGN KEY (empresa_id, unidad)
            REFERENCES public.unidades_medida(empresa_id, codigo);
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.costos_articulos'::regclass
           AND conname = 'costos_articulos_unidad_empresa_fk'
    ) THEN
        ALTER TABLE public.costos_articulos
            ADD CONSTRAINT costos_articulos_unidad_empresa_fk
            FOREIGN KEY (empresa, unidad)
            REFERENCES public.unidades_medida(empresa_id, codigo);
    END IF;
END $$;

-- costos_articulos_anterior es respaldo histórico sin columna de empresa:
-- se dejan sin FK hacia unidades_medida.

ALTER TABLE public.unidades_medida ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nawa_operativo') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_policy
             WHERE polrelid = 'public.unidades_medida'::regclass
               AND polname = 'nawa_empresa'
        ) THEN
            CREATE POLICY nawa_empresa ON public.unidades_medida
                TO nawa_operativo
                USING (empresa_id = public.nawa_empresa());
        END IF;
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.unidades_medida TO nawa_operativo;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.inicializar_unidades_empresa() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    plantilla bigint;
BEGIN
    SELECT min(id) INTO plantilla FROM public.empresas WHERE id IS DISTINCT FROM NEW.id;
    IF plantilla IS NOT NULL THEN
        INSERT INTO public.unidades_medida(
            empresa_id, codigo, descripcion, decimales, activo, version, creado_en, creado_por
        )
        SELECT NEW.id, u.codigo, u.descripcion, u.decimales, u.activo, 1, now(), 'Alta de empresa'
          FROM public.unidades_medida u
         WHERE u.empresa_id = plantilla
        ON CONFLICT (empresa_id, codigo) DO NOTHING;
    END IF;
    INSERT INTO public.unidades_medida(
        empresa_id, codigo, descripcion, decimales, activo, version, creado_en, creado_por
    )
    VALUES (NEW.id, 'UN', 'Unidad', 0, true, 1, now(), 'Alta de empresa')
    ON CONFLICT (empresa_id, codigo) DO NOTHING;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS inicializar_unidades_empresa ON public.empresas;
CREATE TRIGGER inicializar_unidades_empresa
    AFTER INSERT ON public.empresas
    FOR EACH ROW EXECUTE FUNCTION public.inicializar_unidades_empresa();

CREATE OR REPLACE FUNCTION public.nawa_general_alta_unidad(
    cod text, descripcion_unidad text, precision_unidad smallint, actor text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
    INSERT INTO public.unidades_medida(empresa_id, codigo, descripcion, decimales, creado_en, creado_por)
    SELECT e.id, cod, descripcion_unidad, precision_unidad, now(), actor
      FROM public.empresas e
    ON CONFLICT (empresa_id, codigo) DO UPDATE
        SET descripcion = EXCLUDED.descripcion,
            decimales = EXCLUDED.decimales,
            activo = true,
            editado_en = now(),
            editado_por = actor,
            version = unidades_medida.version + 1,
            inactivado_en = NULL,
            inactivado_por = NULL;
END $$;

CREATE OR REPLACE FUNCTION public.nawa_general_editar_unidad(
    cod text, detalle text, precision_unidad smallint, habilitada boolean, actor text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
    actualizadas integer;
BEGIN
    UPDATE public.unidades_medida
       SET descripcion = detalle,
           decimales = precision_unidad,
           activo = habilitada OR cod = 'UN',
           editado_en = now(),
           editado_por = actor,
           version = version + 1,
           inactivado_en = CASE WHEN habilitada OR cod = 'UN' THEN NULL
                                WHEN activo THEN now() ELSE inactivado_en END,
           inactivado_por = CASE WHEN habilitada OR cod = 'UN' THEN NULL
                                 WHEN activo THEN actor ELSE inactivado_por END
     WHERE codigo = cod;
    GET DIAGNOSTICS actualizadas = ROW_COUNT;
    RETURN actualizadas > 0;
END $$;

COMMENT ON COLUMN public.unidades_medida.empresa_id IS
    'Empresa dueña de la unidad de medida (catálogo de Stock).';
