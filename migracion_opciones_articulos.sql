CREATE TABLE IF NOT EXISTS public.opciones (
    empresa_id bigint PRIMARY KEY DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
    tipo_area bigint,
    tipo_rubro bigint,
    tipo_subrubro bigint,
    venta_actualiza_stock boolean NOT NULL DEFAULT true,
    compra_actualiza_stock boolean NOT NULL DEFAULT true,
    FOREIGN KEY (empresa_id,tipo_area) REFERENCES public.tipos_clasificacion(empresa_id,id),
    FOREIGN KEY (empresa_id,tipo_rubro) REFERENCES public.tipos_clasificacion(empresa_id,id),
    FOREIGN KEY (empresa_id,tipo_subrubro) REFERENCES public.tipos_clasificacion(empresa_id,id)
);
ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_modalidad_fiscal text
    CHECK (venta_modalidad_fiscal IN ('autoimpresor', 'sifen', 'preimpresa'));

ALTER TABLE public.opciones
    ADD COLUMN IF NOT EXISTS venta_domicilio_fiscal text,
    ADD COLUMN IF NOT EXISTS venta_actividad_economica text;
ALTER TABLE public.opciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS nawa_empresa ON public.opciones;
CREATE POLICY nawa_empresa ON public.opciones TO nawa_operativo
    USING (empresa_id=public.nawa_empresa());
GRANT SELECT, INSERT, UPDATE ON public.opciones TO nawa_operativo;

DO $$
DECLARE
    catalogo text;
    entidad text;
    campo text;
BEGIN
    FOREACH entidad IN ARRAY ARRAY['clientes','proveedores'] LOOP
        catalogo := 'grupos_' || entidad;
        EXECUTE format('CREATE TABLE IF NOT EXISTS public.%I (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            empresa_id bigint NOT NULL DEFAULT public.nawa_empresa() REFERENCES public.empresas(id),
            codigo text NOT NULL CHECK (btrim(codigo) <> ''''),
            descripcion text NOT NULL CHECK (btrim(descripcion) <> ''''),
            activo boolean NOT NULL DEFAULT true,
            version integer NOT NULL DEFAULT 1,
            creado_en timestamptz NOT NULL DEFAULT now(),
            creado_por text, editado_en timestamptz, editado_por text,
            inactivado_en timestamptz, inactivado_por text,
            UNIQUE (empresa_id,id), UNIQUE (empresa_id,codigo)
        )', catalogo);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', catalogo);
        EXECUTE format('DROP POLICY IF EXISTS nawa_empresa ON public.%I', catalogo);
        EXECUTE format('CREATE POLICY nawa_empresa ON public.%I TO nawa_operativo
                        USING (empresa_id=public.nawa_empresa())', catalogo);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO nawa_operativo', catalogo);
        EXECUTE format('GRANT USAGE ON SEQUENCE %s TO nawa_operativo',
                       pg_get_serial_sequence('public.' || catalogo, 'id')::regclass);
    END LOOP;

    FOREACH entidad IN ARRAY ARRAY['articulos','clientes','proveedores'] LOOP
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS grupo bigint', entidad);
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
                       WHERE conrelid=to_regclass('public.' || entidad) AND conname=entidad || '_grupo_fk') THEN
            EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I
                            FOREIGN KEY (empresa_id,grupo) REFERENCES public.%I(empresa_id,id)',
                           entidad, entidad || '_grupo_fk', 'grupos_' || entidad);
        END IF;
    END LOOP;

    FOREACH campo IN ARRAY ARRAY['clasificacion_area','clasificacion_rubro','clasificacion_subrubro'] LOOP
        EXECUTE format('ALTER TABLE public.articulos ADD COLUMN IF NOT EXISTS %I bigint', campo);
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.articulos'::regclass
                       AND conname='articulos_' || campo || '_fk') THEN
            EXECUTE format('ALTER TABLE public.articulos ADD CONSTRAINT %I FOREIGN KEY (empresa_id,%I)
                            REFERENCES public.clasificaciones(empresa_id,id)', 'articulos_' || campo || '_fk', campo);
        END IF;
    END LOOP;
END $$;
