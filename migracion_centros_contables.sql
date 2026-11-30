ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS alcance_costos text NOT NULL DEFAULT 'empresa' CHECK (alcance_costos IN ('empresa','sucursal')),
    ADD COLUMN IF NOT EXISTS alcance_beneficios text NOT NULL DEFAULT 'empresa' CHECK (alcance_beneficios IN ('empresa','sucursal')),
    ADD COLUMN IF NOT EXISTS nivel_costos integer NOT NULL DEFAULT 1 CHECK (nivel_costos >= 0),
    ADD COLUMN IF NOT EXISTS nivel_beneficios integer NOT NULL DEFAULT 1 CHECK (nivel_beneficios >= 0);

CREATE OR REPLACE FUNCTION public.validar_jerarquia_contable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
    problema boolean;
BEGIN
    IF NEW.padre IS NOT NULL THEN
        EXECUTE format(
            'WITH RECURSIVE ascendientes AS (
                SELECT id,padre,imputable FROM public.%1$I WHERE empresa_id=$1 AND id=$2
                UNION
                SELECT p.id,p.padre,p.imputable FROM public.%1$I p
                JOIN ascendientes a ON p.id=a.padre WHERE p.empresa_id=$1
             )
             SELECT EXISTS (SELECT 1 FROM ascendientes WHERE id=$3 OR (id=$2 AND imputable))', TG_TABLE_NAME)
        INTO problema USING NEW.empresa_id, NEW.padre, NEW.id;
        IF problema THEN
            RAISE EXCEPTION 'Elegí un código padre no imputable que no pertenezca a la rama de este registro.';
        END IF;
    END IF;
    IF NEW.imputable THEN
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE empresa_id=$1 AND padre=$2)', TG_TABLE_NAME)
        INTO problema USING NEW.empresa_id, NEW.id;
        IF problema THEN
            RAISE EXCEPTION 'Un registro con hijos no puede ser imputable.';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DO $$
DECLARE
    catalogo text;
BEGIN
    FOREACH catalogo IN ARRAY ARRAY['centros_costos','centros_beneficios'] LOOP
        EXECUTE format('CREATE TABLE IF NOT EXISTS public.%1$I (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
            codigo text NOT NULL CHECK (btrim(codigo) <> ''''),
            nombre text NOT NULL CHECK (btrim(nombre) <> ''''),
            padre bigint,
            imputable boolean NOT NULL DEFAULT false,
            activo boolean NOT NULL DEFAULT true,
            version integer NOT NULL DEFAULT 1,
            creado_en timestamptz NOT NULL DEFAULT now(),
            creado_por text,
            editado_en timestamptz,
            editado_por text,
            inactivado_en timestamptz,
            inactivado_por text,
            UNIQUE (empresa_id,id),
            UNIQUE (empresa_id,codigo),
            FOREIGN KEY (empresa_id,padre) REFERENCES public.%1$I(empresa_id,id)
        )', catalogo);
        EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I(empresa_id,padre)',
                       catalogo || '_padre_idx', catalogo);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', catalogo);
        EXECUTE format('DROP POLICY IF EXISTS nawa_empresa ON public.%I', catalogo);
        EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo
                        USING (empresa_id=public.nawa_empresa())', catalogo);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO nawa_operativo', catalogo);
        EXECUTE format('GRANT USAGE ON SEQUENCE %s TO nawa_operativo',
                       pg_get_serial_sequence('public.' || catalogo, 'id')::regclass);
        EXECUTE format('CREATE TABLE IF NOT EXISTS public.%2$I (
            empresa_id bigint NOT NULL DEFAULT public.nawa_empresa(),
            centro bigint NOT NULL,
            sucursal bigint NOT NULL,
            PRIMARY KEY (empresa_id,centro,sucursal),
            FOREIGN KEY (empresa_id,centro) REFERENCES public.%1$I(empresa_id,id) ON DELETE CASCADE,
            FOREIGN KEY (empresa_id,sucursal) REFERENCES public.sucursales(empresa,id)
        )', catalogo, catalogo || '_sucursales');
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', catalogo || '_sucursales');
        EXECUTE format('DROP POLICY IF EXISTS nawa_empresa ON public.%I', catalogo || '_sucursales');
        EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo USING (empresa_id=public.nawa_empresa())',
                       catalogo || '_sucursales');
        EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.%I TO nawa_operativo', catalogo || '_sucursales');
        EXECUTE format('DROP TRIGGER IF EXISTS validar_jerarquia ON public.%I', catalogo);
        EXECUTE format('CREATE TRIGGER validar_jerarquia BEFORE INSERT OR UPDATE OF padre, imputable
                        ON public.%I FOR EACH ROW EXECUTE FUNCTION public.validar_jerarquia_contable()', catalogo);
    END LOOP;
END $$;
