DO $$
BEGIN
    IF to_regclass('public.centros_costos') IS NULL
        OR to_regprocedure('public.validar_jerarquia_contable()') IS NULL THEN
        RAISE EXCEPTION 'Primero ejecutá actualizar-centros-contables.';
    END IF;
END $$;

-- Catálogo de clases internas de Colossus.
CREATE TABLE IF NOT EXISTS public.clases_cuentas_contables (
    codigo text PRIMARY KEY,
    nombre text NOT NULL,
    naturaleza_habitual text NOT NULL CHECK (naturaleza_habitual IN ('deudora','acreedora'))
);

INSERT INTO public.clases_cuentas_contables (codigo,nombre,naturaleza_habitual) VALUES
    ('activo','Activo','deudora'),
    ('pasivo','Pasivo','acreedora'),
    ('patrimonio','Patrimonio Neto','acreedora'),
    ('ingreso','Ingresos','acreedora'),
    ('costo','Costos','deudora'),
    ('gasto','Gastos','deudora')
ON CONFLICT (codigo) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.cuentas_contables (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    codigo text NOT NULL CHECK (codigo <> '' AND codigo = btrim(codigo)),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    padre bigint,
    clase text NOT NULL REFERENCES public.clases_cuentas_contables(codigo),
    naturaleza text NOT NULL CHECK (naturaleza IN ('deudora','acreedora')),
    imputable boolean NOT NULL DEFAULT false,
    requiere_tercero boolean NOT NULL DEFAULT false,
    requiere_centro_costo boolean NOT NULL DEFAULT false,
    requiere_centro_beneficio boolean NOT NULL DEFAULT false,
    activo boolean NOT NULL DEFAULT true,
    version integer NOT NULL DEFAULT 1,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL DEFAULT current_user,
    editado_en timestamptz,
    editado_por text,
    inactivado_en timestamptz,
    inactivado_por text,
    UNIQUE (empresa_id,id),
    UNIQUE (empresa_id,codigo),
    UNIQUE (empresa_id,id,clase),
    FOREIGN KEY (empresa_id,padre,clase) REFERENCES public.cuentas_contables(empresa_id,id,clase),
    CHECK (padre IS DISTINCT FROM id)
);

CREATE INDEX IF NOT EXISTS cuentas_contables_padre_idx
    ON public.cuentas_contables(empresa_id,padre);

DROP TRIGGER IF EXISTS validar_jerarquia ON public.cuentas_contables;
CREATE TRIGGER validar_jerarquia BEFORE INSERT OR UPDATE OF padre,imputable
    ON public.cuentas_contables FOR EACH ROW EXECUTE FUNCTION public.validar_jerarquia_contable();

-- Cada versión se selecciona expresamente al emitir el informe de un ejercicio.
CREATE TABLE IF NOT EXISTS public.modelos_presentacion_contable (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    codigo text NOT NULL CHECK (codigo <> '' AND codigo = btrim(codigo)),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    tipo text NOT NULL CHECK (tipo IN ('fiscal','gestion')),
    estado_financiero text NOT NULL CHECK (estado_financiero IN ('balance_general','estado_resultados')),
    version_modelo integer NOT NULL DEFAULT 1 CHECK (version_modelo > 0),
    vigente_desde date NOT NULL,
    vigente_hasta date,
    referencia_normativa text,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL DEFAULT current_user,
    editado_en timestamptz,
    editado_por text,
    UNIQUE (empresa_id,id),
    UNIQUE (empresa_id,tipo,estado_financiero,codigo,version_modelo),
    CHECK (vigente_hasta IS NULL OR vigente_hasta >= vigente_desde)
);

CREATE TABLE IF NOT EXISTS public.rubros_presentacion_contable (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa(),
    modelo bigint NOT NULL,
    codigo text NOT NULL CHECK (codigo <> '' AND codigo = btrim(codigo)),
    nombre text NOT NULL CHECK (btrim(nombre) <> ''),
    padre bigint,
    orden integer NOT NULL DEFAULT 0 CHECK (orden >= 0),
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL DEFAULT current_user,
    editado_en timestamptz,
    editado_por text,
    UNIQUE (empresa_id,modelo,id),
    UNIQUE (empresa_id,modelo,codigo),
    FOREIGN KEY (empresa_id,modelo) REFERENCES public.modelos_presentacion_contable(empresa_id,id),
    FOREIGN KEY (empresa_id,modelo,padre) REFERENCES public.rubros_presentacion_contable(empresa_id,modelo,id),
    CHECK (padre IS DISTINCT FROM id)
);

CREATE INDEX IF NOT EXISTS rubros_presentacion_contable_padre_idx
    ON public.rubros_presentacion_contable(empresa_id,modelo,padre);

CREATE OR REPLACE FUNCTION public.validar_padre_rubro_contable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
    IF EXISTS (
        WITH RECURSIVE ascendientes AS (
            SELECT id,padre FROM public.rubros_presentacion_contable
            WHERE empresa_id=NEW.empresa_id AND modelo=NEW.modelo AND id=NEW.padre
            UNION
            SELECT p.id,p.padre FROM public.rubros_presentacion_contable p
            JOIN ascendientes a ON p.id=a.padre
            WHERE p.empresa_id=NEW.empresa_id AND p.modelo=NEW.modelo
        )
        SELECT 1 FROM ascendientes WHERE id=NEW.id
    ) THEN
        RAISE EXCEPTION 'El rubro padre no puede pertenecer a la misma rama descendiente.';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS validar_padre_rubro ON public.rubros_presentacion_contable;
CREATE TRIGGER validar_padre_rubro BEFORE INSERT OR UPDATE OF padre,modelo
    ON public.rubros_presentacion_contable FOR EACH ROW EXECUTE FUNCTION public.validar_padre_rubro_contable();

-- Una cuenta alimenta un rubro por versión del modelo. Un rubro admite varias cuentas.
CREATE TABLE IF NOT EXISTS public.cuentas_rubros_presentacion (
    empresa_id bigint NOT NULL DEFAULT public.nawa_empresa(),
    modelo bigint NOT NULL,
    cuenta bigint NOT NULL,
    rubro bigint NOT NULL,
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por text NOT NULL DEFAULT current_user,
    editado_en timestamptz,
    editado_por text,
    PRIMARY KEY (empresa_id,modelo,cuenta),
    FOREIGN KEY (empresa_id,cuenta) REFERENCES public.cuentas_contables(empresa_id,id),
    FOREIGN KEY (empresa_id,modelo,rubro) REFERENCES public.rubros_presentacion_contable(empresa_id,modelo,id)
);

CREATE INDEX IF NOT EXISTS cuentas_rubros_presentacion_rubro_idx
    ON public.cuentas_rubros_presentacion(empresa_id,modelo,rubro);

GRANT SELECT ON public.clases_cuentas_contables TO nawa_operativo;

DO $$
DECLARE
    tabla text;
    secuencia regclass;
BEGIN
    FOREACH tabla IN ARRAY ARRAY[
        'cuentas_contables','modelos_presentacion_contable',
        'rubros_presentacion_contable','cuentas_rubros_presentacion'
    ] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tabla);
        EXECUTE format('DROP POLICY IF EXISTS nawa_empresa ON public.%I', tabla);
        EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo
                        USING (empresa_id=public.nawa_empresa())
                        WITH CHECK (empresa_id=public.nawa_empresa())', tabla);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO nawa_operativo', tabla);
        IF tabla <> 'cuentas_rubros_presentacion' THEN
            secuencia := pg_get_serial_sequence('public.' || tabla, 'id')::regclass;
            EXECUTE format('GRANT USAGE ON SEQUENCE %s TO nawa_operativo', secuencia);
        END IF;
    END LOOP;
END $$;

-- Identificador de ficha para el editor de correspondencias.
ALTER TABLE public.cuentas_rubros_presentacion
    ADD COLUMN IF NOT EXISTS id bigint GENERATED ALWAYS AS IDENTITY;
CREATE UNIQUE INDEX IF NOT EXISTS cuentas_rubros_presentacion_id_idx
    ON public.cuentas_rubros_presentacion(id);
GRANT USAGE ON SEQUENCE public.cuentas_rubros_presentacion_id_seq TO nawa_operativo;

ALTER TABLE public.modelos_presentacion_contable ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.rubros_presentacion_contable ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.cuentas_rubros_presentacion ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
